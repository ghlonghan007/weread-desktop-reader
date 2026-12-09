'use strict';

const { createHash } = require('node:crypto');
const { buildMobileListenSource } = require('./mobile-listen-source.cjs');
const { mobileBookID, publishMobileBook } = require('./mobile-sync-client.cjs');

function cachedBooks(store) {
  const books = new Map();
  for (const page of store.pages) {
    const stored = books.get(page.book);
    if (!stored || (!stored.title && page.title)) books.set(page.book, page);
  }
  return books;
}

function cachedSource(store, page, voices, author) {
  let chosen;
  let highest = -1;
  for (const config of voices.length ? voices : [null]) {
    const source = buildMobileListenSource({ store, url: page.url, author, config, archive: true });
    const count = source.manifest.pages.reduce((total, page) => total + page.segments.filter(segment => segment.ready).length, 0);
    if (count <= highest) continue;
    highest = count;
    chosen = source;
  }
  return chosen;
}

class MobileAutoSync {
  constructor({ store, getVoices, getAuthor = () => '', canRun = () => true, publish = publishMobileBook, onStatus = () => {}, delay = 60000 }) {
    this.store = store;
    this.getVoices = getVoices;
    this.getAuthor = getAuthor;
    this.canRun = canRun;
    this.publish = publish;
    this.onStatus = onStatus;
    this.delay = delay;
    this.completed = new Map();
    this.knownAudio = new Map();
    this.failures = new Map();
    this.connection = null;
    this.timer = null;
    this.inFlight = null;
    this.pagePending = false;
    this.controller = null;
    this.disposed = false;
  }

  configure(connection) {
    this.controller?.abort();
    clearTimeout(this.timer);
    this.timer = null;
    this.connection = connection;
    this.pagePending = false;
    this.completed.clear();
    this.knownAudio.clear();
    this.failures.clear();
    this.schedule(0);
    this.onStatus(this.status());
  }

  status() {
    return {
      enabled: Boolean(this.connection),
      running: Boolean(this.inFlight),
      uploaded: this.completed.size,
      failed: this.failures.size,
      error: this.failures.values().next().value || ''
    };
  }

  schedule(delay = this.delay) {
    if (this.disposed || !this.connection || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delay);
    this.timer.unref?.();
  }

  pageCached() {
    if (this.disposed || !this.connection) return;
    clearTimeout(this.timer);
    this.timer = null;
    if (this.inFlight) this.pagePending = true;
    else this.schedule(0);
  }

  flush() {
    if (this.inFlight) {
      this.schedule();
      return this.inFlight;
    }
    if (!this.connection || this.disposed) return Promise.resolve();
    if (!this.canRun()) {
      this.schedule();
      return Promise.resolve();
    }

    clearTimeout(this.timer);
    this.timer = null;
    const controller = new AbortController();
    this.controller = controller;
    const connection = this.connection;
    this.inFlight = this.uploadBooks(connection, controller.signal).finally(() => {
      this.controller = this.inFlight = null;
      this.onStatus(this.status());
      if (this.pagePending || this.connection !== connection) {
        this.pagePending = false;
        this.pageCached();
      } else if (this.failures.size) this.schedule(this.delay * 2);
    });
    this.onStatus(this.status());
    return this.inFlight;
  }

  async uploadBooks(connection, signal) {
    const books = cachedBooks(this.store);
    for (const book of this.failures.keys()) if (!books.has(book)) this.failures.delete(book);
    for (const [book, page] of books) {
      if (signal.aborted) return;
      try {
        const source = cachedSource(this.store, page, this.getVoices(book), this.getAuthor(book));
        const sourceFingerprint = createHash('sha256').update(JSON.stringify(source.manifest)).digest('hex');
        if (this.completed.get(book) === sourceFingerprint) continue;
        let knownAudio=this.knownAudio.get(book);
        if(!knownAudio){knownAudio=new Set();this.knownAudio.set(book,knownAudio);}
        await this.publish({ ...connection, ...source, book: mobileBookID(book), sourceFingerprint, signal, knownAudio });
        if (signal.aborted) return;
        this.completed.set(book, sourceFingerprint);
        this.failures.delete(book);
      } catch (error) {
        if (signal.aborted) return;
        this.failures.set(book, error.message || '自动同步失败，稍后会重试。');
      }
      this.onStatus(this.status());
    }
  }

  dispose() {
    this.disposed = true;
    this.configure(null);
  }
}

module.exports = { MobileAutoSync };
