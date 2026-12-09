(() => {
 'use strict';

 const element = id => document.getElementById(id);
 const audio = element('audio');
 const controls = element('audio-controls');
 const toggle = element('audio-toggle');
 const seek = element('audio-seek');
 const reader = element('reader');
 const segments = element('segments');
 const contents = element('contents');
 const link = new URLSearchParams(location.hash.slice(1));
 const key = link.get('key') || '';
 const BOOK_ID = /^[A-Za-z0-9_-]{1,128}$/;
 const bookFromPath = pathname => /^\/book\/([A-Za-z0-9_-]{1,128})$/.exec(pathname)?.[1];
 const validKey = /^[A-Za-z0-9_-]{43}$|^[A-Za-z0-9_-]{1,128}\.[A-Za-z0-9_-]{1,128}$/.test(key);
 let book, suffix, credentials, headers;
 function chooseBook(id) {
  book = id;
  suffix = book ? '?' + new URLSearchParams({book}) : '';
  credentials = book ? 'same-origin' : 'omit';
  headers = book ? {} : {Authorization: 'Bearer ' + key};
 }
 chooseBook(bookFromPath(location.pathname));
 let publication = null;
 let stream = null;
 let position = {page: 0, segment: 0};
 let pendingSeek = null;
 let mediaReady = false;
 let editingSeek = false;
 let sourceVersion = 0;
 let catalog = [];
 let checkpointKey = '';
 let stale = false;
 let writing = false;
 let queued = null;
 let lastSynced = '';
 let remoteVersion = '';
 let lastTick = 0;
 let pendingRevision = null;
 let refreshing = false;
 let syncTask = null;

 function readSession(method='GET') {
  return fetch('/api/session' + suffix, {method, headers, cache: 'no-store', credentials, redirect: 'error'});
 }

 function expired(status) {
  return [401, 403, 404, 410].includes(status);
 }

 function resetReader(message, retry = false) {
  publication = null;
  pendingRevision = null;
  element('mobile-cache-state').textContent = '';
  stream = null;
  pendingSeek = null;
  mediaReady = editingSeek = false;
  queued = null;
  ++sourceVersion;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  segments.replaceChildren();
  element('chapter-list').replaceChildren();
  element('chapter-title').textContent = '';
  element('book-title').textContent = '随身听读';
  document.title = '随身听读';
  contents.removeAttribute('open');
  controls.hidden = contents.hidden = reader.hidden = element('player').hidden = true;
  element('session-message').textContent = message;
  element('reload-session').hidden = !retry;
  element('session-state').hidden = false;
 }

 function positionFrom(value) {
  if (!value || !Number.isSafeInteger(value.page) || !Number.isSafeInteger(value.segment)) return null;
  const segment = publication.pages[value.page]?.segments[value.segment];
  if (!segment) return null;
  const duration = Number.isFinite(segment.duration) ? segment.duration : Infinity;
  const time = Number.isFinite(value.time) ? Math.min(duration, Math.max(0, value.time)) : 0;
  return {page: value.page, segment: value.segment, time};
 }

 function localPosition() {
  if (!checkpointKey) return null;
  try {
   const saved = JSON.parse(window.localStorage.getItem(checkpointKey));
   const checkpoint = positionFrom(saved);
   return checkpoint && {checkpoint, pendingAgainst: saved.pendingAgainst};
  } catch {
   return null;
  }
 }

 const cueKey = ({page, segment}) => page + '/' + segment;

 function streamFrom(value) {
  const data = value.stream;
  if (!Number.isFinite(data?.duration) || data.duration <= 0 || !Array.isArray(data.cues) || !data.cues.length) return null;
  const byPosition = new Map();
  let previous;
  for (const cue of data.cues) {
   if (!Number.isSafeInteger(cue?.page) || !Number.isSafeInteger(cue?.segment)
    || !value.pages[cue.page]?.segments[cue.segment]?.ready
    || !Number.isFinite(cue.start) || cue.start < 0 || cue.start >= data.duration
    || !Number.isFinite(cue.duration) || cue.duration <= 0) return null;
   if (previous) {
    const nextWithinPage = previous.segment + 1 < value.pages[previous.page].segments.length;
    const expectedPage = previous.page + (nextWithinPage ? 0 : 1);
    const expectedSegment = nextWithinPage ? previous.segment + 1 : 0;
    if (cue.page !== expectedPage || cue.segment !== expectedSegment || cue.start <= previous.start) return null;
   } else if (cue.start !== 0) return null;
   byPosition.set(cueKey(cue), cue);
   previous = cue;
  }
  return {duration: data.duration, cues: data.cues, byPosition};
 }

 function cueFor(at = position) {
  return stream?.byPosition.get(cueKey(at));
 }

 function cueAt(time) {
  const {cues} = stream;
  let low = 0, high = cues.length;
  while (low + 1 < high) {
   const mid = Math.floor((low + high) / 2);
   if (cues[mid].start <= time) low = mid;
   else high = mid;
  }
  return cues[low];
 }

 function currentPosition() {
  const cue = cueFor();
  const time = cue ? Math.min(cue.duration, (pendingSeek ?? audio.currentTime) - cue.start) : position.time;
  return positionFrom({...position, time});
 }

 const signature = value => [value.page, value.segment, value.time].join('/');
 const checkpointVersion = value => value ? signature(value) + '/' + (value.updatedAt ?? '') : '';

 const bookPositionKey = () => publication?.id ? 'weread-mobile-book:' + publication.id : '';

 function storePosition(checkpoint, pending) {
  if (!checkpointKey) return;
  const value = pending ? {...checkpoint, pendingAgainst: remoteVersion} : checkpoint;
  const page = publication.pages[checkpoint.page];
  try {
   window.localStorage.setItem(checkpointKey, JSON.stringify(value));
   window.localStorage.setItem(bookPositionKey(), JSON.stringify({
    pageId: page.id, segmentId: page.segments[checkpoint.segment].id, time: checkpoint.time
   }));
  } catch {}
 }

 function mappedPosition(saved) {
  if (typeof saved?.pageId !== 'string' || typeof saved.segmentId !== 'string') return null;
  const page = publication.pages.findIndex(item => item.id === saved.pageId);
  const segment = page >= 0 ? publication.pages[page].segments.findIndex(item => item.id === saved.segmentId) : -1;
  return segment >= 0 ? positionFrom({page, segment, time: saved.time}) : null;
 }

 function bookPosition() {
  try {
   return mappedPosition(JSON.parse(window.localStorage.getItem(bookPositionKey())));
  } catch {
   return null;
  }
 }

 function syncFeedback(message = '', reload = false) {
  element('sync-status').textContent = message;
  element('reload-publication').hidden = !reload;
  element('sync-feedback').hidden = !message;
 }

 function publicationChanged() {
  stale = true;
  queued = null;
  audio.pause();
  updateAudioControls();
  syncFeedback('这本书已更新，请加载新版以继续听读。', true);
 }

 function syncPosition() {
  if (!writing && queued) syncTask = sendPosition();
  return syncTask || Promise.resolve();
 }

 async function sendPosition() {
  writing = true;
  const origin = publication;
  try {
   while (publication === origin && queued && !stale) {
    const checkpoint = queued;
    queued = null;
    const signatureAtSend = signature(checkpoint);
    if (signatureAtSend === lastSynced) {
     storePosition(checkpoint, false);
     continue;
    }
    try {
     const response = await fetch('/api/progress' + suffix, {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/json'},
      credentials, redirect: 'error', keepalive: true,
      body: JSON.stringify({...checkpoint, revision: origin.revision})
     });
     if (publication !== origin) return;
     if (response.status === 409) {
      publicationChanged();
      return;
     }
     if (expired(response.status)) {
      resetReader('这个听读链接已结束或失效。');
      return;
     }
     if (!response.ok) throw new Error('progress');
     const {progress} = await response.json();
     if (publication !== origin) return;
     remoteVersion = checkpointVersion(progress);
     lastSynced = signatureAtSend;
     storePosition(queued || checkpoint, Boolean(queued));
     syncFeedback();
    } catch {
     if (publication === origin) {
      queued ??= checkpoint;
      syncFeedback('暂时无法同步进度，联网后会重试。');
     }
     break;
    }
   }
  } finally {
   writing = false;
   if (queued && publication !== origin) void syncPosition();
  }
 }

 function savePosition(sync) {
  if (!publication) return;
  const checkpoint = currentPosition();
  const syncEnabled = sync && publication.sync === true && typeof publication.revision === 'string' && !stale;
  const pending = syncEnabled && (writing || signature(checkpoint) !== lastSynced);
  storePosition(checkpoint, pending);
  if (syncEnabled) {
   queued = checkpoint;
   void syncPosition();
  }
 }

 function playbackFeedback(message = '', retry = false) {
  element('playback-status').textContent = message;
  element('retry-audio').hidden = !retry;
  element('player-feedback').hidden = !message;
 }

 function formatTime(seconds) {
  const whole = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  const hours = Math.floor(whole / 3600);
  const minutes = hours ? String(Math.floor(whole / 60) % 60).padStart(2, '0') : Math.floor(whole / 60);
  return (hours ? hours + ':' : '') + minutes + ':' + String(whole % 60).padStart(2, '0');
 }

 function streamDuration() {
  return mediaReady && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : stream?.duration || 0;
 }

 function updateAudioControls() {
  toggle.textContent = audio.paused || audio.ended ? '播放' : '暂停';
  toggle.disabled = !cueFor() || stale;
  const duration = streamDuration();
  seek.disabled = !mediaReady || duration <= 0 || stale;
  seek.max = String(duration);
  if (!editingSeek) seek.value = String(Math.min(duration, pendingSeek ?? audio.currentTime));
  element('audio-elapsed').textContent = formatTime(Number(seek.value));
  element('audio-duration').textContent = formatTime(duration);
 }

 function playAudio() {
  const revision = sourceVersion;
  return audio.play().then(() => {
   if (revision === sourceVersion && cueFor() && !stale) playbackFeedback();
  }).catch(() => {
   if (revision === sourceVersion && cueFor() && !stale && !audio.error) playbackFeedback('点按播放继续听。');
  });
 }

 function adjacent(offset) {
  const {page, segment} = position;
  const current = publication.pages[page].segments;
  if (current[segment + offset]) return {page, segment: segment + offset};
  const next = publication.pages[page + offset]?.segments;
  return next ? {page: page + offset, segment: offset > 0 ? 0 : next.length - 1} : null;
 }

 const pageCached = page => page?.segments.every(segment=>segment.ready===true);
 function applyCacheState() {
  if(!publication)return;
  const count=pendingRevision?.cached ?? publication.pages.filter(pageCached).length;
  const page=publication.pages[position.page];
  const status=pageCached(page)?'本页已缓存':'本页音频未缓存完整';
  element('mobile-cache-state').textContent=[status,'已缓存 '+count+' 页',pendingRevision?'有新书页，暂停后加载':''].filter(Boolean).join(' · ');
 }
 function applyPage() {
  const {page} = position;
  const data = publication.pages[page];
  element('chapter-title').textContent = data.chapter || '正文';
  element('page-position').textContent = '第 ' + (page + 1) + ' / ' + publication.pages.length + ' 页';
  element('previous-page').disabled = page === 0;
  element('next-page').disabled = page + 1 >= publication.pages.length;
  applyCacheState();
  const fragment = document.createDocumentFragment();
  for (const [index, segment] of data.segments.entries()) {
   const item = document.createElement('button');
   item.type = 'button';
   item.className = 'segment';
   item.textContent = segment.text;
   item.onclick = () => selectPosition({page, segment: index}, {play: true, scroll: false});
   fragment.append(item);
  }
  segments.replaceChildren(fragment);
  for (const chapter of catalog) {
   if (page >= chapter.start && page <= chapter.end) chapter.button.setAttribute('aria-current', 'true');
   else chapter.button.removeAttribute('aria-current');
  }
 }

 function applyContents() {
  catalog = [];
  for (const [index, page] of publication.pages.entries()) {
   const title = page.chapter || '正文';
   const last = catalog.at(-1);
   if (last?.title === title) last.end = index;
   else catalog.push({title, start: index, end: index});
  }
  const fragment = document.createDocumentFragment();
  for (const chapter of catalog) {
   const button = document.createElement('button');
   const label = document.createElement('span');
   const range = document.createElement('small');
   label.textContent = chapter.title;
   const cached=publication.pages.slice(chapter.start,chapter.end+1).filter(pageCached).length;
   range.textContent = cached ? '已缓存 '+cached+' 页' : '第 '+(chapter.start+1)+' 页';
   button.type = 'button';
   button.className = 'chapter-entry';
   button.append(label, range);
   button.onclick = () => {
    contents.removeAttribute('open');
    selectPosition({page: chapter.start, segment: 0}, {scroll: false});
    reader.scrollTop = 0;
    element('chapter-title').focus({preventScroll: true});
   };
   chapter.button = button;
   fragment.append(button);
  }
  element('chapter-list').replaceChildren(fragment);
 }

 function revealPosition(next, {scroll = true, render = false} = {}) {
  const pageChanged = next.page !== position.page || render;
  position = next;
  if (pageChanged) {
   applyPage();
   reader.scrollTop = 0;
  }
  segments.querySelector('[aria-current="true"]')?.removeAttribute('aria-current');
  const selected = segments.children[position.segment];
  selected.setAttribute('aria-current', 'true');
  if (scroll) selected.scrollIntoView?.({block: 'nearest'});
  element('previous-segment').disabled = !adjacent(-1);
  element('next-segment').disabled = !adjacent(1);
  element('audio-position').textContent = '第 ' + (position.segment + 1) + ' / '
   + publication.pages[position.page].segments.length + ' 段';
 }

 function seekStream(time) {
  editingSeek = false;
  const target = Math.min(streamDuration(), Math.max(0, time));
  if (mediaReady) {
   audio.currentTime = target;
   pendingSeek = null;
  } else pendingSeek = target;
 }

 function selectPosition(target, {play = false, scroll = true, sync = true, render = false, streamTime} = {}) {
  const next = positionFrom(target);
  if (!next) return;
  const cue = cueFor(next);
  if (!play || !cue || stale) audio.pause();
  revealPosition(next, {scroll, render});
  if (cue && !stale) {
   seekStream(streamTime ?? cue.start + Math.min(cue.duration, next.time));
   playbackFeedback();
  } else {
   const segment = publication.pages[next.page].segments[next.segment];
   const message = segment.ready
    ? (stream ? '这一段不在当前连续音频内。' : '此分享暂无连续音频，请从桌面端重新同步。')
    : '这段还没有音频，可以继续阅读。';
   if (!stale) playbackFeedback(message);
  }
  updateAudioControls();
  savePosition(sync);
  if (play && cue && !stale && audio.paused) void playAudio();
 }

 function followAudio() {
  if (!mediaReady || pendingSeek !== null || stale || !cueFor()) return;
  const cue = cueAt(audio.currentTime);
  if (position.page !== cue.page || position.segment !== cue.segment) revealPosition({page: cue.page, segment: cue.segment});
 }

 function loadStream() {
  controls.hidden = !stream;
  if (!stream) return;
  const query = new URLSearchParams(book ? {book} : {key});
  if (typeof publication.revision === 'string') query.set('revision', publication.revision);
  audio.setAttribute('src', '/api/stream?' + query);
 }

 function goToPage(offset) {
  selectPosition({page: position.page + offset, segment: 0}, {scroll: false});
 }

 function goToSegment(offset) {
  selectPosition(adjacent(offset), {play: !audio.paused});
 }

 function validPublication(value) {
  return typeof value?.title === 'string' && value.title.trim()
   && Array.isArray(value.pages) && value.pages.length > 0
   && value.pages.every(page => typeof page?.chapter === 'string'
    && Array.isArray(page.segments) && page.segments.length > 0
    && page.segments.every(segment => typeof segment?.text === 'string' && typeof segment.ready === 'boolean'));
 }

 function installPublication(value,preserved=null,play=false){
  pendingRevision = null;
  publication = value;
  stream = streamFrom(value);
  stale = false;
  lastTick = 0;
  const publishedId = typeof value.id === 'string' ? value.id : '';
  checkpointKey = publishedId ? 'weread-mobile:' + publishedId + ':' + (value.revision || '') : '';
  const remote = positionFrom(value.progress);
  remoteVersion = checkpointVersion(remote && value.progress);
  const local = localPosition();
  const publishedStart = remote || positionFrom(value.start) || {page: 0, segment: 0, time: 0};
  const replayPending = !preserved && value.sync === true && local?.pendingAgainst === remoteVersion;
  const mapped = mappedPosition(preserved);
  const start = mapped || (replayPending ? local.checkpoint : remote || local?.checkpoint || bookPosition() || publishedStart);
  lastSynced = signature(replayPending ? publishedStart : start);
  document.title = value.title;
  element('book-title').textContent = value.title;
  element('book-title').title = value.author ? value.title + ' · ' + value.author : value.title;
  applyContents();
  syncFeedback();
  element('session-state').hidden = true;
  contents.hidden = reader.hidden = element('player').hidden = false;
  loadStream();
  selectPosition(start, {sync: replayPending, render: true, play});
 }

 async function loadSession(play = false) {
  if (!book && !validKey) {
   resetReader('请从桌面端打开有效的听读分享链接。');
   return;
  }
  resetReader('正在读取书籍…');
  const attempt = sourceVersion;
  try {
   const response = await readSession();
   if (attempt !== sourceVersion) return;
   if (expired(response.status)) {
    resetReader(book ? '请重新登录书架或换一本书。' : '这个听读链接已结束或失效。');
    if (book) void openLibrary();
    return;
   }
   if (!response.ok) throw new Error('session');
   const value = await response.json();
   if (attempt !== sourceVersion) return;
   if (!validPublication(value)) {
    resetReader('这本书暂无可读的内容。');
    return;
   }
   installPublication(value, null, play);
  } catch {
   if (attempt === sourceVersion) resetReader('暂时无法连接听读服务。', true);
  }
 }

 async function refreshCachedPages(){
  if(!publication?.revision||refreshing||stale||document.hidden)return;
  const origin=publication;
  refreshing=true;
  try{
   const head=await readSession('HEAD');
   if(!head.ok||publication!==origin)return;
   const revision=head.headers?.get('x-weread-revision');
   if(!revision||revision===origin.revision)return;
   const count=Number(head.headers.get('x-weread-cached-pages'));
   pendingRevision={cached:Number.isSafeInteger(count)&&count>=0?count:null};
   applyCacheState();
   if(!audio.paused)return;
   const response=await readSession();
   if(!response.ok||publication!==origin)return;
   const value=await response.json();
   if(!validPublication(value)||publication!==origin||value.revision===origin.revision||!audio.paused)return;
   const page=origin.pages[position.page];
   installPublication(value,{pageId:page.id,segmentId:page.segments[position.segment].id,time:currentPosition()?.time});
  }catch{}finally{refreshing=false;}
 }

 element('previous-page').onclick = () => goToPage(-1);
 element('next-page').onclick = () => goToPage(1);
 element('previous-segment').onclick = () => goToSegment(-1);
 element('next-segment').onclick = () => goToSegment(1);
 element('retry-audio').onclick = () => {
  if (!publication || !cueFor() || stale) return;
  pendingSeek = pendingSeek ?? audio.currentTime;
  mediaReady = false;
  audio.load();
  void playAudio();
 };
 element('reload-session').onclick = element('reload-publication').onclick = () => void loadSession();
 toggle.onclick = () => {
  if (!publication || !cueFor() || stale) return;
  if (audio.paused) return playAudio();
  audio.pause();
 };
 seek.addEventListener('input', () => {
  editingSeek = true;
  updateAudioControls();
 });
 seek.addEventListener('change', () => {
  editingSeek = false;
  if (seek.disabled || !stream || stale) return;
  const time = Number(seek.value);
  const {page, segment} = cueAt(time);
  selectPosition({page, segment}, {play: !audio.paused, streamTime: time});
 });
 seek.addEventListener('blur', () => {
  editingSeek = false;
  updateAudioControls();
 });
 audio.addEventListener('loadedmetadata', () => {
  if (!stream) return;
  mediaReady = true;
  if (pendingSeek !== null) seekStream(pendingSeek);
  updateAudioControls();
 });
 audio.addEventListener('play', updateAudioControls);
 audio.addEventListener('timeupdate', () => {
  followAudio();
  updateAudioControls();
  if (!publication || audio.paused || Date.now() - lastTick < 5000) return;
  lastTick = Date.now();
  savePosition(true);
 });
 audio.addEventListener('pause', () => {
  followAudio();
  updateAudioControls();
  savePosition(true);
  if(pendingRevision)void refreshCachedPages();
 });
 audio.addEventListener('ended', () => {
  if (!publication || !stream || stale || !cueFor()) return;
  followAudio();
  updateAudioControls();
  const next = adjacent(1);
  if (next && !cueFor(next)) selectPosition(next);
  else {
   savePosition(true);
   playbackFeedback('已听到同步音频的末尾。');
  }
 });
 audio.addEventListener('error', async () => {
  if (!publication || !audio.getAttribute('src')) return;
  const revision = sourceVersion;
  playbackFeedback('暂时无法播放连续音频。', true);
  try {
   const response = await readSession();
   if (revision !== sourceVersion) return;
   if (expired(response.status)) {
    resetReader('这个听读链接已结束或失效。');
   } else if (response.ok && typeof publication.revision === 'string') {
    const latest = await response.json();
    if (revision === sourceVersion && typeof latest?.revision === 'string' && latest.revision !== publication.revision) publicationChanged();
   }
  } catch {}
 });
 document.addEventListener('click', event => {
  if (!contents.contains(event.target)) contents.removeAttribute('open');
 });
 window.addEventListener('online', () => savePosition(true));
 window.addEventListener('pagehide', () => savePosition(true));

 const library = element('library');
 const form = element('library-login');
 const list = element('library-books');
 const logout = element('library-logout');
 const closeLibraryButton = element('library-close');
 const switchButton = element('switch-book');
 const label = element('library-status');
 const password = element('library-passphrase');
 let switching = 0;

 function bookEntry(entry) {
  const item = document.createElement('li');
  const anchor = document.createElement('a');
  const title = document.createElement('strong');
  anchor.href = '/book/' + entry.id;
  anchor.onclick = event => {
   event.preventDefault();
   void switchBook(entry.id);
  };
  title.textContent = entry.title;
  anchor.append(title);
  if (entry.id === book && publication) {
   anchor.setAttribute('aria-current', 'true');
   const now = document.createElement('span');
   now.className = 'book-now';
   now.textContent = '正在听';
   anchor.append(now);
  }
  if (typeof entry.author === 'string' && entry.author) {
   const author = document.createElement('span');
   author.className = 'book-author';
   author.textContent = entry.author;
   anchor.append(author);
  }
  const synced = document.createElement('small');
  const pages = Number.isSafeInteger(entry.cachedPages)
   ? '已缓存 ' + entry.cachedPages + (Number.isSafeInteger(entry.totalPages) ? ' / ' + entry.totalPages : '') + ' 页' : '';
  synced.textContent = [typeof entry.syncedChapter === 'string'
   ? '已同步至 ' + (entry.syncedChapter || '正文') : '尚无已同步音频', pages].filter(Boolean).join(' · ');
  const listening = document.createElement('small');
  listening.textContent = entry.listeningAt ? '上次听到 ' + (entry.chapter || '正文') : '尚未收听';
  anchor.append(synced, listening);
  item.append(anchor);
  return item;
 }

 async function loadBooks() {
  label.textContent = '正在读取书架…';
  const response = await fetch('/api/library', {cache: 'no-store', redirect: 'error'});
  if (response.status === 401) {
   form.hidden = false;
   logout.hidden = true;
   list.replaceChildren();
   label.textContent = '';
   return;
  }
  if (!response.ok) throw new Error('书架暂不可用，请稍后刷新。');
  const {books} = await response.json();
  form.hidden = true;
  logout.hidden = false;
  const items = document.createDocumentFragment();
  for (const entry of Array.isArray(books) ? books : []) {
   if (typeof entry?.id === 'string' && BOOK_ID.test(entry.id) && typeof entry.title === 'string') items.append(bookEntry(entry));
  }
  list.replaceChildren(items);
  label.textContent = list.children.length ? '' : '桌面的已缓存书籍同步后会出现在这里。';
 }

 async function openLibrary() {
  library.hidden = false;
  element('session-state').hidden = switchButton.hidden = true;
  contents.removeAttribute('open');
  contents.hidden = reader.hidden = element('player').hidden = true;
  closeLibraryButton.hidden = !publication;
  element('library-heading').textContent = publication ? '换书' : '历史书架';
  document.title = (publication ? '换书' : '历史书架') + ' · 随身听读';
  try {
   await loadBooks();
  } catch {
   label.textContent = '书架暂不可用，请稍后刷新。';
  }
 }

 function closeLibrary() {
  library.hidden = true;
  switchButton.hidden = !book;
  if (!publication) {
   element('session-state').hidden = false;
   return;
  }
  document.title = publication.title;
  contents.hidden = reader.hidden = element('player').hidden = false;
 }

 async function switchBook(id, push = true) {
  if (!BOOK_ID.test(id)) return;
  if (id === book && publication) {
   closeLibrary();
   return;
  }
  const attempt = ++switching;
  const resume = Boolean(publication) && !audio.paused && !stale;
  if (publication) {
   audio.pause();
   savePosition(true);
   await Promise.race([syncPosition(), new Promise(resolve => window.setTimeout?.(resolve, 3000))]);
   if (attempt !== switching) return;
  }
  chooseBook(id);
  if (push) window.history?.pushState?.(null, '', '/book/' + id);
  library.hidden = true;
  switchButton.hidden = false;
  await loadSession(resume);
 }

 form.onsubmit = async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  try {
   const body = JSON.stringify({passphrase: password.value});
   password.value = '';
   const response = await fetch('/api/library/login', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body, redirect: 'error'
   });
   if (response.status === 401) throw new Error('口令不正确，请重试。');
   if (response.status === 429) throw new Error('尝试次数过多，请稍后再试。');
   if (!response.ok) throw new Error('登录未完成，请稍后再试。');
   await loadBooks();
  } catch (error) {
   label.textContent = error.message;
  } finally {
   button.disabled = false;
  }
 };

 logout.onclick = async () => {
  try {
   const response = await fetch('/api/library/logout', {method: 'POST', redirect: 'error'});
   if (!response.ok) throw new Error();
   list.replaceChildren();
   logout.hidden = true;
   form.hidden = false;
   label.textContent = '';
  } catch {
   label.textContent = '暂时无法退出，请稍后再试。';
  }
 };

 switchButton.onclick = () => void openLibrary();
 closeLibraryButton.onclick = closeLibrary;
 window.addEventListener('popstate', () => {
  const id = bookFromPath(location.pathname);
  if (id) void switchBook(id, false);
  else void openLibrary();
 });
 window.setInterval?.(refreshCachedPages, 10000);
 document.addEventListener('visibilitychange', refreshCachedPages);

 if (book || link.has('key')) {
  switchButton.hidden = !book;
  void loadSession();
 } else {
  void openLibrary();
 }
})();
