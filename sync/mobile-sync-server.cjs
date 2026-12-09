'use strict';

const { createHash, createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const BOOK_PATTERN = '[A-Za-z0-9_-]{1,128}';
const ID = new RegExp('^' + BOOK_PATTERN + '$');
const HASH = /^[0-9a-f]{64}$/;
const BOOK_PAGE = new RegExp('^/book/(' + BOOK_PATTERN + ')$');
const BOOK_ROUTE = new RegExp('^/api/sync/books/(' + BOOK_PATTERN + ')(?:/(manifest)|/audio/([0-9a-f]{64}))?$');
const AUDIO_ROUTE = /^\/api\/audio\/(0|[1-9][0-9]{0,5})\/(0|[1-9][0-9]{0,5})(?:\?([^#]*))?$/;
const STREAM_ROUTE = /^\/api\/stream(?:\?([^#]*))?$/;
const CAPABILITY = new RegExp('^(' + BOOK_PATTERN + ')\\.([A-Za-z0-9_-]{43})$');
const AUDIO_TYPES = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const STATIC = new Map([
  ['/', ['mobile-listen.html', 'text/html; charset=utf-8']],
  ['/mobile-listen.html', ['mobile-listen.html', 'text/html; charset=utf-8']],
  ['/mobile-listen.js', ['mobile-listen.js', 'text/javascript; charset=utf-8']],
  ['/mobile-listen.css', ['mobile-listen.css', 'text/css; charset=utf-8']]
]);
const MAX_AUDIO = 32 * 1024 * 1024;
const MAX_MANIFEST = 32 * 1024 * 1024;
const STREAM_RATE = 24000;
const STREAM_PCM_LIMIT = 2 * 1024 * 1024 * 1024;
const SEGMENT_SECONDS_LIMIT = 600;
const MEDIA_TIMEOUT = 8 * 60 * 1000;
const LIBRARY_COOKIE = '__Host-weread-library';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const RECENT_REVISION_LIMIT = 24;
const RECENT_REVISION_MS = 2 * 60 * 60 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function reply(response, status, value) {
  const body = value === undefined ? null : JSON.stringify(value);
  if (body !== null) {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Content-Length', Buffer.byteLength(body));
  }
  response.writeHead(status);
  response.end(body);
}

function allow(request, response, ...methods) {
  if (!methods.includes(request.method)) {
    response.setHeader('Allow', methods.join(', '));
    throw new HttpError(405, '此接口不支持当前请求方法。');
  }
}

function requireValid(condition, message = '同步请求无效。') {
  if (!condition) throw new HttpError(400, message);
}

function safeEqual(left, right) {
  const buffer = Buffer.from(left || '');
  const expected = Buffer.from(right);
  return buffer.length === expected.length && timingSafeEqual(buffer, expected);
}

function authKey(request) {
  return typeof request.headers.authorization === 'string' && request.headers.authorization.startsWith('Bearer ')
    ? request.headers.authorization.slice(7)
    : '';
}

async function consumeBody(request, response, limit, consume) {
  if (Number(request.headers['content-length']) > limit) {
    response.setHeader('Connection', 'close');
    throw new HttpError(413, '上传内容超过大小上限。');
  }
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes <= limit) await consume(chunk);
  }
  if (bytes > limit) throw new HttpError(413, '上传内容超过大小上限。');
  return bytes;
}

async function readJSON(request, response, limit) {
  const chunks = [];
  await consumeBody(request, response, limit, chunk => chunks.push(chunk));
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, '请求须提供有效的 JSON。');
  }
}

function position(value, pages) {
  requireValid(Number.isSafeInteger(value?.page) && value.page >= 0 && Number.isSafeInteger(value.segment) && value.segment >= 0, '续读位置无效。');
  const segment = pages[value.page]?.segments[value.segment];
  requireValid(segment && Number.isFinite(value.time) && value.time >= 0 && value.time <= 86400, '续读位置无效。');
  return { page: value.page, segment: value.segment, time: Math.min(value.time, segment.duration ?? value.time) };
}

function normalizeManifest(value) {
  requireValid(typeof value?.title === 'string' && value.title.trim() && value.title.length <= 200, '书名无效。');
  requireValid(Array.isArray(value.pages) && value.pages.length > 0 && value.pages.length <= 20000, '章节清单无效。');
  const pageIds = new Set();
  let segmentCount = 0;
  const pages = value.pages.map(page => {
    requireValid(typeof page?.id === 'string' && ID.test(page.id) && !pageIds.has(page.id), '存在无效或重复的书页标识。');
    pageIds.add(page.id);
    requireValid(typeof page.chapter === 'string' && page.chapter.length <= 200 && Array.isArray(page.segments) && page.segments.length > 0 && page.segments.length <= 600, '书页内容无效。');
    segmentCount += page.segments.length;
    requireValid(segmentCount <= 100000, '书页段落数量超过上限。');
    const segmentIds = new Set();
    const segments = page.segments.map(segment => {
      requireValid(typeof segment?.id === 'string' && ID.test(segment.id) && !segmentIds.has(segment.id), '存在无效或重复的段落标识。');
      segmentIds.add(segment.id);
      requireValid(typeof segment.text === 'string' && segment.text.trim() && segment.text.length <= 2000 && typeof segment.ready === 'boolean', '段落内容无效。');
      const duration = segment.duration ?? null;
      requireValid(duration === null || Number.isFinite(duration) && duration > 0 && duration <= 86400, '音频时长无效。');
      const clean = { id: segment.id, text: segment.text, ready: segment.ready, duration };
      if (segment.ready) {
        requireValid(typeof segment.audioKey === 'string' && HASH.test(segment.audioKey) && typeof segment.ext === 'string' && Object.hasOwn(AUDIO_TYPES, segment.ext), '音频标识无效。');
        clean.audioKey = segment.audioKey;
        clean.ext = segment.ext;
      }
      return clean;
    });
    const bookPage = Number.isSafeInteger(page.bookPage) && page.bookPage > 0 ? page.bookPage : null;
    return { id: page.id, chapter: page.chapter, ...(bookPage ? { bookPage } : {}), segments };
  });
  const author = value.author ?? '';
  requireValid(typeof author === 'string' && author.length <= 200, '作者无效。');
  return { title: value.title.trim(), ...(author.trim() ? { author: author.trim() } : {}), pages, start: position(value.start, pages) };
}

async function regularFile(file) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() && stat.size > 0;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function readState(directory, book) {
  try {
    return JSON.parse(await fs.readFile(path.join(directory, book, 'manifest.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeState(directory, book, state) {
  const dir = path.join(directory, book);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, randomUUID() + '.tmp');
  try {
    await fs.writeFile(temp, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, path.join(dir, 'manifest.json'));
  } finally {
    await fs.rm(temp, { force: true });
  }
}

function audioFile(directory, book, key) {
  return path.join(directory, book, 'audio', key);
}

async function saveAudio(request, response, file, key) {
  const directory = path.dirname(file);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = path.join(directory, randomUUID() + '.tmp');
  const hash = createHash('sha256');
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    let bytes;
    try {
      bytes = await consumeBody(request, response, MAX_AUDIO, async chunk => {
        hash.update(chunk);
        await handle.writeFile(chunk);
      });
    } finally {
      await handle.close();
    }
    if (!bytes || hash.digest('hex') !== key) throw new HttpError(422, '上传音频与内容校验值不一致。');
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

function progressIn(manifest, cursor) {
  if (!cursor) return null;
  const page = manifest.pages.findIndex(item => item.id === cursor.pageId);
  const segment = manifest.pages[page]?.segments.findIndex(item => item.id === cursor.segmentId);
  if (page < 0 || segment === undefined || segment < 0) return null;
  const duration = manifest.pages[page].segments[segment].duration;
  return { page, segment, time: Math.min(cursor.time, duration ?? cursor.time), updatedAt: cursor.updatedAt };
}

function mergeManifest(previous, incoming) {
  if (!previous) return incoming;
  const oldPages = new Map(previous.pages.map(page => [page.id, page]));
  const additions = new Map();
  let pending = [];
  for (const page of incoming.pages) {
    const old = oldPages.get(page.id);
    if (!old) {
      pending.push(page);
      continue;
    }

    additions.set(page.id, pending);
    pending = [];
    const oldSegments = new Map(old.segments.map(segment => [segment.id, segment]));
    const changedVoice = old.segments.some(segment => segment.ready && !page.segments.some(next => next.id === segment.id));
    if (changedVoice) {
      if (page.bookPage) oldPages.set(page.id, { ...old, bookPage: page.bookPage });
      continue;
    }
    oldPages.set(page.id, {
      ...page,
      ...(old.bookPage && !page.bookPage ? { bookPage: old.bookPage } : {}),
      segments: page.segments.map(segment => {
        const saved = oldSegments.get(segment.id);
        return !segment.ready && saved?.ready ? saved : segment;
      })
    });
  }
  const pages = [...oldPages.values()].flatMap(page => [...(additions.get(page.id) || []), page]).concat(pending);
  const incomingOrder = new Map(incoming.pages.filter(page => page.bookPage).map(page => [page.bookPage,page.id]));
  for (const page of pages) {
    if (incomingOrder.has(page.bookPage) && incomingOrder.get(page.bookPage) !== page.id) {
      const index = pages.indexOf(page);
      const { bookPage, ...unordered } = page;
      pages[index] = unordered;
    }
  }
  pages.sort((a,b) => a.bookPage||b.bookPage ? (a.bookPage??Infinity)-(b.bookPage??Infinity) : 0);
  const incomingStart = cursorFor(incoming, incoming.start);
  const oldStart = cursorFor(previous, previous.start);
  const start = progressIn({ pages }, incomingStart) || progressIn({ pages }, oldStart);
  return normalizeManifest({ title: incoming.title, author: incoming.author || previous.author, pages, start });
}

function cursorFor(manifest, at) {
  const page = manifest.pages[at.page];
  return { pageId: page.id, segmentId: page.segments[at.segment].id, time: at.time, updatedAt: Date.now() };
}

function audioRun(manifest, initial) {
  const tracks = manifest.pages.flatMap((page, pageIndex) => page.segments.map((audio, segment) => ({ page: pageIndex, segment, audio })));
  let current = tracks.findIndex(track => track.page === initial.page && track.segment === initial.segment);
  if (!tracks[current]?.audio.ready && manifest.pages.some(page=>page.bookPage)) current = tracks.findIndex(track => track.audio.ready);
  if (!tracks[current]?.audio.ready) return [];
  const consecutive = (left,right) => {
    if (left.page === right.page) return true;
    const previous = manifest.pages[left.page].bookPage, next = manifest.pages[right.page].bookPage;
    return previous || next ? Boolean(previous && next === previous + 1) : true;
  };
  let first = current;
  let end = current + 1;
  while (tracks[first - 1]?.audio.ready && consecutive(tracks[first - 1],tracks[first])) first--;
  while (tracks[end]?.audio.ready && consecutive(tracks[end - 1],tracks[end])) end++;
  return tracks.slice(first, end);
}

function runMedia(command, args, signal, capture = false) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { signal, windowsHide: true, stdio: ['ignore', capture ? 'pipe' : 'ignore', 'ignore'] });
    let failure;
    let output = '';
    child.stdout?.on('data', bytes => { output = (output + bytes.toString()).slice(0, 1024); });
    child.once('error', error => { failure = error; });
    child.once('close', status => {
      if (failure?.code === 'ENOENT') return reject(new HttpError(503, '同步服务需要安装 FFmpeg 和 ffprobe。'));
      if (signal.aborted) return reject(new HttpError(503, '音频流生成已取消或超时。'));
      if (failure || status !== 0) return reject(new HttpError(422, '无法解码缓存音频并生成连续音频流。'));
      resolve(output);
    });
  });
}

function streamFile(directory, key) {
  return path.join(directory, key + '.m4a');
}

async function cachedSamples(directory, key, count) {
  try {
    const samples = JSON.parse(await fs.readFile(path.join(directory, key + '.json'), 'utf8'));
    if (Array.isArray(samples) && samples.length === count && samples.every(value => Number.isSafeInteger(value) && value > 0)
      && await regularFile(streamFile(directory, key))) return samples;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  return null;
}

async function assembleStream({ directory, key, tracks, root, book, ffmpeg, ffprobe, signal }) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const work = await fs.mkdtemp(path.join(directory, 'build-'));
  const input = path.join(work, 'stream.pcm');
  const output = path.join(work, 'stream.m4a');
  const common = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror', '-protocol_whitelist', 'file,pipe'];
  try {
    const samples = [];
    const raw = await fs.open(input, 'wx', 0o600);
    let bytes = 0;
    try {
      for (let index = 0; index < tracks.length; index += 4) {
        const batch = tracks.slice(index, index + 4);
        const decoded = await Promise.allSettled(batch.map(async ({ audio }, offset) => {
          const pcm = path.join(work, offset + '.pcm');
          await runMedia(ffmpeg, [...common, '-f', audio.ext.slice(1), '-i', audioFile(root, book, audio.audioKey),
            '-map', '0:a:0', '-t', String(SEGMENT_SECONDS_LIMIT + 1), '-ac', '1', '-ar', String(STREAM_RATE), '-f', 's16le', pcm], signal);
          return pcm;
        }));
        for (const result of decoded) {
          if (result.status === 'rejected') throw result.reason;
          const pcm = result.value;
          const { size } = await fs.stat(pcm);
          if (size <= 0 || size % 2 || size > STREAM_RATE * 2 * SEGMENT_SECONDS_LIMIT || bytes + size > STREAM_PCM_LIMIT) {
            throw new HttpError(413, '连续音频超过同步服务的处理上限。');
          }
          for await (const chunk of createReadStream(pcm, { signal })) await raw.writeFile(chunk);
          await fs.rm(pcm);
          samples.push(size / 2);
          bytes += size;
        }
      }
    } finally {
      await raw.close();
    }
    await runMedia(ffmpeg, [...common, '-f', 's16le', '-ar', String(STREAM_RATE), '-ac', '1', '-i', input,
      '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', output], signal);
    const reported = Number(await runMedia(ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', output], signal, true));
    if (!Number.isFinite(reported) || reported <= 0 || Math.abs(reported - bytes / (2 * STREAM_RATE)) > 0.05) {
      throw new HttpError(422, '连续音频与段落时间未能对齐。');
    }
    signal.throwIfAborted();
    await fs.chmod(output, 0o600);
    const metadata = path.join(work, 'samples.json');
    await fs.writeFile(metadata, JSON.stringify(samples), { mode: 0o600, flag: 'wx' });
    await fs.rename(output, streamFile(directory, key));
    await fs.rename(metadata, path.join(directory, key + '.json'));
    return samples;
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

async function publishStream({ root, book, manifest, initial, ffmpeg, ffprobe, signal }) {
  const tracks = audioRun(manifest, initial);
  if (!tracks.length) return null;
  const directory = path.join(root, book, 'streams');
  const key = createHash('sha256').update(JSON.stringify(['aac-48k-24000-v1', tracks.map(({ audio }) => [audio.audioKey, audio.ext])])).digest('hex');
  const sizes = await cachedSamples(directory, key, tracks.length) ?? await assembleStream({ directory, key, tracks, root, book, ffmpeg, ffprobe, signal });
  let samples = 0;
  const cues = tracks.map(({ page, segment }, index) => {
    const start = samples / STREAM_RATE;
    const size = sizes[index];
    samples += size;
    return { page, segment, start, duration: size / STREAM_RATE };
  });
  return { key, duration: samples / STREAM_RATE, cues };
}

function sessionData(book, state, { admin = false } = {}) {
  const { title, author = '', pages, start } = state.manifest;
  const progress = progressIn(state.manifest, state.cursor);
  const current = progress ? { page: progress.page, segment: progress.segment, time: progress.time } : start;
  const readablePages = pages.map(page => ({ ...page, segments: page.segments.map(({ audioKey, ext, ...segment }) => segment) }));
  const stream = state.stream && { duration: state.stream.duration, cues: state.stream.cues };
  return { id: book, revision: state.revision, sync: true, title, author, pages: admin ? pages : readablePages, start: current, progress, stream: stream ?? null };
}

function byteRange(header, size) {
  if (header === undefined) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d{0,16})-(\d{0,16})$/.exec(header);
  if (!match || !match[1] && !match[2]) return null;
  const first = match[1] && Number(match[1]);
  const second = match[2] && Number(match[2]);
  if (first !== '' && (!Number.isSafeInteger(first) || first >= size)) return null;
  if (second !== '' && !Number.isSafeInteger(second)) return null;
  if (first === '') return second > 0 ? { start: Math.max(0, size - second), end: size - 1 } : null;
  const end = second === '' ? size - 1 : Math.min(second, size - 1);
  return first <= end ? { start: first, end } : null;
}

async function serveAudio(request, response, file, type) {
  let handle;
  try {
    handle = await fs.open(file, 'r');
  } catch (error) {
    if (error.code === 'ENOENT') throw new HttpError(404, '此段音频尚未同步。');
    throw error;
  }
  let stream;
  try {
    const { size } = await handle.stat();
    const range = size > 0 && byteRange(request.headers.range, size);
    response.setHeader('Accept-Ranges', 'bytes');
    if (!range) {
      response.setHeader('Content-Range', 'bytes */' + size);
      return reply(response, 416);
    }
    const { start, end } = range;
    const partial = request.headers.range !== undefined;
    if (partial) response.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    response.setHeader('Content-Type', type);
    response.setHeader('Content-Length', end - start + 1);
    response.writeHead(partial ? 206 : 200);
    if (request.method === 'HEAD') return response.end();
    stream = handle.createReadStream({ start, end });
    await pipeline(stream, response);
  } finally {
    if (!stream) await handle.close();
  }
}

function createMobileSyncServer({ directory, adminKey, libraryPassphrase = '', ffmpeg = process.env.WEREAD_SYNC_FFMPEG || 'ffmpeg', ffprobe = process.env.WEREAD_SYNC_FFPROBE || 'ffprobe' } = {}) {
  if (typeof directory !== 'string' || !directory.trim()) throw new Error('请设置同步数据目录。');
  if (typeof adminKey !== 'string' || !/^[\x21-\x7e]{24,512}$/.test(adminKey)) throw new Error('请配置至少 24 位且不含空白的同步管理密钥。');
  const root = path.resolve(directory);
  const mutations = new Map();
  const publicationChanges = new Map();
  const capability = book => book + '.' + createHmac('sha256', adminKey).update('weread-mobile-reader:' + book).digest('base64url');

  if (libraryPassphrase && (typeof libraryPassphrase !== 'string' || libraryPassphrase.length < 12
    || libraryPassphrase.length > 512 || libraryPassphrase === adminKey)) {
    throw new Error('书架访问口令应独立设置，长度为 12 至 512 位。');
  }

  const libraryDigest = createHash('sha256').update(libraryPassphrase).digest('hex');
  const signLibrarySession = session => createHmac('sha256', adminKey)
    .update('weread-library-v1:' + libraryDigest + ':' + session).digest('base64url');
  const recent = new Map();
  const loginFailures = new Map();

  function libraryCookie(value, maxAge) {
    return LIBRARY_COOKIE + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + maxAge;
  }

  function requireLibrary(request) {
    if (!libraryPassphrase) throw new HttpError(503, '服务器尚未开启私有书架。');
    const value = request.headers.cookie?.split(';').map(part => part.trim())
      .find(part => part.startsWith(LIBRARY_COOKIE + '='))?.slice(LIBRARY_COOKIE.length + 1);
    const match = /^([0-9]{10}\.[a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/.exec(value || '');
    if (!match || Number(match[1].split('.')[0]) <= Math.floor(Date.now() / 1000)
      || !safeEqual(match[2], signLibrarySession(match[1]))) throw new HttpError(401, '请先登录私有书架。');
  }

  async function handleLibrary(request, response) {
    if (!libraryPassphrase) throw new HttpError(503, '服务器尚未开启私有书架。');
    if (request.url === '/api/library') {
      allow(request, response, 'GET');
      requireLibrary(request);
      let entries;
      try { entries = await fs.readdir(root, { withFileTypes: true }); }
      catch (error) { if (error.code !== 'ENOENT') throw error; entries = []; }
      const books = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || !ID.test(entry.name)) continue;
        const state = await readState(root, entry.name);
        if (!state) continue;
        const { pages } = state.manifest;
        const progress = progressIn(state.manifest, state.cursor);
        books.push({
          id: entry.name, title: state.manifest.title, author: state.manifest.author || '',
          chapter: pages[(progress || state.manifest.start).page].chapter,
          syncedChapter: pages.findLast(page => page.segments.some(segment => segment.ready))?.chapter ?? null,
          cachedPages: pages.filter(page => page.segments.every(segment => segment.ready)).length,
          totalPages: pages.length,
          listeningAt: progress?.updatedAt || null, updatedAt: state.updatedAt || 0
        });
      }
      books.sort((a, b) => (b.listeningAt || b.updatedAt) - (a.listeningAt || a.updatedAt) || a.title.localeCompare(b.title));
      return reply(response, 200, { books });
    }
    allow(request, response, 'POST');
    if (request.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, '请在书架页面操作。');
    if (request.url === '/api/library/logout') {
      response.setHeader('Set-Cookie', libraryCookie('', 0));
      return reply(response, 200, { ok: true });
    }
    if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw new HttpError(415, '请使用书架登录表单。');
    // The local reverse proxy groups attempts under its own socket address.
    const input = await readJSON(request, response, 4096);
    const client = request.socket.remoteAddress || '';
    const now = Date.now();
    for (const [address, value] of loginFailures) if (value.until <= now) loginFailures.delete(address);
    const attempts = loginFailures.get(client) || { count: 0, until: now + 60000 };
    if (attempts.count >= 10 || (!loginFailures.has(client) && loginFailures.size >= 1024)) {
      response.setHeader('Retry-After', String(Math.ceil((attempts.until - now) / 1000)));
      throw new HttpError(429, '尝试次数过多，请稍后再试。');
    }
    const supplied = typeof input?.passphrase === 'string' ? input.passphrase : '';
    if (!safeEqual(createHash('sha256').update(supplied).digest('hex'), libraryDigest)) {
      attempts.count++;
      loginFailures.set(client, attempts);
      throw new HttpError(401, '书架访问口令不正确。');
    }
    loginFailures.delete(client);
    const session = (Math.floor(Date.now() / 1000) + SESSION_SECONDS) + '.' + randomUUID();
    response.setHeader('Set-Cookie', libraryCookie(session + '.' + signLibrarySession(session), SESSION_SECONDS));
    return reply(response, 200, { ok: true });
  }

  function retainRevision(book, state) {
    const now = Date.now();
    for (const [revision, old] of recent) if (old.until <= now) recent.delete(revision);
    if (recent.size >= RECENT_REVISION_LIMIT) recent.delete(recent.keys().next().value);
    recent.set(state.revision, { book, state, until: now + RECENT_REVISION_MS });
  }

  async function pruneBookStreams(book, current) {
    const now = Date.now();
    const retained = new Set([current?.key]);
    for (const revision of recent.values()) {
      if (revision.book === book && revision.until > now) retained.add(revision.state.stream?.key);
    }
    const directory = path.join(root, book, 'streams');
    try {
      const files = await fs.readdir(directory);
      for (const file of files) {
        const match = /^([a-f0-9]{64})\.(?:m4a|json)$/.exec(file);
        if (match && !retained.has(match[1])) await fs.rm(path.join(directory, file), { force: true });
      }
    } catch {
      // Cleanup of generated audio must not invalidate a successful publication.
    }
  }

  function forgetRevisions(book) {
    for (const [revision, old] of recent) if (old.book === book) recent.delete(revision);
  }

  function readRevision(book, state, revision) {
    if (!revision || revision === state.revision) return state;
    const old = recent.get(revision);
    return old?.book === book && old.until > Date.now() ? old.state : null;
  }

  function selectedBook(request, query, key = authKey(request)) {
    if (!query.has('book')) return readerBook(key);
    requireLibrary(request);
    const book = query.get('book');
    requireValid(ID.test(book), '书籍标识无效。');
    return book;
  }

  function mutate(book, operation, queue = mutations) {
    const pending = (queue.get(book) || Promise.resolve()).then(operation);
    const done = pending.catch(() => {});
    queue.set(book, done);
    void done.then(() => {
      if (queue.get(book) === done) queue.delete(book);
    });
    return pending;
  }

  function readerBook(key) {
    const match = CAPABILITY.exec(key || '');
    if (!match || !safeEqual(key, capability(match[1]))) throw new HttpError(401, '请使用有效的手机续读链接。');
    return match[1];
  }

  async function bookState(book) {
    const state = await readState(root, book);
    if (!state) throw new HttpError(404, '此书尚未同步或已被移除。');
    return state;
  }

  async function handleAdmin(request, response, book, resource, digest) {
    if (!safeEqual(authKey(request), adminKey)) throw new HttpError(401, '同步管理密钥无效。');
    if (digest) {
      allow(request, response, 'HEAD', 'PUT');
      const file = audioFile(root, book, digest);
      if (request.method === 'HEAD') return reply(response, await regularFile(file) ? 200 : 404);
      await mutate(book, () => saveAudio(request, response, file, digest));
      return reply(response, 201, { ok: true });
    }
    if (!resource) {
      allow(request, response, 'DELETE');
      await mutate(book, () => mutate(book, async () => {
        await fs.rm(path.join(root, book), { recursive: true, force: true });
        forgetRevisions(book);
      }), publicationChanges);
      return reply(response, 200, { ok: true });
    }
    allow(request, response, 'GET', 'HEAD', 'PUT');
    if (request.method === 'HEAD') {
      const state = await bookState(book);
      if (state.sourceFingerprint) response.setHeader('X-Weread-Snapshot', state.sourceFingerprint);
      return reply(response, 200);
    }
    if (request.method === 'GET') return reply(response, 200, { ok: true, key: capability(book), ...sessionData(book, await bookState(book), { admin: true }) });

    const input = await readJSON(request, response, MAX_MANIFEST);
    const incoming = normalizeManifest(input);
    const handoff = input.handoff === true;
    const automatic = !handoff && typeof input.sourceFingerprint === 'string' && HASH.test(input.sourceFingerprint);
    const disconnected = new AbortController();
    const cancel = () => disconnected.abort();
    const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(MEDIA_TIMEOUT)]);
    response.once('close', cancel);
    request.socket.setTimeout(MEDIA_TIMEOUT + 30_000);
    try {
      return await mutate(book, async () => {
        const previous = await readState(root, book);
        const manifest = automatic ? mergeManifest(previous?.manifest, incoming) : incoming;
        const serialized = JSON.stringify(manifest);
        const fingerprint = createHash('sha256').update(serialized).digest('hex');
        if (automatic && Buffer.byteLength(serialized) > MAX_MANIFEST) {
          throw new HttpError(413, '合并后的书籍清单超过大小上限。');
        }
        const audio = new Set(manifest.pages.flatMap(page => page.segments.filter(segment => segment.ready).map(segment => segment.audioKey)));
        for (const key of audio) {
          if (!await regularFile(audioFile(root, book, key))) throw new HttpError(422, '清单引用的音频尚未上传。');
        }
        const initial = progressIn(manifest, handoff ? null : previous?.cursor) || manifest.start;
        const stream = await publishStream({ root, book, manifest, initial, ffmpeg, ffprobe, signal });
        return mutate(book, async () => {
          signal.throwIfAborted();
          // Media assembly can take minutes. Preserve checkpoints accepted while it ran.
          const latest = await readState(root, book);
          const cursor = handoff ? cursorFor(manifest, manifest.start) : latest?.cursor ?? null;
          const samePublication = latest?.fingerprint === fingerprint && (latest.stream?.key ?? null) === (stream?.key ?? null);
          const revision = !handoff && samePublication
            ? latest.revision
            : createHash('sha256').update(fingerprint).update(randomUUID()).digest('hex');
          await writeState(root, book, {
            revision, fingerprint, manifest, cursor, stream,
            updatedAt: samePublication ? latest.updatedAt || Date.now() : Date.now(),
            ...(automatic ? { sourceFingerprint: input.sourceFingerprint } : {})
          });
          if (automatic && latest && revision !== latest.revision) retainRevision(book, latest);
          if (!automatic) forgetRevisions(book);
          if (automatic&&manifest.pages.some(page=>page.bookPage))await pruneBookStreams(book,stream);
          return reply(response, 200, { ok: true, key: capability(book), revision });
        });
      }, publicationChanges);
    } catch (error) {
      if (signal.aborted) throw new HttpError(503, '音频流生成已取消或超时。');
      throw error;
    } finally {
      response.removeListener('close', cancel);
      request.socket.setTimeout(120000);
    }
  }

  async function handleReader(request, response) {
    const [resource, search] = request.url.split('?', 2);
    const selection = new URLSearchParams(search);
    if (resource === '/api/session') {
      allow(request, response, 'GET', 'HEAD');
      const book = selectedBook(request, selection);
      const state = await bookState(book);
      if (request.method === 'HEAD') {
        response.setHeader('X-Weread-Revision', state.revision);
        response.setHeader('X-Weread-Cached-Pages', state.manifest.pages.filter(page => page.segments.every(segment => segment.ready)).length);
        return reply(response, 200);
      }
      return reply(response, 200, sessionData(book, state));
    }
    if (resource === '/api/progress') {
      allow(request, response, 'POST');
      const book = selectedBook(request, selection);
      if (selection.has('book') && request.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, '请在书架页面操作。');
      const input = await readJSON(request, response, 4096);
      requireValid(typeof input?.revision === 'string' && HASH.test(input.revision), '同步版本无效。');
      return mutate(book, async () => {
        const state = await bookState(book);
        const { revision, manifest } = state;
        const source = readRevision(book, state, input.revision);
        const cursor = source && cursorFor(source.manifest, position(input, source.manifest.pages));
        if (!progressIn(manifest, cursor)) return reply(response, 409, { ok: false, revision, progress: progressIn(manifest, state.cursor) });
        state.cursor = cursor;
        await writeState(root, book, state);
        return reply(response, 200, { ok: true, revision, progress: progressIn(manifest, state.cursor) });
      });
    }
    const streamMatch = STREAM_ROUTE.exec(request.url);
    const match = AUDIO_ROUTE.exec(request.url);
    if (!streamMatch && !match) throw new HttpError(404, '此页面不存在。');
    allow(request, response, 'GET', 'HEAD');
    const query = new URLSearchParams(streamMatch ? streamMatch[1] : match[3]);
    const book = selectedBook(request, query, query.get('key'));
    const latest = await bookState(book);
    const state = readRevision(book, latest, query.get('revision'));
    if (!state) throw new HttpError(409, '书籍已更新，请重新打开。');
    if (streamMatch) {
      if (!state.stream) throw new HttpError(404, '此位置尚无连续音频流。');
      return serveAudio(request, response, streamFile(path.join(root, book, 'streams'), state.stream.key), 'audio/mp4');
    }
    const segment = state.manifest.pages[Number(match[1])]?.segments[Number(match[2])];
    if (!segment?.ready) throw new HttpError(404, '此段音频尚未同步。');
    await serveAudio(request, response, audioFile(root, book, segment.audioKey), AUDIO_TYPES[segment.ext]);
  }

  const server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 15000, requestTimeout: 90000, keepAliveTimeout: 5000 }, (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");

    async function route() {
      if (['/api/library', '/api/library/login', '/api/library/logout'].includes(request.url)) {
        return handleLibrary(request, response);
      }
      if (request.url === '/api/sync/check') {
        allow(request, response, 'GET');
        if (!safeEqual(authKey(request), adminKey)) throw new HttpError(401, '同步管理密钥无效。');
        return reply(response, 200, { autoSync: Boolean(libraryPassphrase) });
      }
      const asset = STATIC.get(request.url) || (BOOK_PAGE.test(request.url) ? STATIC.get('/') : null);
      if (asset) {
        allow(request, response, 'GET', 'HEAD');
        const content = await fs.readFile(path.join(__dirname, '../desktop', asset[0]));
        response.setHeader('Content-Type', asset[1]);
        response.setHeader('Content-Length', content.length);
        response.writeHead(200);
        return response.end(request.method === 'HEAD' ? undefined : content);
      }
      const admin = BOOK_ROUTE.exec(request.url);
      if (admin) return handleAdmin(request, response, admin[1], admin[2], admin[3]);
      return handleReader(request, response);
    }
    void route().catch(error => {
      if (response.destroyed) return;
      if (response.headersSent) return response.destroy();
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof HttpError ? error.message : '同步服务暂时无法处理此请求。';
      reply(response, status, { ok: false, error: message });
    });
  });
  server.maxConnections = 64;
  server.setTimeout(120000, socket => socket.destroy());
  return server;
}

module.exports = { createMobileSyncServer };

if (require.main === module) {
  try {
    const server = createMobileSyncServer({
      directory: process.env.WEREAD_SYNC_DATA_DIR,
      adminKey: process.env.WEREAD_SYNC_ADMIN_KEY,
      libraryPassphrase: process.env.WEREAD_SYNC_LIBRARY_PASSPHRASE
    });
    const address = process.env.WEREAD_SYNC_HOST || '127.0.0.1';
    const port = Number(process.env.WEREAD_SYNC_PORT || 8787);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('同步服务端口无效。');
    server.on('error', () => {
      process.stderr.write('同步服务无法监听，请检查地址和端口。\n');
      process.exitCode = 1;
    });
    server.listen(port, address, () => process.stdout.write('微信读书同步服务已启动。\n'));
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
