// Penyimpanan sederhana berbasis file JSON. Cukup untuk pemakaian pribadi.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const chatsDir = path.join(config.dataDir, 'chats');
const filesDir = path.join(config.dataDir, 'files');
const usageFile = path.join(config.dataDir, 'usage.json');
const secretFile = path.join(config.dataDir, 'secret');
const lockFile = path.join(config.dataDir, 'lock.json');

export function initStore() {
  for (const dir of [config.dataDir, chatsDir, filesDir]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'), { mode: 0o600 });
}

export const readSecret = () => readFileSync(secretFile, 'utf8');
export const newId = () => randomBytes(9).toString('base64url');
export const isId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{12}$/.test(value);

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
  renameSync(temp, file);
}

// Hitungan PIN salah disimpan di disk supaya tidak hilang saat server dijalankan ulang.
export const readLock = () => readJson(lockFile, { fails: 0, until: 0 });
export const writeLock = (lock) => writeJson(lockFile, lock);

const chatFile = (id) => path.join(chatsDir, `${id}.json`);

export const getChat = (id) => (isId(id) ? readJson(chatFile(id), null) : null);
export const saveChat = (chat) => writeJson(chatFile(chat.id), chat);

export function listChats() {
  return readdirSync(chatsDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => readJson(path.join(chatsDir, name), null))
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
}

export function deleteChat(id) {
  if (!isId(id)) return;
  rmSync(chatFile(id), { force: true });
  rmSync(path.join(filesDir, id), { recursive: true, force: true });
}

export const localFilePath = (chatId, fileId) => path.join(filesDir, chatId, fileId);

export function saveLocalFile(chatId, buffer) {
  const id = newId();
  mkdirSync(path.join(filesDir, chatId), { recursive: true, mode: 0o700 });
  writeFileSync(localFilePath(chatId, id), buffer, { mode: 0o600 });
  return id;
}

export function currentMonth() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit' }).format(new Date());
}

export function monthlySpend() {
  return readJson(usageFile, {})[currentMonth()] ?? 0;
}

export function addSpend(usd) {
  if (!usd) return;
  const usage = readJson(usageFile, {});
  const month = currentMonth();
  usage[month] = (usage[month] ?? 0) + usd;
  writeJson(usageFile, usage);
}
