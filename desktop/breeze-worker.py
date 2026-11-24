"""Private offline WAV worker. Text arrives only over stdin."""
import argparse
import contextlib
import gc
import importlib.util
import json
import pathlib
import resource
import sys
import time
import wave


class ReferenceModel:
    def __init__(self, model, reference):
        self.model = model
        self.reference = reference

    def __getattr__(self, name):
        return getattr(self.model, name)

    def generate(self, **kwargs):
        return self.model.generate(**kwargs, ref_audio=self.reference['audio'],
                                   ref_text=self.reference['text'])


def generate(runtime, destination, request, state):
    text = request.get('text')
    if not isinstance(text, str) or not text.strip() or len(text) > 120:
        raise ValueError('invalid text')
    instruct = request.get('instruct', '声音自然清晰，以平稳的普通话叙述，语气亲切，保持同一个人的音色。')
    seed = request.get('seed', 42)
    if not isinstance(instruct, str) or not instruct.strip() or len(instruct) > 240:
        raise ValueError('invalid voice instruction')
    if type(seed) is not int or not 0 <= seed <= 2147483647:
        raise ValueError('invalid voice seed')
    reference = request.get('reference')
    if reference is not None:
        if not isinstance(reference, dict) or set(reference) != {'audio', 'text'}:
            raise ValueError('invalid reference')
        audio, transcript = reference['audio'], reference['text']
        if not isinstance(transcript, str) or not transcript.strip() or len(transcript) > 120:
            raise ValueError('invalid reference text')
        if not isinstance(audio, str) or len(audio) > 4096:
            raise ValueError('invalid reference path')
        audio_path = pathlib.Path(audio)
        if not audio_path.is_absolute() or audio_path.is_symlink() or not audio_path.is_file() or audio_path.stat().st_size > 8 * 1024**2:
            raise ValueError('invalid reference file')
        with wave.open(str(audio_path), 'rb') as ref:
            if ref.getnchannels() != 1 or ref.getsampwidth() != 2 or ref.getframerate() != 24000 or not 0 < ref.getnframes() <= 30 * 24000:
                raise ValueError('invalid reference audio')
    temporary = destination.with_suffix('.part')
    engine = None
    try:
        with contextlib.redirect_stdout(sys.stderr):
            load_seconds = 0
            if not state:
                spec = importlib.util.spec_from_file_location('breeze_fast', runtime / 'breeze-review/breezetts2_mac_fast.py')
                fast = importlib.util.module_from_spec(spec)
                sys.modules[spec.name] = fast
                spec.loader.exec_module(fast)
                import mlx.core as mx
                from mlx_audio.tts.utils import load_model
                mx.set_cache_limit(256 * 1024**2)
                args = fast.parse_args(['--model', str(runtime / 'models/Breeze-TTS-2-mlx-4bit'), '--no-play', '--runs', '1', '--depth-mode', 'cached', '--max-tokens', '2400'])
                started = time.perf_counter()
                model = load_model(args.model)
                mx.synchronize()
                load_seconds = time.perf_counter() - started
                state.update(fast=fast, mx=mx, model=model, args=args)
                codec = model.audio_tokenizer
                upsample = getattr(codec, 'decode_upsample_rate', None) or codec.decoder.decode_upsample_rate
                args.streaming_interval = (args.chunk_frames + 1e-6) * upsample / model.sample_rate
            fast, mx, model, args = (state[key] for key in ('fast', 'mx', 'model', 'args'))
            args.text = text
            args.instruct = instruct
            args.seed = seed
            engine = fast.FastDepth(model, args.depth_mode)
            engine.install()
            engine.warmup(args.warmup_frames, args.cfg_scale, args.instruct)
            mx.synchronize()
            rate = int(model.sample_rate)
            samples = frames = 0
            final = False
            started = time.perf_counter()
            with wave.open(str(temporary), 'wb') as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(rate)
                voice_model = ReferenceModel(model, reference) if reference else model
                for pcm, count, final in fast.pcm_chunks(voice_model, args):
                    samples += len(pcm)
                    frames += count
                    if samples * 2 > 8 * 1024**2 - 44:
                        raise ValueError('audio limit')
                    wav.writeframesraw(fast.pcm16_bytes(pcm))
            mx.synchronize()
            # Upstream emits no final chunk when EOS lands on a chunk boundary.
            # Normal iterator exhaustion plus the frame budget detects completion.
            if not samples or frames >= args.max_tokens:
                raise ValueError('empty or truncated audio')
            temporary.replace(destination)
            metrics = dict(audioSeconds=round(samples / rate, 3), sampleRate=rate,
                           generationSeconds=round(time.perf_counter() - started, 3),
                           loadSeconds=round(load_seconds, 3),
                           peakRssMiB=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024**2, 1),
                           mlxPeakMiB=round(mx.get_peak_memory() / 1024**2, 1))
    finally:
        if engine is not None:
            engine.close()
        gc.collect()
        temporary.unlink(missing_ok=True)
    print(json.dumps(metrics), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime', required=True)
    parser.add_argument('--output')
    options = parser.parse_args()
    runtime = pathlib.Path(options.runtime)
    state = {}
    while line := sys.stdin.buffer.readline(16385):
        if len(line) > 16384:
            raise ValueError('request limit')
        request = json.loads(line)
        destination = pathlib.Path(options.output or request['output'])
        generate(runtime, destination, request, state)
        if options.output:
            break


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit(1)
