import { initGestures } from './gestures.js';

const $ = (selector) => document.querySelector(selector);
const el = {
  app: $('#app'),
  login: $('#login'),
  scroller: $('#scroller'),
  messages: $('#messages'),
  title: $('#chat-title'),
  list: $('#chat-list'),
  input: $('#input'),
  send: $('#send'),
  form: $('#composer-form'),
  fileInput: $('#file-input'),
  pending: $('#pending'),
  error: $('#composer-error'),
  settings: $('#settings'),
  confirm: $('#confirm'),
  files: $('#files'),
  preview: $('#preview'),
  menu: $('#chat-menu'),
  rename: $('#rename'),
};

const state = {
  chatId: null,
  chats: [],
  pending: [], // file baru dari perangkat
  mentions: [], // file lama yang disebut
  running: false,
  sending: false,
  view: 0, // berubah setiap pindah chat, supaya stream lama diabaikan
  library: [], // semua file dari semua chat
  scope: 'chat',
  reader: null,
  maxUploadMb: 20,
};

const touch = window.matchMedia('(pointer: coarse)').matches;

/* ---------- Bantuan ---------- */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, { ...options, headers: { 'X-App': '1', ...options.headers } });
  } catch {
    throw new Error('Tidak bisa terhubung ke server. Cek koneksi internet.');
  }
  if (response.status === 401 && path !== '/login') {
    showLogin();
    throw new Error('Silakan masuk dulu.');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || 'Terjadi kesalahan. Coba lagi.');
  }
  return response;
}
const getJson = async (path, options) => (await api(path, options)).json();

/* ---------- Markdown ---------- */
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

function renderMarkdown(target, text) {
  target.innerHTML = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: true }), {
    FORBID_TAGS: ['style', 'img', 'form', 'input', 'button'],
    FORBID_ATTR: ['style'],
  });
  for (const table of target.querySelectorAll('table')) {
    const wrap = h('div', { class: 'table-wrap' });
    table.replaceWith(wrap);
    wrap.append(table);
  }
  for (const pre of target.querySelectorAll('pre')) {
    const button = h('button', { type: 'button' }, 'Salin');
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pre.textContent.replace(/\n$/, ''));
        button.textContent = 'Tersalin';
      } catch {
        // Tanpa HTTPS clipboard tidak tersedia; sorot teksnya supaya bisa disalin manual.
        getSelection().selectAllChildren(pre);
        button.textContent = 'Disorot';
      }
      setTimeout(() => (button.textContent = 'Salin'), 1600);
    });
    const wrap = h('div', { class: 'code-block' });
    pre.replaceWith(wrap);
    wrap.append(pre, button);
  }
}

/* ---------- File ---------- */
const extensionOf = (name) => name.split('.').pop().toLowerCase();
function badge(name) {
  const ext = extensionOf(name);
  const type = ['xlsx', 'xlsm', 'xls', 'csv', 'tsv'].includes(ext)
    ? 'excel'
    : ext === 'docx' ? 'word' : ext === 'pdf' ? 'pdf' : ['png', 'jpg', 'jpeg', 'webp'].includes(ext) ? 'image' : '';
  return h('span', { class: `badge ${type}`, 'aria-hidden': 'true' }, ext.slice(0, 4).toUpperCase());
}
const sizeText = (bytes) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;

const fileUrl = (chatId, file) => `/api/chats/${chatId}/files/${file.id || file.fileId}`;
const fileMeta = (name, detail) => h('span', { class: 'file-meta' }, h('strong', {}, name), h('small', {}, detail));

/** Tombol unduh, atau tombol bagikan di HP. */
function fileAction(chatId, file) {
  const url = fileUrl(chatId, file);
  const canShare = touch && typeof navigator.share === 'function' && typeof navigator.canShare === 'function';

  if (!canShare || file.size > 10 * 1024 * 1024) {
    return h('a', { class: 'file-act', href: url, download: file.name, 'aria-label': `Unduh ${file.name}` }, icon('download'));
  }

  // Di HP: lembar "Bagikan" (simpan ke Files, kirim ke WhatsApp, dst).
  // File diambil lebih dulu karena iOS hanya mengizinkan share tepat saat diketuk.
  let ready = null;
  const loading = fetch(url)
    .then((response) => (response.ok ? response.blob() : null))
    .then((blob) => blob && (ready = new File([blob], file.name, { type: blob.type })))
    .catch(() => null);
  const open = async () => {
    await loading;
    if (ready && navigator.canShare({ files: [ready] })) {
      try {
        await navigator.share({ files: [ready] });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    h('a', { href: url, download: file.name }).click();
  };
  return h('button', { type: 'button', class: 'file-act', onclick: open, 'aria-label': `Bagikan ${file.name}` }, icon('share'));
}

const openButton = (chatId, file, detail) =>
  h(
    'button',
    { type: 'button', class: 'file-open', onclick: () => openPreview(chatId, file), 'aria-label': `Lihat ${file.name}` },
    badge(file.name),
    fileMeta(file.name, detail),
  );

function fileCard(chatId, file) {
  const detail = file.mention ? `Disebut ulang · ${sizeText(file.size)}` : sizeText(file.size);
  return h('div', { class: 'file-card' }, openButton(chatId, file, detail), fileAction(chatId, file));
}

/* ---------- Sebut file ---------- */
function mention(chatId, file) {
  const fileId = file.id || file.fileId;
  el.error.textContent = '';
  if (!state.mentions.some((item) => item.chatId === chatId && item.fileId === fileId)) {
    if (state.pending.length + state.mentions.length >= 5) el.error.textContent = 'Maksimal 5 file per pesan.';
    else state.mentions.push({ chatId, fileId, name: file.name, size: file.size });
  }
  el.preview.close();
  el.files.close();
  renderPending();
  el.input.focus();
}

/* ---------- Daftar file ---------- */
function renderLibrary() {
  for (const button of document.querySelectorAll('[data-scope]')) {
    button.setAttribute('aria-checked', String(button.dataset.scope === state.scope));
  }
  const all = state.scope === 'all';
  const files = all ? state.library : state.library.filter((file) => file.chatId === state.chatId);
  if (!files.length) {
    $('#file-list').replaceChildren(h('li', { class: 'empty-list' }, all ? 'Belum ada file.' : 'Belum ada file di chat ini.'));
    return;
  }
  const date = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' });
  $('#file-list').replaceChildren(
    ...files.map((file) => {
      const who = file.from === 'user' ? 'Kamu' : 'Fumi';
      const detail = `${who} · ${date.format(file.at)} · ${all ? file.chatTitle : sizeText(file.size)}`;
      return h(
        'li',
        {},
        openButton(file.chatId, file, detail),
        h('button', { type: 'button', class: 'mention', onclick: () => mention(file.chatId, file), 'aria-label': `Sebut ${file.name}` }, 'Sebut'),
      );
    }),
  );
}

async function openFiles() {
  closeSidebar();
  $('#file-list').replaceChildren(h('li', { class: 'empty-list' }, 'Memuat…'));
  el.files.showModal();
  try {
    state.library = await getJson('/files');
  } catch (error) {
    $('#file-list').replaceChildren(h('li', { class: 'empty-list' }, error.message));
    return;
  }
  state.scope = state.library.some((file) => file.chatId === state.chatId) ? 'chat' : 'all';
  renderLibrary();
}

/* ---------- Pratinjau ---------- */
let previewToken = 0;
const note = (text) => h('p', { class: 'preview-note' }, text);

const columnName = (index) => (index < 26 ? '' : columnName(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

function sheetTable(sheet) {
  if (!sheet.rows.length) return note('Sheet ini kosong.');
  const width = Math.max(...sheet.rows.map((row) => row.length), 1);
  const columns = Array.from({ length: width }, (_, i) => i);
  const cell = (value = '') => {
    if (value?.n !== undefined) return h('td', { class: 'number' }, value.n);
    if (value?.f !== undefined) return h('td', { class: 'formula' }, value.f);
    return h('td', {}, value ?? '');
  };
  return h(
    'table',
    { class: 'grid' },
    h('thead', {}, h('tr', {}, h('th', {}), ...columns.map((i) => h('th', {}, columnName(i))))),
    h('tbody', {}, ...sheet.rows.map((row, y) => h('tr', {}, h('th', {}, String(y + 1)), ...columns.map((x) => cell(row[x]))))),
  );
}

function showSheets(sheets) {
  const body = $('#preview-body');
  const tabs = $('#preview-tabs');
  const show = (index) => {
    const sheet = sheets[index];
    body.replaceChildren(sheetTable(sheet));
    if (sheet.truncated) body.append(note('Hanya 200 baris dan 30 kolom pertama yang ditampilkan.'));
    body.scrollTo(0, 0);
    [...tabs.children].forEach((tab, i) => tab.setAttribute('aria-selected', String(i === index)));
  };
  tabs.replaceChildren(
    ...(sheets.length > 1 ? sheets.map((sheet, i) => h('button', { type: 'button', role: 'tab', onclick: () => show(i) }, sheet.name)) : []),
  );
  show(0);
}

function showDocument(html) {
  const doc = h('div', { class: 'prose doc' });
  doc.innerHTML = DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'input', 'button'], FORBID_ATTR: ['style', 'id', 'name'] });
  for (const table of doc.querySelectorAll('table')) {
    const wrap = h('div', { class: 'table-wrap' });
    table.replaceWith(wrap);
    wrap.append(table);
  }
  $('#preview-body').replaceChildren(doc);
}

let pdfLibrary;
function loadPdfLibrary() {
  return (pdfLibrary ??= import('/vendor/pdfjs/build/pdf.min.mjs').then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/build/pdf.worker.min.mjs';
    return pdfjs;
  }));
}

async function showPdf(url, token) {
  const pdfjs = await loadPdfLibrary();
  const task = pdfjs.getDocument({
    url,
    cMapUrl: '/vendor/pdfjs/cmaps/',
    standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
    wasmUrl: '/vendor/pdfjs/wasm/',
    useWasm: false,
    isEvalSupported: false,
  });
  try {
    const doc = await task.promise;
    const body = $('#preview-body');
    const pages = Math.min(doc.numPages, 15);
    for (let number = 1; number <= pages && token === previewToken; number++) {
      const page = await doc.getPage(number);
      const fit = (body.clientWidth / page.getViewport({ scale: 1 }).width) * Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: fit });
      const canvas = h('canvas', { class: 'pdf-page', width: Math.floor(viewport.width), height: Math.floor(viewport.height) });
      if (token !== previewToken) break;
      if (number === 1) body.replaceChildren(...(touch ? [note('Ketuk halaman untuk memperbesar.')] : []));
      body.append(canvas);
      await page.render({ canvas, viewport }).promise;
    }
    if (doc.numPages > pages && token === previewToken) body.append(note(`Hanya ${pages} dari ${doc.numPages} halaman yang ditampilkan.`));
  } finally {
    await task.destroy();
  }
}

async function openPreview(chatId, file) {
  const token = ++previewToken;
  const body = $('#preview-body');
  $('#preview-title').textContent = file.name;
  $('#preview-action').replaceChildren(fileAction(chatId, file));
  $('#preview-mention').onclick = () => mention(chatId, file);
  $('#preview-tabs').replaceChildren();
  body.classList.remove('zoomed');
  body.replaceChildren(h('div', { class: 'status' }, h('span', { class: 'spinner' }), h('span', {}, 'Membuka…')));
  el.preview.showModal();

  try {
    const data = await getJson(`${fileUrl(chatId, file).slice(4)}/preview`);
    if (token !== previewToken) return;
    if (data.type === 'sheet') showSheets(data.sheets);
    else if (data.type === 'doc') showDocument(data.html);
    else if (data.type === 'image') {
      body.replaceChildren(h('img', { class: 'preview-image', src: fileUrl(chatId, file), alt: file.name }));
      if (touch) body.prepend(note('Ketuk foto untuk memperbesar.'));
    }
    else if (data.type === 'pdf') await showPdf(fileUrl(chatId, file), token);
    else if (data.type === 'text') {
      body.replaceChildren(h('pre', { class: 'preview-text' }, data.text));
      if (data.truncated) body.append(note('File dipotong karena terlalu panjang.'));
    } else body.replaceChildren(note(data.reason));
  } catch (error) {
    console.error(error);
    if (token === previewToken) body.replaceChildren(note('Pratinjau gagal dibuka. Unduh filenya untuk melihat.'));
  }
}

/* ---------- Pesan ---------- */
function messageNode(chatId, message) {
  const node = h('div', { class: `message ${message.role}${message.error ? ' failed' : ''}` });
  const cards = (list) => h('div', { class: 'files' }, ...list.map((file) => fileCard(chatId, file)));
  if (message.role === 'user') {
    if (message.attachments?.length) node.append(cards(message.attachments));
    if (message.text) node.append(h('div', { class: 'bubble' }, message.text));
    return node;
  }
  if (message.text) {
    const prose = h('div', { class: 'prose' });
    renderMarkdown(prose, message.text);
    node.append(prose);
  }
  if (message.files?.length) node.append(cards(message.files));
  if (message.note) node.append(h('p', { class: 'note' }, message.note));
  return node;
}

const nearBottom = () => el.scroller.scrollHeight - el.scroller.scrollTop - el.scroller.clientHeight < 90;
const toBottom = () => (el.scroller.scrollTop = el.scroller.scrollHeight);

const SUGGESTIONS = [
  'Rapikan tabel Excel ini dan buatkan totalnya',
  'Buatkan rumus Excel untuk hitungan ini: ',
  'Buatkan surat resmi dalam format Word',
  'Rangkum isi dokumen ini',
];

function showWelcome() {
  const rows = SUGGESTIONS.map((text) =>
    h(
      'button',
      {
        type: 'button',
        class: 'row',
        onclick: () => {
          el.input.value = text;
          resizeInput();
          el.input.focus();
        },
      },
      h('span', {}, text.replace(/: $/, '')),
      icon('chevron'),
    ),
  );
  el.messages.replaceChildren(
    h(
      'div',
      { class: 'welcome' },
      h('img', { src: '/icons/icon-192.png', class: 'app-icon', alt: '' }),
      h('h2', {}, 'Mau dibantu apa?'),
      h('p', {}, 'Kirim file Excel, Word, PDF, atau foto tabel, lalu ceritakan yang kamu mau.'),
      h('div', { class: 'group' }, ...rows),
    ),
  );
}

/* ---------- Jawaban berjalan ---------- */
function liveReply() {
  const prose = h('div', { class: 'prose' });
  const statusText = h('span', {});
  const status = h('div', { class: 'status' }, h('span', { class: 'spinner' }), statusText);
  const node = h('div', { class: 'message assistant' }, prose, status);
  let text = '';
  let queued = false;
  const paint = () => {
    queued = false;
    const stick = nearBottom();
    renderMarkdown(prose, text);
    if (stick) toBottom();
  };
  const schedule = () => {
    if (!queued) {
      queued = true;
      setTimeout(paint, 80);
    }
  };
  return {
    node,
    set(value, label) {
      text = value;
      statusText.textContent = label ?? '';
      status.hidden = !label;
      schedule();
    },
    add(delta) {
      text += delta;
      status.hidden = true;
      schedule();
    },
    status(label) {
      statusText.textContent = label;
      status.hidden = false;
    },
  };
}

async function readStream(response, chatId) {
  const view = state.view;
  const live = liveReply();
  el.messages.append(live.node);
  toBottom();
  setRunning(true);

  const reader = response.body.getReader();
  state.reader = reader;
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  const handle = (event) => {
    if (event.type === 'snapshot') live.set(event.text, event.status);
    else if (event.type === 'delta') live.add(event.text);
    else if (event.type === 'status') live.status(event.text);
    else if (event.type === 'done') {
      finished = true;
      const stick = nearBottom();
      live.node.replaceWith(messageNode(chatId, event.message));
      if (stick) toBottom();
    } else if (event.type === 'error') {
      finished = true;
      live.node.replaceWith(h('div', { class: 'message assistant failed' }, h('p', { class: 'note' }, event.message)));
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done || view !== state.view) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      for (const part of parts) if (part.startsWith('data: ')) handle(JSON.parse(part.slice(6)));
    }
  } catch {
    // Koneksi putus (mis. layar terkunci). Jawaban tetap diproses server.
  }

  if (view !== state.view) return;
  state.reader = null;
  if (finished) {
    setRunning(false);
    refreshChats();
  } else {
    live.status('Koneksi terputus. Menyambung lagi…');
    setTimeout(() => view === state.view && openChat(chatId), 2000);
  }
}

function setRunning(running) {
  state.running = running;
  el.send.replaceChildren(icon(running ? 'stop' : 'up'));
  el.send.setAttribute('aria-label', running ? 'Hentikan' : 'Kirim');
  updateSend();
}

function updateSend() {
  el.send.disabled = !state.running && (state.sending || (!el.input.value.trim() && !state.pending.length && !state.mentions.length));
}

/* ---------- Chat ---------- */
function leaveChat() {
  state.view += 1;
  state.reader?.cancel().catch(() => {});
  state.reader = null;
  setRunning(false);
  el.error.textContent = '';
}

function remember(chatId) {
  state.chatId = chatId;
  history.replaceState(null, '', chatId ? `#${chatId}` : location.pathname);
}

function newChat() {
  leaveChat();
  remember(null);
  el.title.textContent = 'Chat baru';
  showWelcome();
  renderList();
  closeSidebar();
}

async function openChat(chatId) {
  leaveChat();
  const view = state.view;
  remember(chatId);
  renderList();
  closeSidebar();
  try {
    const chat = await getJson(`/chats/${chatId}`);
    if (view !== state.view) return;
    el.title.textContent = chat.title;
    if (!chat.messages.length) showWelcome();
    else el.messages.replaceChildren(...chat.messages.map((message) => messageNode(chat.id, message)));
    toBottom();
    if (chat.running) {
      const response = await api(`/chats/${chat.id}/stream`);
      if (view !== state.view) return;
      if (response.status === 204) openChat(chat.id);
      else readStream(response, chat.id);
    }
  } catch (error) {
    if (view !== state.view) return;
    el.error.textContent = error.message;
  }
}

function renderList() {
  if (!state.chats.length) {
    el.list.replaceChildren(h('li', { class: 'empty-list' }, 'Belum ada chat.'));
    return;
  }
  el.list.replaceChildren(
    ...state.chats.map((chat) =>
      h(
        'li',
        { class: `chat-item${chat.id === state.chatId ? ' active' : ''}` },
        h('button', { type: 'button', onclick: () => openChat(chat.id) }, chat.title),
        h('button', { type: 'button', class: 'more', 'aria-label': `Opsi ${chat.title}`, onclick: () => openChatMenu(chat) }, icon('more')),
      ),
    ),
  );
}

async function refreshChats() {
  try {
    state.chats = await getJson('/chats');
  } catch {
    return;
  }
  renderList();
  const current = state.chats.find((chat) => chat.id === state.chatId);
  if (current) el.title.textContent = current.title;
}

function openChatMenu(chat) {
  $('#chat-menu-title').textContent = chat.title;
  $('#chat-rename').onclick = () => {
    el.menu.close();
    askRename(chat);
  };
  $('#chat-delete').onclick = () => {
    el.menu.close();
    askDelete(chat);
  };
  el.menu.showModal();
}

function askRename(chat) {
  const input = $('#rename-input');
  const save = $('#rename-save');
  const error = $('#rename-error');
  input.value = chat.title;
  error.textContent = '';
  save.disabled = false;
  input.oninput = () => (save.disabled = !input.value.trim());
  $('#rename-form').onsubmit = async (event) => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    save.disabled = true;
    try {
      await api(`/chats/${chat.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
    } catch (failure) {
      error.textContent = failure.message;
      save.disabled = false;
      return;
    }
    el.rename.close();
    refreshChats();
  };
  el.rename.showModal();
  // Dipanggil langsung dari ketukan, supaya keyboard iPhone ikut terbuka.
  input.focus();
  input.select();
}

function askDelete(chat) {
  $('#confirm-text').textContent = `Hapus "${chat.title}" beserta file di dalamnya? Tidak bisa dibatalkan.`;
  $('#confirm-yes').onclick = async () => {
    el.confirm.close();
    try {
      await api(`/chats/${chat.id}`, { method: 'DELETE' });
    } catch (error) {
      el.error.textContent = error.message;
    }
    if (chat.id === state.chatId) newChat();
    refreshChats();
  };
  el.confirm.showModal();
}

/* ---------- Lampiran ---------- */
// Foto besar dari HP dikecilkan dulu: lebih cepat terkirim dan jauh lebih hemat token.
async function shrinkImage(file) {
  if (!file.type.startsWith('image/')) return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const supported = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
  if (scale === 1 && file.size < 1.5 * 1024 * 1024 && supported) return file;
  const canvas = h('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  return new File([blob], `${file.name.replace(/\.\w+$/, '')}.jpg`, { type: 'image/jpeg' });
}

async function addFiles(list) {
  el.error.textContent = '';
  for (const original of list) {
    if (state.pending.length + state.mentions.length >= 5) {
      el.error.textContent = 'Maksimal 5 file per pesan.';
      break;
    }
    const file = await shrinkImage(original);
    if (file.size > state.maxUploadMb * 1024 * 1024) {
      el.error.textContent = `${file.name} terlalu besar. Maksimal ${state.maxUploadMb} MB.`;
      continue;
    }
    state.pending.push(file);
  }
  renderPending();
}

function renderPending() {
  const chip = (name, detail, remove, extra = '') =>
    h(
      'div',
      { class: `chip${extra}` },
      badge(name),
      fileMeta(name, detail),
      h('button', { type: 'button', 'aria-label': `Buang ${name}`, onclick: () => (remove(), renderPending()) }, icon('close')),
    );
  el.pending.replaceChildren(
    ...state.mentions.map((item) =>
      chip(item.name, '@ disebut', () => (state.mentions = state.mentions.filter((other) => other !== item)), ' mentioned'),
    ),
    ...state.pending.map((file) =>
      chip(file.name, sizeText(file.size), () => (state.pending = state.pending.filter((other) => other !== file))),
    ),
  );
  updateSend();
}

/* ---------- Kirim ---------- */
function resizeInput() {
  el.input.style.height = 'auto';
  el.input.style.height = `${Math.min(el.input.scrollHeight, 144)}px`;
  updateSend();
}

async function send() {
  if (state.sending || state.running) return;
  const text = el.input.value.trim();
  const files = state.pending;
  const mentions = state.mentions;
  if (!text && !files.length && !mentions.length) return;

  state.sending = true;
  state.pending = [];
  state.mentions = [];
  el.input.value = '';
  el.error.textContent = '';
  renderPending();
  resizeInput();

  let view = state.view;
  let chatId = state.chatId;
  let optimistic = null;
  let waiting = null;
  let attached = [];
  try {
    if (!chatId) {
      chatId = (await getJson('/chats', { method: 'POST' })).id;
      if (view !== state.view) throw new Error('Pesan batal dikirim karena pindah chat.');
      remember(chatId);
      el.messages.replaceChildren();
    }
    attached = [...mentions, ...files];
    optimistic = h(
      'div',
      { class: 'message user' },
      attached.length > 0 &&
        h(
          'div',
          { class: 'files' },
          ...attached.map((file) =>
            h('div', { class: 'file-card' }, h('span', { class: 'file-open' }, badge(file.name), fileMeta(file.name, sizeText(file.size)))),
          ),
        ),
      text && h('div', { class: 'bubble' }, text),
    );
    const waitingText = files.length ? 'Mengunggah file…' : mentions.length ? 'Menyiapkan file…' : 'Mengirim…';
    waiting = h('div', { class: 'status' }, h('span', { class: 'spinner' }), h('span', {}, waitingText));
    el.messages.append(optimistic, waiting);
    toBottom();

    const body = new FormData();
    body.append('text', text);
    body.append('refs', JSON.stringify(mentions.map(({ chatId, fileId }) => ({ chatId, fileId }))));
    for (const file of files) body.append('files', file, file.name);
    const response = await api(`/chats/${chatId}/messages`, { method: 'POST', body });
    waiting.remove();
    state.sending = false;
    refreshChats();
    if (attached.length) {
      const node = optimistic;
      getJson(`/chats/${chatId}`)
        .then((chat) => {
          const saved = chat.messages.findLast((message) => message.role === 'user');
          if (saved && node.isConnected) node.replaceWith(messageNode(chatId, saved));
        })
        .catch(() => {});
    }
    if (view === state.view) readStream(response, chatId);
    else response.body.cancel();
  } catch (error) {
    optimistic?.remove();
    waiting?.remove();
    // Kembalikan tulisan dan file supaya tidak perlu diketik ulang.
    el.input.value = text;
    state.pending = files;
    state.mentions = mentions;
    renderPending();
    resizeInput();
    el.error.textContent = error.message;
    refreshChats();
  } finally {
    state.sending = false;
    updateSend();
  }
}

/* ---------- Sidebar, pengaturan, login ---------- */
const openSidebar = () => {
  document.activeElement?.blur?.(); // tutup keyboard
  el.app.classList.add('sidebar-open');
};
const closeSidebar = () => el.app.classList.remove('sidebar-open');

function markTheme() {
  for (const button of document.querySelectorAll('[data-theme-choice]')) {
    button.setAttribute('aria-checked', String(button.dataset.themeChoice === window.appTheme.get()));
  }
}

async function openSettings() {
  closeSidebar();
  markTheme();
  el.settings.showModal();
  try {
    const me = await getJson('/me');
    $('#model-name').textContent = me.model;
    const meter = $('#usage-meter');
    meter.hidden = !me.budgetUsd;
    const part = me.budgetUsd ? Math.min(1, me.spentUsd / me.budgetUsd) : 0;
    meter.firstElementChild.firstElementChild.style.width = `${part * 100}%`;
    // Dibulatkan ke bawah, jadi "100%" baru tampil saat batasnya benar-benar habis.
    const percent = Math.floor(part * 100 + 1e-9);
    $('#usage-text').textContent = !me.budgetUsd ? 'Tanpa batas' : part > 0 && !percent ? '<1%' : `${percent}%`;
    meter.classList.toggle('full', part >= 0.9);
  } catch {
    $('#usage-text').textContent = 'Tidak tersedia';
  }
}

function showLogin() {
  leaveChat();
  clearPin();
  for (const dialog of [el.settings, el.confirm, el.files, el.preview, el.menu, el.rename]) dialog.close();
  el.app.hidden = true;
  el.login.hidden = false;
}

async function showApp() {
  el.login.hidden = true;
  el.app.hidden = false;
  await refreshChats();
  const wanted = location.hash.slice(1);
  if (state.chats.some((chat) => chat.id === wanted)) openChat(wanted);
  else newChat();
}

/* ---------- Layar PIN ---------- */
const pin = { value: '', length: 6, busy: false, timer: null };
const dots = $('#pin-dots');
const keypad = $('#keypad');

function drawPin() {
  dots.replaceChildren(...Array.from({ length: pin.length }, (_, i) => h('span', { class: i < pin.value.length ? 'on' : '' })));
  dots.setAttribute('aria-label', `${pin.value.length} dari ${pin.length} angka terisi`);
  const erase = keypad.querySelector('.erase');
  if (erase) erase.disabled = !pin.value;
}

function clearPin() {
  pin.value = '';
  if (!pin.timer) $('#login-error').textContent = '';
  drawPin();
}

function lockPin(seconds) {
  const until = Date.now() + seconds * 1000;
  clearInterval(pin.timer);
  const tick = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    const locked = left > 0;
    keypad.classList.toggle('locked', locked);
    for (const button of keypad.querySelectorAll('.digit')) button.disabled = locked;
    $('#pin-prompt').textContent = locked ? 'Terkunci sementara' : 'Masukkan PIN';
    const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    $('#login-error').textContent = locked ? `Coba lagi dalam ${clock}` : '';
    if (!locked) {
      clearInterval(pin.timer);
      pin.timer = null;
    }
  };
  pin.timer = setInterval(tick, 500);
  tick();
}

async function submitPin() {
  pin.busy = true;
  try {
    // Bukan lewat api() karena jawaban "terkunci" membawa lama jedanya.
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'X-App': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: pin.value }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      clearPin();
      await showApp();
      return;
    }
    dots.classList.remove('shake');
    void dots.offsetWidth; // supaya animasinya bisa diulang
    dots.classList.add('shake');
    await new Promise((resolve) => setTimeout(resolve, 500));
    clearPin();
    if (body.retryAfter) lockPin(body.retryAfter);
    else $('#login-error').textContent = body.error || 'Terjadi kesalahan. Coba lagi.';
  } catch {
    clearPin();
    $('#login-error').textContent = 'Tidak bisa terhubung ke server. Cek koneksi internet.';
  } finally {
    pin.busy = false;
  }
}

function pressDigit(digit) {
  if (pin.busy || pin.timer || pin.value.length >= pin.length) return;
  $('#login-error').textContent = '';
  pin.value += digit;
  drawPin();
  if (pin.value.length === pin.length) submitPin();
}

function erasePin() {
  if (pin.busy) return;
  pin.value = pin.value.slice(0, -1);
  drawPin();
}

const LETTERS = ['', 'ABC', 'DEF', 'GHI', 'JKL', 'MNO', 'PQRS', 'TUV', 'WXYZ'];
const digitKey = (digit, letters, extra = '') =>
  h('button', { type: 'button', class: `digit${extra}`, 'aria-label': digit, onclick: () => pressDigit(digit) }, h('span', {}, digit), h('small', {}, letters));
keypad.append(
  ...LETTERS.map((letters, i) => digitKey(String(i + 1), letters)),
  digitKey('0', '', ' zero'),
  h('button', { type: 'button', class: 'erase', 'aria-label': 'Hapus', onclick: erasePin }, icon('delete')),
);

document.addEventListener('keydown', (event) => {
  if (el.login.hidden || event.metaKey || event.ctrlKey || event.altKey) return;
  if (/^\d$/.test(event.key)) pressDigit(event.key);
  else if (event.key === 'Backspace') erasePin();
});
// Tanpa pendengar ini Safari di iPhone tidak menampilkan efek tekan pada tombol.
document.addEventListener('touchstart', () => {}, { passive: true });

el.form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (state.running) api(`/chats/${state.chatId}/stop`, { method: 'POST' }).catch((error) => (el.error.textContent = error.message));
  else send();
});
el.input.addEventListener('input', (event) => {
  resizeInput();
  // Mengetik "@" di awal kata membuka daftar file.
  const caret = el.input.selectionStart;
  if (event.data === '@' && /(^|\s)@$/.test(el.input.value.slice(0, caret))) {
    el.input.setRangeText('', caret - 1, caret, 'end');
    resizeInput();
    openFiles();
  }
});
el.input.addEventListener('keydown', (event) => {
  // Di HP tombol Enter membuat baris baru; di laptop mengirim.
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !touch) {
    event.preventDefault();
    send();
  }
});
el.input.addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files ?? [])];
  if (!files.length) return;
  event.preventDefault();
  addFiles(files);
});
$('#attach').addEventListener('click', () => el.fileInput.click());
el.fileInput.addEventListener('change', async () => {
  await addFiles([...el.fileInput.files]);
  el.fileInput.value = '';
});

const main = $('main');
main.addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  main.classList.add('drop-target');
});
main.addEventListener('dragleave', (event) => !main.contains(event.relatedTarget) && main.classList.remove('drop-target'));
main.addEventListener('drop', (event) => {
  event.preventDefault();
  main.classList.remove('drop-target');
  addFiles([...event.dataTransfer.files]);
});

for (const button of document.querySelectorAll('[data-action="new-chat"]')) button.addEventListener('click', newChat);
$('#open-sidebar').addEventListener('click', openSidebar);
$('#scrim').addEventListener('click', closeSidebar);
$('#open-settings').addEventListener('click', openSettings);
$('#logout').addEventListener('click', async () => {
  await api('/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});
for (const dialog of [el.settings, el.confirm, el.files, el.preview, el.menu, el.rename]) {
  dialog.addEventListener('click', (event) => {
    // Ketukan di luar kotak (latar gelap) juga menutup.
    const box = dialog.getBoundingClientRect();
    const outside = event.target === dialog && (event.clientY < box.top || event.clientX < box.left || event.clientX > box.right);
    if (outside || event.target.closest('[data-close]')) dialog.close();
  });
}
el.preview.addEventListener('close', () => {
  if (el.preview.open) return;
  previewToken += 1;
  $('#preview-body').replaceChildren(); // lepaskan memori gambar halaman
});
$('#preview-body').addEventListener('click', (event) => {
  const page = event.target.closest('.pdf-page, .preview-image');
  if (!page) return;
  // Titik yang diketuk tetap berada di bawah jari.
  const body = event.currentTarget;
  const before = page.getBoundingClientRect();
  const x = (event.clientX - before.left) / before.width;
  const y = (event.clientY - before.top) / before.height;
  body.classList.toggle('zoomed');
  const after = page.getBoundingClientRect();
  body.scrollLeft += after.left + x * after.width - event.clientX;
  body.scrollTop += after.top + y * after.height - event.clientY;
});
$('#open-files').addEventListener('click', openFiles);
$('#mention').addEventListener('click', openFiles);
for (const button of document.querySelectorAll('[data-scope]')) {
  button.addEventListener('click', () => {
    state.scope = button.dataset.scope;
    renderLibrary();
  });
}
for (const button of document.querySelectorAll('[data-theme-choice]')) {
  button.addEventListener('click', () => {
    window.appTheme.set(button.dataset.themeChoice);
    markTheme();
  });
}

// Kotak tulis melayang di atas chat. Tingginya berubah (teks panjang, lampiran, pesan galat), jadi diukur.
const composer = $('.composer');
new ResizeObserver(() => {
  const stick = nearBottom();
  composer.parentElement.style.setProperty('--composer-h', `${composer.offsetHeight}px`);
  if (stick) toBottom();
}).observe(composer, { box: 'border-box' });

// Sesuaikan tinggi dan posisi saat keyboard iPhone muncul, supaya tidak ada sisa ruang kosong.
function fitViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const stick = nearBottom();
  window.scrollTo(0, 0);
  const root = document.documentElement.style;
  root.setProperty('--app-height', `${viewport.height}px`);
  root.setProperty('--app-top', `${viewport.offsetTop}px`);
  if (stick) toBottom();
}
window.visualViewport?.addEventListener('resize', fitViewport);
window.visualViewport?.addEventListener('scroll', fitViewport);
fitViewport();

for (const type of ['focusin', 'focusout']) {
  document.addEventListener(type, () => {
    const field = document.activeElement?.matches('textarea, input:not([type="file"])');
    document.documentElement.classList.toggle('typing', touch && Boolean(field));
    setTimeout(fitViewport, 300); // iOS baru selesai menggeser setelah keyboard bergerak
  });
}

initGestures({ app: el.app, sidebar: $('#sidebar'), scrim: $('#scrim'), openSidebar, closeSidebar });

// Kembali ke aplikasi setelah layar terkunci: ambil kondisi terbaru.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.chatId && state.running && !state.sending) openChat(state.chatId);
});

async function start() {
  try {
    const config = await getJson('/config');
    state.maxUploadMb = config.maxUploadMb;
    pin.length = config.pinLength;
    drawPin();
    if (config.lockedFor) lockPin(config.lockedFor);
    const response = await fetch('/api/me');
    if (response.ok) await showApp();
    else showLogin();
  } catch (error) {
    showLogin();
    $('#login-error').textContent = error.message;
  }
}
start();
