'use strict';
const $ = id => document.getElementById(id);
const pdfjs = window.pdfjsLib;
const viewer = $('viewer');
const pages = $('pagesContainer');
const state = { pdf: null, doc: null, key: null, page: 1, zoom: 1.25,
  bookmarks: [], position: { x: 0, y: 0 }, token: 0, renderTask: null, rendering: false };
let saveTimer, toastTimer, openGeneration = 0;

function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2400);
}
function error(message) {
  $('errorBox').textContent = message;
  $('errorBox').classList.remove('hidden');
}
function localBytes(name) {
  const data = window.PDF_LOCAL_RESOURCES?.[name];
  if (!data) throw new Error(`缺少字体资源：${name}`);
  return Uint8Array.from(atob(data), c => c.charCodeAt(0));
}
class LocalCMapReader {
  async fetch({ name }) { return { cMapData: localBytes(`${name}.bcmap`), compressionType: 1 }; }
}
class LocalStandardFonts {
  async fetch({ filename }) { return localBytes(filename); }
}
const dbReady = new Promise((resolve, reject) => {
  try {
    const request = indexedDB.open('jian-yue-pdf-reader', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  } catch (e) { reject(e); }
});
// Do not let unavailable storage prevent opening a file.
dbReady.catch(() => { $('saveStatus').textContent = '本地存储不可用'; });
async function readRecord(id) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const request = db.transaction('documents').objectStore('documents').get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function writeRecords(records) {
  const db = await dbReady;
  await new Promise((resolve, reject) => {
    const tx = db.transaction('documents', 'readwrite');
    records.forEach(record => tx.objectStore('documents').put(record));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
function quickKey(key) { return `jian-yue-position:${key}`; }
function quickState() {
  return { page: state.page, zoom: state.zoom, position: state.position,
    bookmarks: state.bookmarks, lastRead: Date.now() };
}
function saveQuick() {
  if (!state.key) return;
  try { localStorage.setItem(quickKey(state.key), JSON.stringify(quickState())); }
  catch { /* IndexedDB remains the primary durable store. */ }
}
async function persist(includeBytes = false) {
  if (!state.doc) return;
  saveQuick();
  const key = state.key;
  const status = { id: `state:${key}`, ...quickState() };
  try {
    const records = [status, { id: 'last-open', key }];
    if (includeBytes) records.push({ id: key, ...state.doc });
    await writeRecords(records);
    if (key === state.key) $('saveStatus').textContent = '状态已保存';
  } catch (e) {
    console.warn('保存阅读状态失败', e);
    $('saveStatus').textContent = '本地保存失败，请勿清理浏览器数据';
  }
}
function queueSave() {
  saveQuick();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persist(), 200);
}
function controls() {
  const opened = !!state.pdf;
  $('pageInput').value = opened ? state.page : '—';
  $('pageCount').textContent = `/ ${opened ? state.pdf.numPages : '—'}`;
  $('zoomLabel').textContent = `${Math.round(state.zoom * 100)}%`;
  $('prevBtn').disabled = !opened || state.page <= 1;
  $('nextBtn').disabled = !opened || state.page >= state.pdf.numPages;
  for (const id of ['zoomInBtn','zoomOutBtn','fitBtn','addBookmarkBtn']) $(id).disabled = !opened;
  const marked = state.bookmarks.some(b => b.page === state.page);
  $('bookmarkFloatingBtn').textContent = marked ? '★' : '☆';
  $('bookmarkFloatingBtn').title = marked ? '移除当前页书签' : '为当前页添加书签';
}
function renderBookmarks() {
  $('bookmarkList').replaceChildren();
  if (!state.bookmarks.length) {
    $('bookmarkList').innerHTML = '<div class="empty-state"><span>☆</span><p>还没有书签</p><small>点击 ＋ 或页面右上角的 ☆ 添加</small></div>';
    return;
  }
  [...state.bookmarks].sort((a,b) => a.page-b.page).forEach(book => {
    const row = document.createElement('div');
    row.className = 'bookmark-item';
    const jump = document.createElement('button');
    jump.className = 'bookmark-jump';
    jump.innerHTML = `<span class="bookmark-page">P.${book.page}</span><span class="bookmark-title"></span>`;
    jump.querySelector('.bookmark-title').textContent = book.title;
    jump.onclick = () => goTo(book.page);
    const remove = document.createElement('button');
    remove.className = 'bookmark-delete';
    remove.textContent = '×';
    remove.title = '删除书签';
    remove.onclick = () => {
      state.bookmarks = state.bookmarks.filter(b => b.page !== book.page);
      renderBookmarks(); controls(); queueSave(); toast('已删除书签');
    };
    row.append(jump, remove);
    $('bookmarkList').append(row);
  });
}
function updateInfo(repaired) {
  $('infoName').textContent = state.doc.name;
  $('infoName').title = state.doc.name;
  $('infoPages').textContent = state.pdf.numPages;
  $('infoSize').textContent = `${(state.doc.bytes.byteLength/1048576).toFixed(1)} MB`;
  $('infoLastRead').textContent = new Date().toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  $('fontStatus').textContent = repaired ? '已兼容旧版中文编码' : '标准模式';
}
async function showPage(position = { x: 0, y: 0 }) {
  if (!state.pdf) return;
  const token = ++state.token;
  state.renderTask?.cancel();
  state.rendering = true;
  controls();
  $('loading').classList.remove('hidden');
  try {
    const page = await state.pdf.getPage(state.page);
    if (token !== state.token) return;
    const viewport = page.getViewport({ scale: state.zoom });
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width * ratio);
    canvas.height = Math.ceil(viewport.height * ratio);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    const wrap = document.createElement('div');
    wrap.className = 'page-wrap';
    wrap.dataset.page = state.page;
    wrap.append(canvas);
    const tag = document.createElement('span');
    tag.className = 'page-number';
    tag.textContent = `${state.page} / ${state.pdf.numPages}`;
    wrap.append(tag);
    const task = page.render({canvasContext: canvas.getContext('2d'), viewport,
      transform: ratio !== 1 ? [ratio,0,0,ratio,0,0] : undefined});
    state.renderTask = task;
    await task.promise;
    if (token !== state.token) return;
    pages.replaceChildren(wrap);
    state.position = position;
    viewer.scrollLeft = position.x * Math.max(0, viewer.scrollWidth-viewer.clientWidth);
    viewer.scrollTop = position.y * Math.max(0, viewer.scrollHeight-viewer.clientHeight);
    queueSave();
  } catch (e) {
    if (e.name !== 'RenderingCancelledException') { console.error(e); error('此页显示失败，请重新打开文件。'); }
  } finally {
    if (token === state.token) {
      state.rendering = false;
      state.renderTask = null;
      $('loading').classList.add('hidden');
    }
  }
}
async function goTo(page) {
  if (!state.pdf) return;
  const target = Math.max(1, Math.min(state.pdf.numPages, Math.trunc(Number(page)) || 1));
  if (target === state.page) { controls(); return; }
  state.page = target;
  state.position = {x:0,y:0};
  queueSave();
  await showPage();
}
async function loadDocument(bytes, metadata, key, saved = {}, generation = openGeneration) {
  // Invalidate pending paints before replacing the document.
  ++state.token;
  state.renderTask?.cancel();
  $('errorBox').classList.add('hidden');
  $('loading').classList.remove('hidden');
  try {
    const repaired = await repairLegacyChineseFonts(bytes);
    if (generation !== openGeneration) return;
    const pdf = await pdfjs.getDocument({data: new Uint8Array(repaired.bytes),
      CMapReaderFactory: LocalCMapReader, StandardFontDataFactory: LocalStandardFonts,
      cMapPacked: true, useWorkerFetch: false, useSystemFonts: true,
      isEvalSupported: false}).promise;
    if (generation !== openGeneration) { await pdf.destroy(); return; }
    const previousPdf = state.pdf;
    state.pdf = pdf;
    previousPdf?.destroy();
    state.doc = { name: metadata.name, size: bytes.byteLength, bytes: new Uint8Array(bytes) };
    state.key = key;
    state.page = Math.min(pdf.numPages, Math.max(1, saved.page || 1));
    state.zoom = Math.max(.5, Math.min(2.5, saved.zoom || 1.25));
    state.bookmarks = (saved.bookmarks || []).filter(b => b.page >= 1 && b.page <= pdf.numPages);
    state.position = saved.position || {x:0,y:0};
    $('dropZone').classList.add('hidden');
    viewer.classList.remove('hidden');
    $('bookmarkFloatingBtn').classList.remove('hidden');
    updateInfo(repaired.repaired); renderBookmarks(); controls();
    await showPage(state.position);
    await persist(true);
    if (repaired.repaired) toast('已自动兼容旧版中文编码');
  } catch (e) {
    console.error(e);
    error('无法打开此 PDF。文件可能已损坏或需要密码。');
    $('loading').classList.add('hidden');
  }
}
async function documentKey(bytes) {
  if (window.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return 'doc:' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
  }
  // Two independent hashes keep file:// usable in browsers without SubtleCrypto.
  let a=2166136261, b=5381;
  for (const value of bytes) { a=Math.imul(a^value,16777619); b=Math.imul(b,33)^value; }
  return `doc:${bytes.length}:${a>>>0}:${b>>>0}`;
}
async function openFile(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { error('请选择 PDF 文件。'); return; }
  const generation = ++openGeneration;
  $('loading').classList.remove('hidden');
  try {
    await persist();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const key = await documentKey(bytes);
    let saved = {};
    try { saved = await readRecord(`state:${key}`) || {}; } catch { }
    try { saved = JSON.parse(localStorage.getItem(quickKey(key))) || saved; } catch { }
    if (generation === openGeneration) await loadDocument(bytes, file, key, saved, generation);
  } catch (e) { console.error(e); error('读取文件失败，请重试。'); $('loading').classList.add('hidden'); }
  finally { $('fileInput').value = ''; }
}
function toggleBookmark() {
  if (!state.pdf) return;
  const index = state.bookmarks.findIndex(b => b.page === state.page);
  if (index >= 0) {
    state.bookmarks.splice(index,1); renderBookmarks(); controls(); queueSave(); toast('已移除书签');
  } else {
    $('bookmarkName').value = `第 ${state.page} 页`;
    $('bookmarkDialog').showModal();
    $('bookmarkName').select();
  }
}
$('bookmarkForm').onsubmit = event => {
  event.preventDefault();
  state.bookmarks.push({page:state.page,title:$('bookmarkName').value.trim() || `第 ${state.page} 页`});
  $('bookmarkDialog').close(); renderBookmarks(); controls(); queueSave(); toast('已添加书签');
};
$('cancelBookmark').onclick = () => $('bookmarkDialog').close();
async function chooseFile() {
  if (!window.desktopReader) { $('fileInput').click(); return; }
  try {
    const selected = await window.desktopReader.chooseFile();
    if (selected) await openFile(new File([selected.bytes], selected.name, { type: 'application/pdf' }));
  } catch (e) { console.error(e); error('读取文件失败，请重新选择。'); }
}
$('openBtn').onclick = $('welcomeOpenBtn').onclick = chooseFile;
$('fileInput').onchange = () => openFile($('fileInput').files[0]);
$('prevBtn').onclick = () => goTo(state.page-1);
$('nextBtn').onclick = () => goTo(state.page+1);
$('pageInput').onkeydown = e => { if (e.key === 'Enter') goTo(e.target.value); };
$('pageInput').onblur = () => controls();
$('bookmarkFloatingBtn').onclick = $('addBookmarkBtn').onclick = toggleBookmark;
async function zoomTo(zoom) {
  if (!state.pdf) return;
  state.zoom = Math.max(.5, Math.min(2.5, zoom));
  await showPage(state.position);
}
$('zoomInBtn').onclick = () => zoomTo(state.zoom+.15);
$('zoomOutBtn').onclick = () => zoomTo(state.zoom-.15);
$('fitBtn').onclick = async () => {
  if (!state.pdf) return;
  const page = await state.pdf.getPage(state.page);
  zoomTo((viewer.clientWidth-80)/page.getViewport({scale:1}).width);
};
viewer.addEventListener('scroll', () => {
  if (state.rendering || !state.doc) return;
  state.position = {
    x: viewer.scrollLeft / (viewer.scrollWidth-viewer.clientWidth || 1),
    y: viewer.scrollTop / (viewer.scrollHeight-viewer.clientHeight || 1)
  };
  queueSave();
}, {passive:true});
$('themeBtn').onclick = () => {
  document.body.classList.toggle('dark');
  try { localStorage.setItem('jian-yue-theme',document.body.classList.contains('dark')?'dark':'light'); } catch { }
};
document.querySelectorAll('.tab').forEach(tab => tab.onclick = () => {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active',t === tab));
  $('bookmarksPanel').classList.toggle('hidden',tab.dataset.tab !== 'bookmarks');
  $('infoPanel').classList.toggle('hidden',tab.dataset.tab !== 'info');
});
document.addEventListener('dragover', e => { e.preventDefault(); });
document.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]); });
document.addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA/.test(e.target.tagName) || $('bookmarkDialog').open) return;
  if (['ArrowRight','PageDown'].includes(e.key)) { e.preventDefault(); goTo(state.page+1); }
  if (['ArrowLeft','PageUp'].includes(e.key)) { e.preventDefault(); goTo(state.page-1); }
});
window.addEventListener('pagehide', saveQuick);
if (window.desktopReader) {
  window.desktopReader.onFile(file => openFile(new File([file.bytes], file.name, { type: 'application/pdf' })));
  window.desktopReader.onCommand(command => {
    if (command === 'previous') goTo(state.page-1);
    if (command === 'next') goTo(state.page+1);
    if (command === 'bookmark') toggleBookmark();
  });
  window.desktopReader.onClose(async () => {
    clearTimeout(saveTimer);
    saveQuick();
    try { await persist(); } finally { window.desktopReader.saved(); }
  });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { saveQuick(); persist(); } });
try { document.body.classList.toggle('dark',localStorage.getItem('jian-yue-theme') === 'dark'); } catch { }
controls();
(async () => {
  const generation = openGeneration;
  if (!pdfjs) { error('PDF 引擎加载失败，请保留 vendor 文件夹后重新打开。'); return; }
  pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([window.PDF_WORKER_SOURCE], {type:'text/javascript'}));
  try {
    const last = await readRecord('last-open');
    if (last?.key) {
      const doc = await readRecord(last.key);
      let saved = await readRecord(`state:${last.key}`) || {};
      try { saved = JSON.parse(localStorage.getItem(quickKey(last.key))) || saved; } catch { }
      if (doc?.bytes && generation === openGeneration) await loadDocument(doc.bytes,doc,last.key,saved,generation);
    } else {
      const old = await readRecord('last');
      if (old?.bytes && generation === openGeneration) await loadDocument(old.bytes,old,await documentKey(old.bytes),old,generation);
    }
  } catch (e) { console.warn('无法恢复上次文档',e); }
  finally { window.desktopReader?.ready(); }
})();
