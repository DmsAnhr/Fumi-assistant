import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const text = (name, fallback = '') => (process.env[name] ?? '').trim() || fallback;
const number = (name, fallback) => {
  const value = Number(text(name, String(fallback)));
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

export const config = {
  // true = aplikasi ditutup.
  closed: ['true', '1', 'yes'].includes(text('CLOSE').toLowerCase()),
  apiKey: text('ANTHROPIC_API_KEY'),
  // APP_PASSWORD adalah nama lama; masih dibaca supaya .env yang sudah terisi tetap jalan.
  pin: text('APP_PIN') || text('APP_PASSWORD'),
  model: text('MODEL', 'claude-sonnet-5-6'),
  effort: text('EFFORT'),
  budgetUsd: number('MONTHLY_BUDGET_USD', 5),
  maxUploadMb: number('MAX_UPLOAD_MB', 20),
  host: text('HOST', '127.0.0.1'),
  port: number('PORT', 3000),
  timezone: text('TIMEZONE', 'Asia/Jakarta'),
  dataDir: path.resolve(ROOT, text('DATA_DIR', 'data')),
};

export function configProblems() {
  const problems = [];
  if (!config.apiKey) problems.push('ANTHROPIC_API_KEY belum diisi.');
  if (!/^(\d{4}|\d{6})$/.test(config.pin)) problems.push('APP_PIN harus diisi 4 atau 6 angka, contoh: APP_PIN=482916');
  return problems;
}
