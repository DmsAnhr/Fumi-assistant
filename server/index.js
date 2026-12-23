import express from 'express';
import multer from 'multer';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { config, configProblems, ROOT } from './config.js';
import { lockedSeconds, login, logout, requireLogin } from './auth.js';
import { closedPage } from './closed.js';
import { fetchOutputFile, isContainerError, removeRemoteFile, runTurn, uploadFile } from './claude.js';
import { createJob, getJob, subscribe } from './jobs.js';
import { previewFile } from './preview.js';
import * as store from './store.js';

const problems = configProblems();
if (problems.length) {
  console.error(`\nAplikasi belum bisa jalan:\n  - ${problems.join('\n  - ')}\n\nSalin .env.example menjadi .env (cp -n .env.example .env), isi, lalu jalankan lagi: npm start\n`);
  process.exit(1);
}
store.initStore();

const MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'webp']);
const extension = (name) => path.extname(name).slice(1).toLowerCase();
const kindOf = (name) => (IMAGE.has(extension(name)) ? 'image' : extension(name) === 'pdf' ? 'pdf' : 'file');

const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 5, fieldSize: 200 * 1024 },
}).array('files', 5);

const publicFile = ({ id, name, size, mention }) => ({ id, name, size, mention });
const filesOf = (chat) => chat.messages.flatMap((m) => [...(m.attachments ?? []), ...(m.files ?? [])]);
const findFile = (chat, fileId) => filesOf(chat).find((f) => f.id === fileId);
const publicMessage = (m) => ({
  role: m.role,
  text: m.text,
  note: m.note,
  error: Boolean(m.error),
  createdAt: m.createdAt,
  attachments: m.attachments?.map(publicFile),
  files: m.files?.map(publicFile),
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback, uniquelocal'); // Nginx di mesin yang sama (lewat jaringan Docker)

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  next();
});

// Harus sebelum semua route supaya tidak ada yang lolos saat ditutup.
if (config.closed) app.use(closedPage);

app.use(express.static(path.join(ROOT, 'public')));
app.get('/vendor/marked.js', (req, res) => res.sendFile(path.join(ROOT, 'node_modules/marked/lib/marked.umd.js')));
app.get('/vendor/purify.js', (req, res) => res.sendFile(path.join(ROOT, 'node_modules/dompurify/dist/purify.min.js')));
// Penampil PDF (dimuat hanya saat membuka pratinjau PDF).
for (const [route, dir] of Object.entries({ build: 'legacy/build', cmaps: 'cmaps', standard_fonts: 'standard_fonts', wasm: 'wasm' })) {
  app.use(`/vendor/pdfjs/${route}`, express.static(path.join(ROOT, 'node_modules/pdfjs-dist', dir)));
}

const api = express.Router();
api.use(express.json({ limit: '50kb' }));
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // Header khusus ini tidak bisa dikirim situs lain, jadi mencegah CSRF.
  if (req.method !== 'GET' && req.get('X-App') !== '1') return res.status(403).json({ error: 'Permintaan ditolak.' });
  next();
});

api.get('/config', (req, res) =>
  res.json({ maxUploadMb: config.maxUploadMb, pinLength: config.pin.length, lockedFor: lockedSeconds() }),
);
api.post('/login', login);
api.post('/logout', logout);
api.use(requireLogin);

api.get('/me', (req, res) =>
  res.json({ model: config.model, spentUsd: store.monthlySpend(), budgetUsd: config.budgetUsd }),
);
api.get('/chats', (req, res) => res.json(store.listChats()));

api.post('/chats', (req, res) => {
  const chat = { id: store.newId(), title: 'Chat baru', updatedAt: Date.now(), containerId: null, messages: [] };
  store.saveChat(chat);
  res.status(201).json({ id: chat.id, title: chat.title });
});

function loadChat(req, res, next) {
  req.chat = store.getChat(req.params.id);
  if (!req.chat) return res.status(404).json({ error: 'Chat tidak ditemukan.' });
  next();
}

api.get('/chats/:id', loadChat, (req, res) => {
  const { id, title, messages } = req.chat;
  res.json({ id, title, messages: messages.map(publicMessage), running: Boolean(getJob(id)) });
});

api.patch('/chats/:id', loadChat, (req, res) => {
  const title = String(req.body?.title ?? '').replace(/\s+/g, ' ').trim();
  if (!title || title.length > 60) return res.status(400).json({ error: 'Nama chat harus 1 sampai 60 karakter.' });
  // Urutan daftar chat tidak diubah: updatedAt dibiarkan.
  Object.assign(req.chat, { title, renamed: true });
  store.saveChat(req.chat);
  res.json({ id: req.chat.id, title });
});

api.delete('/chats/:id', loadChat, async (req, res) => {
  const job = getJob(req.chat.id);
  if (job) {
    job.deleted = true;
    job.controller.abort();
  }
  const remoteIds = [...new Set(filesOf(req.chat).map((f) => f.remoteId))];
  store.deleteChat(req.chat.id);
  res.json({ ok: true });
  await Promise.all(remoteIds.map(removeRemoteFile));
});

api.get('/chats/:id/files/:fileId', loadChat, (req, res) => {
  const file = findFile(req.chat, req.params.fileId);
  if (!file) return res.status(404).json({ error: 'File tidak ditemukan.' });
  res.attachment(file.name);
  res.sendFile(store.localFilePath(req.chat.id, file.id), { dotfiles: 'allow' });
});

api.get('/chats/:id/files/:fileId/preview', loadChat, async (req, res) => {
  const file = findFile(req.chat, req.params.fileId);
  if (!file) return res.status(404).json({ error: 'File tidak ditemukan.' });
  res.json(await previewFile(file.name, await readFile(store.localFilePath(req.chat.id, file.id))));
});

// Semua file dari semua chat, terbaru dulu.
api.get('/files', (req, res) => {
  const list = [];
  for (const { id: chatId } of store.listChats()) {
    const chat = store.getChat(chatId);
    if (!chat) continue;
    for (const message of chat.messages) {
      const own = message.role === 'user';
      for (const file of (own ? message.attachments : message.files) ?? []) {
        if (file.mention) continue; // sudah tercatat saat pertama dikirim
        list.push({ ...publicFile(file), chatId, chatTitle: chat.title, from: own ? 'user' : 'assistant', at: message.createdAt });
      }
    }
  }
  res.json(list.sort((a, b) => b.at - a.at));
});

api.get('/chats/:id/stream', loadChat, (req, res) => {
  const job = getJob(req.chat.id);
  if (!job) return res.status(204).end();
  subscribe(job, res);
});

api.post('/chats/:id/stop', loadChat, (req, res) => {
  getJob(req.chat.id)?.controller.abort();
  res.json({ ok: true });
});

function receiveFiles(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    const message =
      error.code === 'LIMIT_FILE_SIZE'
        ? `File terlalu besar. Maksimal ${config.maxUploadMb} MB.`
        : error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE'
          ? 'Maksimal 5 file per pesan.'
          : 'Upload gagal. Coba lagi.';
    res.status(400).json({ error: message });
  });
}

api.post('/chats/:id/messages', loadChat, receiveFiles, async (req, res) => {
  const chatId = req.chat.id;
  const text = String(req.body?.text ?? '').trim();
  const files = req.files ?? [];

  // File lama yang disebut: [{ chatId, fileId }]
  let refs;
  try {
    refs = JSON.parse(req.body?.refs || '[]');
  } catch {
    refs = null;
  }
  if (!Array.isArray(refs)) return res.status(400).json({ error: 'Permintaan tidak dikenali.' });
  if (files.length + refs.length > 5) return res.status(400).json({ error: 'Maksimal 5 file per pesan.' });
  const mentioned = [];
  for (const ref of refs) {
    const source = store.getChat(ref?.chatId);
    const file = source && findFile(source, ref?.fileId);
    if (!file) return res.status(404).json({ error: 'File yang disebut sudah tidak ada.' });
    mentioned.push({ file, sourceId: source.id });
  }

  if (!text && !files.length && !mentioned.length) return res.status(400).json({ error: 'Pesan masih kosong.' });
  if (getJob(chatId)) return res.status(409).json({ error: 'Tunggu jawaban sebelumnya selesai.' });
  if (config.budgetUsd && store.monthlySpend() >= config.budgetUsd) {
    return res.status(402).json({ error: 'Batas pemakaian bulan ini sudah habis.' });
  }
  const unsupported = files.find((file) => !MIME[extension(file.originalname)]);
  if (unsupported) {
    return res.status(400).json({ error: `Jenis file "${unsupported.originalname}" belum didukung.` });
  }

  const job = createJob(chatId); // dikunci sebelum upload supaya tidak dobel
  const attachments = [];
  const uploaded = []; // hanya ini yang boleh dihapus kalau gagal
  const attach = async (buffer, name) => {
    const remoteId = await uploadFile(buffer, name, MIME[extension(name)] ?? 'application/octet-stream');
    uploaded.push(remoteId);
    const id = store.saveLocalFile(chatId, buffer);
    return { id, remoteId, name, size: buffer.length, kind: kindOf(name) };
  };
  try {
    for (const file of files) attachments.push(await attach(file.buffer, path.basename(file.originalname)));
    for (const { file, sourceId } of mentioned) {
      if (sourceId === chatId) {
        const { id, remoteId, name, size } = file;
        attachments.push({ id, remoteId, name, size, kind: kindOf(name), mention: true });
      } else {
        // Dari chat lain: dibuat salinan, jadi tetap ada walau chat asalnya dihapus.
        const name = freeName(req.chat, attachments, file.name);
        attachments.push(await attach(await readFile(store.localFilePath(sourceId, file.id)), name));
      }
    }
  } catch (error) {
    console.error('Upload gagal:', error.status ?? '', error.message);
    job.finish({ type: 'error', message: friendlyError(error) });
    await Promise.all(uploaded.map(removeRemoteFile));
    return res.status(502).json({ error: friendlyError(error) });
  }

  // Chat bisa saja dihapus selagi upload berjalan.
  const chat = store.getChat(chatId);
  if (!chat || job.deleted) {
    job.finish({ type: 'error', message: 'Chat sudah dihapus.' });
    return res.status(404).json({ error: 'Chat sudah dihapus.' });
  }
  if (!chat.messages.length && !chat.renamed) {
    const title = (text || attachments[0].name).replace(/\s+/g, ' ');
    chat.title = title.length > 40 ? `${title.slice(0, 40)}…` : title;
  }
  chat.messages.push({ role: 'user', text, attachments, createdAt: Date.now() });
  chat.updatedAt = Date.now();
  store.saveChat(chat);

  subscribe(job, res);
  answer(chat, job).catch((error) => {
    console.error('Gagal menyimpan jawaban:', error);
    job.finish({ type: 'error', message: 'Gagal menyimpan jawaban.' });
  });
});

/** Nama salinan yang tidak menabrak file lain di chat tujuan. */
function freeName(chat, pending, name) {
  const taken = new Set([...filesOf(chat), ...pending].map((f) => f.name));
  const { name: stem, ext } = path.parse(name);
  let candidate = name;
  for (let n = 2; taken.has(candidate); n++) candidate = `${stem} (${n})${ext}`;
  return candidate;
}

function friendlyError(error) {
  const message = error?.message ?? '';
  if (error?.status === 401) return 'API key tidak valid. Minta pengelola cek file .env.';
  if (/credit balance|billing/i.test(message)) return 'Kredit API habis. Perlu diisi ulang di Claude Console.';
  if (error?.status === 429) return 'Terlalu banyak permintaan. Coba lagi sebentar.';
  if (error?.status === 529 || error?.status >= 500) return 'Server Claude sedang sibuk. Coba lagi.';
  if (error?.status === 413) return 'File atau percakapan terlalu besar. Mulai chat baru.';
  if (error?.constructor?.name?.includes('Connection')) return 'Tidak bisa terhubung ke Claude. Cek internet server.';
  return 'Ada kendala saat memproses. Coba lagi atau mulai chat baru.';
}

async function saveOutputs(chatId, fileIds) {
  const byName = new Map(); // versi terakhir menang
  let failed = 0;
  for (const fileId of fileIds) {
    try {
      const { name, buffer } = await fetchOutputFile(fileId);
      const id = store.saveLocalFile(chatId, buffer);
      byName.set(name, { id, remoteId: fileId, name, size: buffer.length });
    } catch (error) {
      failed += 1;
      console.error('Unduh hasil gagal:', error.status ?? '', error.message);
    }
  }
  return { files: [...byName.values()], failed };
}

async function answer(chat, job) {
  const reply = { role: 'assistant', text: '', files: [] };
  let containerId = chat.containerId;
  let excludeLast = false;

  try {
    const result = await runTurn({
      history: chat.messages,
      containerId,
      signal: job.controller.signal,
      onEvent: (event) => job.emit(event),
    });
    store.addSpend(result.cost);
    containerId = result.containerId;
    reply.text = result.text;
    if (result.outputIds.length) {
      job.emit({ type: 'status', text: 'Menyiapkan file…' });
      const { files, failed } = await saveOutputs(chat.id, result.outputIds);
      reply.files = files;
      if (failed) reply.note = 'Sebagian file gagal diambil. Minta dibuatkan ulang.';
    }
    if (result.stopReason === 'max_tokens') reply.note = 'Jawaban terpotong. Balas "lanjutkan".';
    if (result.stopReason === 'pause_turn') reply.note = 'Tugasnya panjang dan belum selesai. Balas "lanjutkan".';
    if (result.stopReason === 'model_context_window_exceeded') reply.note = 'Percakapan sudah terlalu panjang. Mulai chat baru.';
    if (result.stopReason === 'refusal') reply.note = 'Fumi tidak bisa membantu permintaan ini.';
  } catch (error) {
    const partial = error.partial;
    store.addSpend(partial?.cost);
    containerId = partial?.containerId ?? containerId;
    reply.text = partial?.text ?? '';
    if (job.controller.signal.aborted) {
      reply.note = 'Dihentikan.';
      reply.error = !reply.text;
    } else {
      console.error('Claude API gagal:', error.status ?? '', error.message);
      reply.note = friendlyError(error);
      reply.error = true;
      // Permintaan yang ditolak (mis. file rusak) jangan ikut terkirim lagi.
      excludeLast = error.status === 400 && !isContainerError(error) && !/credit balance/i.test(error.message);
    }
  }

  const fresh = store.getChat(chat.id);
  if (!fresh || job.deleted) return job.finish({ type: 'error', message: 'Chat sudah dihapus.' });
  if (excludeLast) fresh.messages.at(-1).excluded = true;
  reply.createdAt = Date.now();
  fresh.messages.push(reply);
  fresh.containerId = containerId;
  fresh.updatedAt = Date.now();
  store.saveChat(fresh);
  job.finish({ type: 'done', message: publicMessage(reply) });
}

api.use((req, res) => res.status(404).json({ error: 'Tidak ditemukan.' }));
app.use('/api', api);

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return res.end();
  res.status(error.status ?? 500).json({ error: 'Terjadi kesalahan di server.' });
});

app.listen(config.port, config.host, (error) => {
  if (error) {
    console.error(`Tidak bisa membuka port ${config.port}: ${error.message}. Ganti PORT di .env.`);
    process.exit(1);
  }
  console.log(`Fumi jalan di http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`);
});
