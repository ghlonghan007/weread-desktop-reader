'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PersistentAudioStore } = require('../desktop/book-cache.cjs');
const { SpeechSession } = require('../desktop/speech-session.cjs');
const { splitAudioText } = require('../desktop/audio-cache.cjs');
const { bookIdentity } = require('../desktop/policy.cjs');
const { wave } = require('./helpers/audio.cjs');

const url = 'https://weread.qq.com/web/reader/12345678901234567890123';
const chapterURL = chapter => url + 'k' + chapter;
const otherURL = 'https://weread.qq.com/web/reader/otherbook';
const config = { engine: 'breeze', model: 'test-model', voice: 'selected' };
const otherVoice = { ...config, voice: 'other' };

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mobile-listen-source-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new PersistentAudioStore({ dir });
  const cachePage = async (page, voice = config) => {
    const saved = await store.savePage({ url, ...page });
    const parts = splitAudioText(saved.text, voice.engine === 'breeze' ? 120 : 600);
    const files = await Promise.all(parts.map(text => store.writeAudio({
      book: saved.book, ...voice, chapter: saved.chapter, text,
    }, wave(2), { duration: 2 })));
    return files;
  };
  const source = options => require('../desktop/mobile-listen-source.cjs')
    .buildMobileListenSource({ store, url, config, ...options });
  return { store, cachePage, source };
}

test('未朗读时仅分享规范书号匹配的本机页和当前声音，从首个可播放位置开始', async t => {
  const { cachePage, source } = await fixture(t);
  await cachePage({ url: otherURL, chapter: '其他书', text: '别书不应导出。' });
  await cachePage({ url: chapterURL('a'), title: '保存的书名', chapter: '第一章', text: '这段只有其他声音。' }, otherVoice);
  const [file] = await cachePage({ url: chapterURL('a'), title: '保存的书名', chapter: '第一章', text: '缓存正文。' });
  const { manifest, resolveAudio } = source({ url: chapterURL('b') + '?private=1' });
  assert.deepEqual({ ...manifest, pages: manifest.pages.map(({ chapter, segments }) => ({
    chapter, segments: segments.map(({ text, ready, duration }) => ({ text, ready, duration })),
  })) }, {
    title: '保存的书名',
    pages: [
      { chapter: '第一章', segments: [{ text: '这段只有其他声音。', ready: false, duration: null }] },
      { chapter: '第一章', segments: [{ text: '缓存正文。', ready: true, duration: 2 }] },
    ],
    start: { page: 1, segment: 0, time: 0 },
  });
  assert.deepEqual(resolveAudio(1, 0), { file: file.file, ext: '.wav' });
  assert.equal(resolveAudio(0, 0), null);
  assert.equal(resolveAudio('1', 0), null);
  assert.equal(resolveAudio(1, 1), null);
  assert.equal(resolveAudio(-1, 0), null);
  assert.ok(!JSON.stringify(manifest).includes(file.file));
  assert.match(manifest.pages[0].id, /^[a-f\d]{64}$/);
  assert.match(manifest.pages[1].segments[0].id, /^[a-f\d]{64}$/);
  assert.equal(source().manifest.pages[1].id, manifest.pages[1].id);
  const alternate = source({ config: otherVoice }).manifest.pages[1];
  assert.equal(alternate.id, manifest.pages[1].id);
  assert.notEqual(alternate.segments[0].id, manifest.pages[1].segments[0].id);
});

test('续听保留当前段时间与桌面已验证的前进顺序，不回退到较早缓存页', async t => {
  const { cachePage, source } = await fixture(t);
  const text = '甲'.repeat(120) + '当前页第二段。';
  await cachePage({ url: chapterURL('b'), chapter: '第二章', text });
  await cachePage({ url: chapterURL('a'), chapter: '第一章', text: '以前独立任务缓存的页面。' });
  await cachePage({ url: chapterURL('d'), chapter: '第四章', text: '远处独立任务缓存的页面。' });
  await cachePage({ url: chapterURL('c'), chapter: '第三章', text: '桌面验证过的下一页。' });
  const { manifest } = source({
    title: '当前书名',
    position: {
      url: chapterURL('b'), chapter: '第二章', rawText: text, text, config, index: 1, time: 1.25,
      nextPages: [{ url: chapterURL('c'), chapter: '第三章', text: '桌面验证过的下一页。' }],
    },
  });
  assert.equal(manifest.title, '当前书名');
  assert.deepEqual(manifest.pages.map(page => page.chapter), ['第二章', '第三章']);
  assert.deepEqual(manifest.start, { page: 0, segment: 1, time: 1.25 });
});

test('当前页音频有缺口时仍保留准确段号，不静默跳回前一段', async t => {
  const { store, cachePage, source } = await fixture(t);
  const text = '甲'.repeat(120) + '当前这段尚不可用。';
  const files = await cachePage({ chapter: '第一章', text });
  await fs.rm(files[1].file);
  const { manifest, resolveAudio } = source({ position: { url, chapter: '第一章', text, config, index: 1, time: .5 } });
  assert.equal(manifest.pages[0].segments[1].ready, false);
  assert.deepEqual(manifest.start, { page: 0, segment: 1, time: 0 });
  assert.equal(resolveAudio(0, 1), null);
  assert.ok(store.getAudioMeta({ ...config, book: bookIdentity(url), text: '当前这段尚不可用。' }));
});

test('缓存冷启动遵循现有目录，遇到顺序回退就结束此摘录', async t => {
  const { store, cachePage, source } = await fixture(t);
  await store.saveCatalog(url, ['前章', '开始章', '下章'].map((title, index) => ({ title, index, level: 1 })));
  await cachePage({ url: chapterURL('b'), chapter: '开始章', text: '先缓存当前。' });
  await cachePage({ url: chapterURL('c'), chapter: '下章', text: '再缓存后续。' });
  await cachePage({ url: chapterURL('a'), chapter: '前章', text: '后来单独缓存先前的章。' });
  const { manifest } = source();
  assert.deepEqual(manifest.pages.map(page => page.chapter), ['开始章', '下章']);
});

test('不采用异书或旧音色的桌面断点，缺失音频或系统声音可分享文字', async t => {
  const { cachePage, source } = await fixture(t);
  assert.throws(() => source({ url: 'https://example.org/private' }), /书籍链接/);
  assert.throws(() => source(), /没有.*正文/);
  await cachePage({ chapter: '起点', text: '本书缓存。' }, otherVoice);
  assert.equal(source().manifest.pages[0].segments[0].ready, false);
  assert.equal(source({ config: null }).manifest.pages[0].segments[0].ready, false);
  await cachePage({ chapter: '起点', text: '本书缓存。' });
  for (const position of [
    { url: otherURL, config, text: '其他书桌面。', index: 0, time: 1 },
    { url, config: otherVoice, text: '本书缓存。', index: 0, time: 1 },
  ]) {
    const { manifest } = source({ position });
    assert.deepEqual(manifest.start, { page: 0, segment: 0, time: 0 });
  }
});

test('已分享的音频删除或替换为符号链接后不可继续解析', async t => {
  const { store, cachePage, source } = await fixture(t);
  const [entry] = await cachePage({ chapter: '缓存章', text: '唯一缓存段。' });
  const { resolveAudio } = source();
  await fs.rm(entry.file);
  assert.equal(resolveAudio(0, 0), null);
  const outside = path.join(store.dir, 'outside.wav');
  await fs.writeFile(outside, wave(2));
  await fs.symlink(outside, entry.file);
  assert.equal(resolveAudio(0, 0), null);
  assert.equal(source().manifest.pages[0].segments[0].ready, false);
});

test('SpeechSession 提供当前段内秒数和连续的预读页，不泄露内部配置', () => {
  const service = new SpeechSession({});
  assert.equal(service.mobilePlaybackPosition(), null);
  const book = bookIdentity(url);
  const live = { book, config: { ...config, apiKey: 'not returned' }, current: 2, playback: { index: 0, time: 1.5 } };
  live.pages = new Map([
    [2, service.page(live, 2, '当前页。', chapterURL('a'), '原始正文。', '第一章')],
    [3, service.page(live, 3, '下一页。', chapterURL('b'), '下一页。', '第二章')],
    [5, service.page(live, 5, '不可跨过第四页。', chapterURL('c'))],
  ]);
  service.session = live;
  assert.deepEqual(service.mobilePlaybackPosition(), {
    url: chapterURL('a'), chapter: '第一章', rawText: '原始正文。', text: '当前页。', config, index: 0, time: 1.5,
    nextPages: [{ url: chapterURL('b'), chapter: '第二章', rawText: '下一页。', text: '下一页。' }],
  });
});
