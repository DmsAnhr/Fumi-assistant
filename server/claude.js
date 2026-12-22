// Semua urusan dengan Claude API ada di file ini.
import Anthropic, { toFile } from '@anthropic-ai/sdk';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { config, ROOT } from './config.js';
import { estimateCost } from './pricing.js';

const SKILLS = ['xlsx', 'docx', 'pdf'].map((skill_id) => ({ type: 'anthropic', skill_id, version: 'latest' }));
const CODE_TOOL = { type: 'code_execution_20250825', name: 'code_execution' };
const MAX_CONTINUATIONS = 8;
const INLINE_PDF_LIMIT = 4 * 1024 * 1024;

// Aturan teknis: tanpa ini file hasil tidak bisa diunduh. Jangan dipindah ke instructions.md.
const DELIVERY_RULES = `
Aturan teknis pengiriman file:
- Pengguna hanya bisa mengunduh file yang kamu salin ke $OUTPUT_DIR (level paling atas).
- Setiap file hasil wajib disalin dalam perintah bash yang sama dengan pengecekannya, contoh: cp hasil.xlsx "$OUTPUT_DIR/" && ls "$OUTPUT_DIR"
- Jangan menimpa file asli. Beri file hasil nama baru yang jelas.
- Salin hanya file akhir, bukan skrip atau file sementara.
- Jangan menulis tautan unduhan atau path folder di jawaban. Aplikasi menampilkan tombol unduh sendiri.`;

let client;
const api = () => (client ??= new Anthropic({ apiKey: config.apiKey }));

function systemPrompt() {
  let instructions = '';
  try {
    instructions = readFileSync(path.join(ROOT, 'instructions.md'), 'utf8').trim();
  } catch {
    // instructions.md opsional
  }
  const today = new Intl.DateTimeFormat('id-ID', { timeZone: config.timezone, dateStyle: 'full' }).format(new Date());
  return `${instructions}\n${DELIVERY_RULES}\n\nHari ini ${today}.`;
}

export async function uploadFile(buffer, name, mime) {
  const file = await api().files.upload({ file: await toFile(buffer, name, { type: mime }) });
  return file.id;
}

export async function removeRemoteFile(fileId) {
  try {
    await api().files.delete(fileId);
  } catch {
    // File sudah tidak ada atau jaringan putus; tidak perlu menggagalkan hapus chat.
  }
}

export async function fetchOutputFile(fileId) {
  const meta = await api().files.retrieveMetadata(fileId);
  const response = await api().files.download(fileId);
  return { name: meta.filename, buffer: Buffer.from(await response.arrayBuffer()) };
}

/** Ubah riwayat chat tersimpan menjadi parameter `messages`. */
export function buildMessages(history, { reattachOutputs = false } = {}) {
  const messages = [];
  const allOutputs = [];
  const seen = new Set(); // file yang sudah ada di percakapan yang dikirim
  let newOutputs = [];

  history.forEach((entry, index) => {
    if (entry.role === 'assistant') {
      // Jawaban gagal tanpa isi tidak perlu dikirim ulang.
      if (entry.error && !entry.text && !entry.files?.length) return;
      messages.push({ role: 'assistant', content: entry.text || '(File sudah dibuat.)' });
      newOutputs = (entry.files ?? []).map((file) => file.name);
      allOutputs.push(...(entry.files ?? []));
      for (const file of entry.files ?? []) seen.add(file.remoteId);
      return;
    }
    if (entry.excluded) return;

    const content = [];
    const mentioned = [];
    for (const file of entry.attachments ?? []) {
      // File yang disebut ulang tidak dipasang dua kali kalau sudah ada di percakapan ini.
      if (file.mention) {
        mentioned.push(file.name);
        if (seen.has(file.remoteId)) continue;
      }
      seen.add(file.remoteId);
      if (file.kind === 'image') content.push({ type: 'image', source: { type: 'file', file_id: file.remoteId } });
      if (file.kind === 'pdf' && file.size <= INLINE_PDF_LIMIT) {
        content.push({ type: 'document', source: { type: 'file', file_id: file.remoteId }, title: file.name });
      }
      content.push({ type: 'container_upload', file_id: file.remoteId });
    }
    // Kalau container lama sudah hangus, pasang lagi hasil-hasil sebelumnya.
    if (reattachOutputs && index === history.length - 1) {
      for (const file of allOutputs) content.push({ type: 'container_upload', file_id: file.remoteId });
    }
    let body = entry.text || 'Tolong periksa file terlampir.';
    if (mentioned.length) body = `[Catatan sistem: pengguna menyebut file ini dari percakapan: ${mentioned.join(', ')}]\n\n${body}`;
    if (newOutputs.length) {
      body = `[Catatan sistem: file hasil jawaban sebelumnya: ${newOutputs.join(', ')}]\n\n${body}`;
      newOutputs = [];
    }
    content.push({ type: 'text', text: body });
    messages.push({ role: 'user', content });
  });

  return messages;
}

export const isContainerError = (error) =>
  (error?.status === 400 || error?.status === 404) && /container/i.test(error?.message ?? '') && !/container_upload/i.test(error?.message ?? '');

async function attempt({ history, containerId, reattachOutputs, signal, onEvent }) {
  const messages = buildMessages(history, { reattachOutputs });
  const result = { text: '', outputIds: [], cost: 0, containerId, stopReason: null };
  let needsBreak = false;

  try {
    for (let round = 0; round < MAX_CONTINUATIONS; round++) {
      const stream = api().messages.stream(
        {
          model: config.model,
          max_tokens: 16000,
          system: systemPrompt(),
          messages,
          tools: [CODE_TOOL],
          container: result.containerId ? { id: result.containerId, skills: SKILLS } : { skills: SKILLS },
          cache_control: { type: 'ephemeral' },
          ...(config.effort ? { output_config: { effort: config.effort } } : {}),
        },
        { signal },
      );

      let startUsage = null;
      stream.on('streamEvent', (event) => {
        if (event.type === 'message_start') {
          startUsage = event.message.usage;
        } else if (event.type === 'content_block_start') {
          const block = event.content_block;
          if (block.type === 'thinking') onEvent({ type: 'status', text: 'Berpikir…' });
          if (block.type === 'server_tool_use') {
            needsBreak = true;
            const label = block.name === 'text_editor_code_execution' ? 'Membaca dan menulis file…' : 'Mengolah file…';
            onEvent({ type: 'status', text: label });
          }
        } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          let delta = event.delta.text;
          if (needsBreak && result.text) delta = `\n\n${delta}`;
          needsBreak = false;
          result.text += delta;
          onEvent({ type: 'delta', text: delta });
        }
      });

      let message;
      try {
        message = await stream.finalMessage();
      } catch (error) {
        // Permintaan yang putus di tengah jalan tetap ditagih, minimal inputnya.
        result.cost += estimateCost(config.model, startUsage);
        throw error;
      }

      result.cost += estimateCost(config.model, message.usage);
      result.containerId = message.container?.id ?? result.containerId;
      result.stopReason = message.stop_reason;
      for (const block of message.content) {
        if (block.type !== 'bash_code_execution_tool_result') continue;
        if (block.content.type !== 'bash_code_execution_result') continue;
        for (const output of block.content.content) result.outputIds.push(output.file_id);
      }

      if (message.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: message.content });
    }
  } catch (error) {
    error.partial = result;
    throw error;
  }
  return result;
}

export async function runTurn({ history, containerId, signal, onEvent }) {
  try {
    return await attempt({ history, containerId, reattachOutputs: false, signal, onEvent });
  } catch (error) {
    const nothingSent = !error.partial?.text && !error.partial?.cost;
    if (!containerId || !nothingSent || !isContainerError(error)) throw error;
    return attempt({ history, containerId: null, reattachOutputs: true, signal, onEvent });
  }
}
