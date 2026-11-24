'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createMobileSyncServer } = require('../sync/mobile-sync-server.cjs');
const { wave } = require('./helpers/audio.cjs');

const adminKey = 'book-sync-test-key-random-and-long';
const book = 'test-book';
const manifestPath = '/api/sync/books/' + book + '/manifest';
const audio = wave(30);
const digest = createHash('sha256').update(audio).digest('hex');
const audioPath = '/api/sync/books/' + book + '/audio/' + digest;
const manifest = {
  title: '测试书',
  pages: [{ id: 'page-a', chapter: '测试章', segments: [
    { id: 'segment-a', text: '第一段', ready: true, duration: 30, audioKey: digest, ext: '.wav', file: '/should-not-be-serialized' },
    { id: 'segment-b', text: '第二段', ready: false, duration: null }
  ] }],
  start: { page: 0, segment: 0, time: 0.5 }
};

function request(url, resource, { method = 'GET', headers = {}, body, key } = {}) {
  if (body && !Buffer.isBuffer(body)) body = Buffer.from(JSON.stringify(body));
  if (key) headers = { ...headers, Authorization: 'Bearer ' + key };
  if (body) headers = { ...headers, 'Content-Length': body.length };
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(resource, url), { method, headers, agent: false }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const data = response.headers['content-type']?.startsWith('application/json') && bytes.length ? JSON.parse(bytes) : null;
        resolve({ status: response.statusCode, headers: response.headers, body: bytes, data });
      });
      response.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'weread-mobile-sync-'));
  let server;
  async function close() {
    if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  async function start(media = {}) {
    server = createMobileSyncServer({ directory, adminKey, ...media });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    return 'http://127.0.0.1:' + server.address().port;
  }
  t.after(async () => {
    await close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  return { url: await start(), close, start, directory };
}

function upload(url, body = audio, options = {}) {
  return request(url, audioPath, { method: 'PUT', key: adminKey, body, ...options });
}

function publish(url, body = manifest) {
  return request(url, manifestPath, { method: 'PUT', key: adminKey, body });
}

test('认证、内容校验、清理及最小化的手机会话', async t => {
  const { url } = await fixture(t);
  assert.equal((await upload(url, audio, { key: null })).status, 401);
  assert.equal((await upload(url, Buffer.from('wrong'))).status, 422);
  assert.equal((await request(url, audioPath, { method: 'HEAD', key: adminKey })).status, 404);
  assert.equal((await publish(url)).status, 422);
  assert.equal((await upload(url)).status, 201);
  assert.equal((await request(url, audioPath, { method: 'HEAD', key: adminKey })).status, 200);
  const published = await publish(url);
  assert.equal(published.status, 200);
  assert.match(published.data.key, /^test-book\.[\w-]{43}$/);
  assert.match(published.data.revision, /^[0-9a-f]{64}$/);
  for (const key of [null, adminKey, published.data.key + 'x']) assert.equal((await request(url, '/api/session', { key })).status, 401);
  const key = published.data.key;
  const session = await request(url, '/api/session', { key });
  assert.equal(session.status, 200);
  assert.equal(session.headers['cache-control'], 'no-store');
  assert.equal(session.headers['referrer-policy'], 'no-referrer');
  assert.equal(session.headers['x-content-type-options'], 'nosniff');
  assert.equal(session.data.sync, true);
  assert.equal(session.data.title, manifest.title);
  assert.deepEqual(session.data.start, manifest.start);
  assert.deepEqual(session.data.pages[0].segments[0], { id: 'segment-a', text: '第一段', ready: true, duration: 30 });
  assert.doesNotMatch(session.body.toString(), /should-not-be-serialized|book-sync-test-key/);
  assert.equal((await request(url, manifestPath, { key })).status, 401);
  const desktop = await request(url, manifestPath, { key: adminKey });
  assert.equal(desktop.data.key, key);
  assert.equal(desktop.data.pages[0].segments[0].audioKey, digest);
  assert.equal((await request(url, '/sync/mobile-sync-server.cjs', { key })).status, 404);
  assert.equal((await request(url, '/api/sync/books/' + book, { method: 'DELETE', key: adminKey })).status, 200);
  assert.equal((await request(url, '/api/session', { key })).status, 404);
  assert.equal((await request(url, audioPath, { method: 'HEAD', key: adminKey })).status, 404);
});

test('手机支持字节范围播放，仅提供清单中已就绪的音频', async t => {
  const { url } = await fixture(t);
  await upload(url);
  const { key } = (await publish(url)).data;
  const resource = '/api/audio/0/0?key=' + encodeURIComponent(key);
  assert.equal((await request(url, '/api/audio/0/0')).status, 401);
  assert.equal((await request(url, '/api/audio/0/1?key=' + key)).status, 404);
  assert.equal((await request(url, '/api/audio/2/0?key=' + key)).status, 404);
  const complete = await request(url, resource);
  assert.equal(complete.status, 200);
  assert.equal(complete.headers['content-type'], 'audio/wav');
  assert.equal(complete.headers['accept-ranges'], 'bytes');
  assert.deepEqual(complete.body, audio);
  for (const [Range, first, last] of [['bytes=2-4', 2, 4], ['bytes=7-', 7, audio.length - 1], ['bytes=-2', audio.length - 2, audio.length - 1], [`bytes=8-${audio.length + 50}`, 8, audio.length - 1]]) {
    const partial = await request(url, resource, { headers: { Range } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers['content-range'], 'bytes ' + first + '-' + last + '/' + audio.length);
    assert.deepEqual(partial.body, audio.subarray(first, last + 1));
  }
  const head = await request(url, resource, { method: 'HEAD', headers: { Range: 'bytes=1-2' } });
  assert.equal(head.status, 206);
  assert.equal(head.headers['content-length'], '2');
  assert.equal(head.body.length, 0);
  for (const Range of [`bytes=${audio.length}-`, 'bytes=2-1', 'bytes=-0', 'bytes=0-0,3-4']) {
    const rejected = await request(url, resource, { headers: { Range } });
    assert.equal(rejected.status, 416);
    assert.equal(rejected.headers['content-range'], 'bytes */' + audio.length);
  }
});

test('服务重启及清单重排后保持手机位置，明确的桌面交接可更新位置', async t => {
  const { url, close, start } = await fixture(t);
  await upload(url);
  const { key, revision } = (await publish(url)).data;
  const position = { page: 0, segment: 0, time: 19.25 };
  const saved = await request(url, '/api/progress', { method: 'POST', key, body: { ...position, revision } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.revision, revision);
  await close();
  const reopened = await start();
  assert.deepEqual((await request(reopened, '/api/session', { key })).data.start, position);

  const reordered = { ...manifest, pages: [{ id: 'new-page', chapter: '前言', segments: [{ id: 'new-segment', text: '新增段', ready: false }] }, ...manifest.pages] };
  const update = await publish(reopened, reordered);
  assert.equal(update.data.key, key);
  assert.notEqual(update.data.revision, revision);
  assert.deepEqual((await request(reopened, '/api/session', { key })).data.start, { ...position, page: 1 });
  const stale = await request(reopened, '/api/progress', { method: 'POST', key, body: { ...position, revision } });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.revision, update.data.revision);
  assert.equal((await request(reopened, '/api/audio/0/0?key=' + key + '&revision=' + revision)).status, 409);

  const handoff = await publish(reopened, { ...reordered, handoff: true });
  assert.notEqual(handoff.data.revision, update.data.revision);
  const staleWriter = await request(reopened, '/api/progress', { method: 'POST', key, body: { page: 1, segment: 0, time: 29, revision: update.data.revision } });
  assert.equal(staleWriter.status, 409);
  assert.equal(staleWriter.data.revision, handoff.data.revision);
  const handedOff = await request(reopened, '/api/session', { key });
  assert.deepEqual(handedOff.data.start, manifest.start);
  const repeated = await publish(reopened, reordered);
  assert.equal(repeated.data.revision, handoff.data.revision);
});

test('拒绝重复清单标识、越界位置和无效方法', async t => {
  const { url } = await fixture(t);
  await upload(url);
  assert.equal((await publish(url, { ...manifest, pages: [manifest.pages[0], manifest.pages[0]] })).status, 400);
  assert.equal((await publish(url, { ...manifest, start: { page: 1, segment: 0, time: 0 } })).status, 400);
  assert.equal((await request(url, manifestPath, { method: 'POST', key: adminKey })).status, 405);
});

test('入口仅提供固定的手机资源，并在接收超大上传前拒绝请求', async t => {
  const { url } = await fixture(t);
  for (const [asset, type] of [['/', 'text/html'], ['/mobile-listen.js', 'text/javascript'], ['/mobile-listen.css', 'text/css']]) {
    const result = await request(url, asset);
    assert.equal(result.status, 200);
    assert.equal(result.headers['content-type'], type + '; charset=utf-8');
    assert.equal(result.headers['access-control-allow-origin'], undefined);
    assert.match(result.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.ok(result.body.length > 0);
  }
  assert.equal((await request(url, '/desktop/shell.html')).status, 404);
  const oversized = await request(url, audioPath, { method: 'PUT', key: adminKey, headers: { 'Content-Length': (32 * 1024 * 1024 + 1).toString() } });
  assert.equal(oversized.status, 413);
  assert.equal((await request(url, audioPath, { method: 'HEAD', key: adminKey })).status, 404);
});

test('单一音频流跨书页、支持拖动，遇到缓存缺口停止且重启保持同一文件', async t => {
  const { url, close, start, directory } = await fixture(t);
  await upload(url);
  const ready = manifest.pages[0].segments[0];
  const gap = manifest.pages[0].segments[1];
  const bookData = {
    ...manifest,
    pages: [
      { id: 'first', chapter: '第一章', segments: [ready] },
      { id: 'second', chapter: '第二章', segments: [{ ...ready, id: 'next' }, gap, { ...ready, id: 'after-gap' }] }
    ],
    start: { page: 1, segment: 0, time: 4 }
  };
  const published = await publish(url, bookData);
  assert.equal(published.status, 200);
  const { key, revision } = published.data;
  const { stream } = (await request(url, '/api/session', { key })).data;
  assert.deepEqual(stream, { duration: 60, cues: [
    { page: 0, segment: 0, start: 0, duration: 30 },
    { page: 1, segment: 0, start: 30, duration: 30 }
  ] });
  const resource = '/api/stream?key=' + key + '&revision=' + revision;
  assert.equal((await request(url, '/api/stream')).status, 401);
  const payload = await request(url, resource);
  assert.equal(payload.status, 200);
  assert.equal(payload.headers['content-type'], 'audio/mp4');
  assert.equal(payload.body.subarray(4, 8).toString(), 'ftyp');
  assert.ok(payload.body.indexOf('moov') > 0 && payload.body.indexOf('moov') < payload.body.indexOf('mdat'));
  const partial = await request(url, resource, { headers: { Range: 'bytes=4-7' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.body.toString(), 'ftyp');
  const head = await request(url, resource, { method: 'HEAD' });
  assert.equal(head.headers['content-length'], String(payload.body.length));
  assert.equal(head.body.length, 0);

  await close();
  const reopened = await start({ ffmpeg: path.join(directory, 'missing-ffmpeg') });
  assert.equal((await publish(reopened, bookData)).data.revision, revision);
  assert.deepEqual((await request(reopened, resource)).body, payload.body);
  const extended = {
    ...bookData,
    pages: [{ ...bookData.pages[0], segments: [ready, { ...ready, id: 'added' }] }, bookData.pages[1]]
  };
  assert.equal((await publish(reopened, extended)).status, 503);
  assert.equal((await request(reopened, '/api/session', { key })).data.revision, revision);
  assert.deepEqual((await request(reopened, resource)).body, payload.body);
  const atGap = await publish(reopened, { ...bookData, start: { page: 1, segment: 1, time: 0 }, handoff: true });
  assert.equal(atGap.status, 200);
  assert.equal((await request(reopened, '/api/session', { key })).data.stream, null);
  assert.equal((await request(reopened, resource)).status, 409);
  assert.equal((await request(reopened, '/api/stream?key=' + key + '&revision=' + atGap.data.revision)).status, 404);
});
