'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { cacheKey, splitAudioText } = require('./audio-cache.cjs');
const { validDuration } = require('./audio-timeline.cjs');
const { bookIdentity, isBookURL } = require('./policy.cjs');

const TTS_ENGINES = new Set(['breeze', 'breeze-api', '302', 'meoo']);
const MAX_TEXT_LENGTH = 50000;

function voiceIdentity(config) {
  if (!TTS_ENGINES.has(config?.engine) || typeof config.model !== 'string' || !config.model
    || typeof config.voice !== 'string' || !config.voice) return null;
  return { engine: config.engine, model: config.model, voice: config.voice };
}

function stableId(fields) {
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

function isSelectedPage(page, book) {
  return isBookURL(page?.url) && bookIdentity(page.url) === book
    && typeof page.text === 'string' && page.text.trim() && page.text.length <= MAX_TEXT_LENGTH;
}

function findAudio(store, identity) {
  if (!identity) return null;
  const entry = store.getAudioMeta(identity);
  if (!entry || !['.wav', '.mp3'].includes(entry.ext)) return null;
  const file = path.join(store.audioDir, cacheKey(identity) + entry.ext);
  if (entry.file !== file) return null;
  try {
    if (!fs.lstatSync(store.audioDir).isDirectory()) return null;
    const stat = fs.lstatSync(file);
    return stat.isFile() && stat.size > 0 ? entry : null;
  } catch {
    return null;
  }
}

function cachedExcerpt(store, url, book) {
  const chapters = store.catalog(url)?.chapters || [];
  const order = new Map();
  for (const [index, { title }] of chapters.entries()) {
    order.set(title, order.has(title) ? undefined : index);
  }
  let chapter = '';
  let lastKnownOrder = -1;
  const visited = new Set();
  const pages = [];
  // Store insertion order survives a refresh of an existing page. A known chapter
  // reversal or repeated chapter afterwards marks a separate reading sequence.
  for (const page of store.pages) {
    if (!isSelectedPage(page, book)) continue;
    if (page.chapter && page.chapter !== chapter) {
      const index = order.get(page.chapter);
      if (visited.has(page.chapter) || (index !== undefined && index < lastKnownOrder)) break;
      if (index !== undefined) lastKnownOrder = index;
      chapter = page.chapter;
      visited.add(chapter);
    }
    pages.push(page);
  }
  return pages;
}

function cachedArchive(store, url, book) {
  const pages = store.pages.filter(page => isSelectedPage(page, book));
  const order = new Map();
  for (const [index, { title }] of (store.catalog(url)?.chapters || []).entries()) {
    if (!order.has(title)) order.set(title, index);
  }
  return pages.sort((a, b) => {
    if (a.bookPage || b.bookPage) return (a.bookPage ?? Infinity) - (b.bookPage ?? Infinity);
    return (order.get(a.chapter) ?? Infinity) - (order.get(b.chapter) ?? Infinity);
  });
}

function buildMobileListenSource({ store, url, title, author, config, position, archive = false }) {
  const book = bookIdentity(url);
  const voice = voiceIdentity(config);
  const voiceKey = JSON.stringify(voice);
  const live = isSelectedPage(position, book) && voiceKey === JSON.stringify(voiceIdentity(position.config));
  const selectedPages = live ? [position] : archive ? cachedArchive(store, url, book) : cachedExcerpt(store, url, book);
  if (live && Array.isArray(position.nextPages)) {
    for (const page of position.nextPages) {
      if (!isSelectedPage(page, book)) break;
      selectedPages.push(page);
    }
  }

  const identities = [];
  const pages = [];
  const seen = new Set();
  let firstReady = null;
  for (const page of selectedPages) {
    const rawText = typeof page.rawText === 'string' && page.rawText.trim() ? page.rawText : page.text;
    const pageId = stableId(['mobile-listen-page', book, rawText.replace(/\s/gu, '')]);
    if (seen.has(pageId)) {
      if (archive) continue;
      break;
    }
    seen.add(pageId);
    const pageIdentities = [];
    const segments = splitAudioText(page.text, voice?.engine === 'breeze' ? 120 : 600).map((text, index) => {
      const identity = voice ? { ...voice, book, text } : null;
      const entry = findAudio(store, identity);
      if (entry && !firstReady) firstReady = { page: pages.length, segment: index, time: 0 };
      pageIdentities.push(entry ? identity : null);
      return {
        id: stableId(['mobile-listen-segment', pageId, voiceKey, index, text]),
        text,
        ready: Boolean(entry),
        duration: validDuration(entry?.duration) ? entry.duration : null,
      };
    });
    if (segments.length) {
      pages.push({ id: pageId, chapter: page.chapter || '', ...(page.bookPage?{bookPage:page.bookPage}:{}), segments });
      identities.push(pageIdentities);
    }
  }
  if (!pages.length) throw new Error('这本书还没有可同步的正文。');

  // The active segment remains the starting point even when its audio is missing.
  let start = firstReady || { page: 0, segment: 0, time: 0 };
  if (live) {
    const segment = Number.isSafeInteger(position.index) && pages[0].segments[position.index] ? position.index : 0;
    const current = pages[0].segments[segment];
    const time = current.ready && Number.isFinite(position.time) && position.time > 0
      ? Math.min(position.time, current.duration ?? position.time) : 0;
    start = { page: 0, segment, time };
  }

  const savedTitle = store.pages.find(page => isSelectedPage(page, book) && page.title)?.title;
  const writer = typeof author === 'string' ? author.trim().slice(0, 200) : '';
  const manifest = { title: title?.trim() || savedTitle || '未命名书籍', ...(writer ? { author: writer } : {}), pages, start };
  function resolveAudio(page, segment) {
    if (!Number.isSafeInteger(page) || !Number.isSafeInteger(segment)) return null;
    const entry = findAudio(store, identities[page]?.[segment]);
    return entry ? { file: entry.file, ext: entry.ext } : null;
  }
  return { manifest, resolveAudio };
}

module.exports = { buildMobileListenSource };
