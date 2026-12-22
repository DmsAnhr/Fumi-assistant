// Pratinjau sederhana: isi Excel, Word, CSV, dan teks diubah jadi data yang bisa ditampilkan browser.
// Gambar dan PDF tidak diolah di sini; browser menampilkannya langsung.
import JSZip from 'jszip';
import mammoth from 'mammoth';
import path from 'node:path';
import { SaxesParser } from 'saxes';

const MAX_ROWS = 200;
const MAX_COLS = 30;
const MAX_SHEETS = 12;
const MAX_UNZIPPED = 40 * 1024 * 1024;
const MAX_TEXT = 200_000;

const extension = (name) => path.extname(name).slice(1).toLowerCase();

export async function previewFile(name, buffer) {
  const ext = extension(name);
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return { type: 'image' };
  if (ext === 'pdf') return { type: 'pdf' };
  try {
    if (ext === 'xlsx' || ext === 'xlsm') return { type: 'sheet', sheets: await readWorkbook(buffer) };
    if (ext === 'docx') return await readDocument(buffer);
    if (ext === 'csv' || ext === 'tsv') return { type: 'sheet', sheets: [readDelimited(buffer, ext)] };
    if (ext === 'txt' || ext === 'md') {
      const text = buffer.toString('utf8');
      return { type: 'text', text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT };
    }
  } catch (error) {
    console.error('Pratinjau gagal:', name, error.message);
    return { type: 'none', reason: 'File ini tidak bisa dipratinjau. Unduh untuk membukanya.' };
  }
  return { type: 'none', reason: 'Belum ada pratinjau untuk jenis file ini. Unduh untuk membukanya.' };
}

/* ---------- Zip ---------- */
async function openZip(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const total = Object.values(zip.files).reduce((sum, file) => sum + (file._data?.uncompressedSize ?? 0), 0);
  if (total > MAX_UNZIPPED) throw new Error('isi file terlalu besar');
  return zip;
}

/* ---------- Word ---------- */
async function readDocument(buffer) {
  await openZip(buffer);
  const { value } = await mammoth.convertToHtml({ buffer });
  return { type: 'doc', html: value };
}

/* ---------- CSV / TSV ---------- */
function readDelimited(buffer, ext) {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const firstLine = text.slice(0, text.indexOf('\n') + 1 || text.length);
  const count = (char) => firstLine.split(char).length;
  // Excel berbahasa Indonesia menyimpan CSV dengan titik koma.
  const separator = ext === 'tsv' ? '\t' : count(';') > count(',') ? ';' : ',';

  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let truncated = false;
  const endCell = () => {
    if (row.length < MAX_COLS) row.push(cell);
    else truncated = true;
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === separator) endCell();
    else if (char === '\n') {
      endCell();
      rows.push(row);
      row = [];
      if (rows.length >= MAX_ROWS) {
        truncated ||= i < text.length - 1;
        return { name: 'Data', rows, truncated };
      }
    } else if (char !== '\r') cell += char;
  }
  if (cell || row.length) {
    endCell();
    rows.push(row);
  }
  return { name: 'Data', rows, truncated };
}

/* ---------- Excel ---------- */
const STOP = Symbol('stop');
const local = (name) => name.slice(name.indexOf(':') + 1);

function parseXml(xml, { open, text, close }) {
  const parser = new SaxesParser();
  parser.on('opentag', (node) => open?.(local(node.name), node.attributes));
  parser.on('text', (value) => text?.(value));
  parser.on('closetag', (node) => close?.(local(node.name)));
  try {
    parser.write(xml).close();
  } catch (error) {
    if (error !== STOP) throw error;
  }
}

async function readWorkbook(buffer) {
  const zip = await openZip(buffer);
  const read = async (file) => (await zip.file(file)?.async('string')) ?? '';

  const sheets = [];
  let date1904 = false;
  parseXml(await read('xl/workbook.xml'), {
    open(tag, attr) {
      if (tag === 'workbookPr') date1904 = attr.date1904 === '1' || attr.date1904 === 'true';
      if (tag === 'sheet' && attr.state !== 'hidden' && attr.state !== 'veryHidden') {
        sheets.push({ name: attr.name, rel: attr['r:id'] });
      }
    },
  });

  const targets = {};
  parseXml(await read('xl/_rels/workbook.xml.rels'), {
    open(tag, attr) {
      if (tag === 'Relationship') targets[attr.Id] = attr.Target.startsWith('/') ? attr.Target.slice(1) : `xl/${attr.Target}`;
    },
  });

  const shared = await readSharedStrings(await read('xl/sharedStrings.xml'));
  const formats = readStyles(await read('xl/styles.xml'));

  const result = [];
  for (const sheet of sheets.slice(0, MAX_SHEETS)) {
    const xml = await read(targets[sheet.rel]);
    result.push({ name: sheet.name, ...readSheet(xml, { shared, formats, date1904 }) });
  }
  if (!result.length) throw new Error('tidak ada sheet');
  return result;
}

function readSharedStrings(xml) {
  const strings = [];
  let current = null;
  let inText = false;
  let phonetic = false;
  if (xml) {
    parseXml(xml, {
      open(tag) {
        if (tag === 'si') current = '';
        if (tag === 'rPh') phonetic = true;
        if (tag === 't') inText = !phonetic;
      },
      text(value) {
        if (inText) current += value;
      },
      close(tag) {
        if (tag === 't') inText = false;
        if (tag === 'rPh') phonetic = false;
        if (tag === 'si') strings.push(current);
      },
    });
  }
  return strings;
}

/** Kode format angka untuk tiap gaya sel. */
function readStyles(xml) {
  const builtin = {
    1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%',
    14: 'dd/mm/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm', 19: 'h:mm', 20: 'h:mm', 21: 'h:mm', 22: 'dd/mm/yyyy h:mm',
    37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 42: '#,##0', 44: '#,##0.00', 45: 'mm:ss', 46: 'h:mm', 47: 'mm:ss',
  };
  const custom = {};
  const styles = [];
  let inCellXfs = false;
  if (xml) {
    parseXml(xml, {
      open(tag, attr) {
        if (tag === 'numFmt') custom[attr.numFmtId] = attr.formatCode;
        if (tag === 'cellXfs') inCellXfs = true;
        if (tag === 'xf' && inCellXfs) styles.push(attr.numFmtId ?? '0');
      },
      close(tag) {
        if (tag === 'cellXfs') inCellXfs = false;
      },
    });
  }
  return styles.map((id) => custom[id] ?? builtin[id] ?? '');
}

function formatNumber(value, code, date1904) {
  const section = code.split(';')[0];
  const bare = section.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');

  if (/[dmyhs]/i.test(bare)) {
    const date = new Date(Math.round((value + (date1904 ? 1462 : 0) - 25569) * 86400000));
    if (Number.isNaN(date.getTime())) return String(value);
    const day = /[dy]/i.test(bare) ? { day: 'numeric', month: 'short', year: 'numeric' } : {};
    const time = /[hs]/i.test(bare) ? { hour: '2-digit', minute: '2-digit' } : {};
    const options = { ...day, ...time };
    return new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', ...(Object.keys(options).length ? options : { month: 'long', year: 'numeric' }) }).format(date);
  }

  const percent = bare.includes('%');
  const grouped = /#,#|0,0|,##/.test(bare);
  if (!percent && !grouped && !/0/.test(bare)) {
    // Format "General": tampilkan apa adanya, hanya koma desimalnya diganti.
    return String(Number(value.toPrecision(12))).replace('.', ',');
  }
  const decimals = (bare.split('.')[1]?.match(/^0*/)[0].length) ?? 0;
  const number = Math.abs(percent ? value * 100 : value).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: grouped,
  });
  const symbol = /Rp/.test(section) ? 'Rp' : section.match(/\[\$([^\]-]+)/)?.[1] ?? (section.replace(/\[[^\]]*\]/g, '').includes('$') ? '$' : '');
  return `${value < 0 ? '-' : ''}${symbol}${number}${percent ? '%' : ''}`;
}

const columnIndex = (ref) => [...ref.match(/^[A-Z]*/)[0]].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0) - 1;

function readSheet(xml, { shared, formats, date1904 }) {
  const rows = [];
  let truncated = false;
  let rowIndex = -1;
  let column = -1;
  let cell = null;
  let target = null; // bagian sel yang sedang dibaca: v, f, atau t

  const finish = () => {
    const { type, style, v, f, t } = cell;
    if (type === 's') return shared[Number(v)] ?? '';
    if (type === 'inlineStr') return t;
    if (type === 'str' || type === 'e') return v;
    if (type === 'b') return v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
    // Excel belum tentu menyimpan hasil hitungan; kalau kosong, tampilkan rumusnya.
    if (v === '') return f === null ? '' : { f: f ? `=${f}` : '(rumus)' };
    return { n: formatNumber(Number(v), formats[style] ?? '', date1904) };
  };

  parseXml(xml, {
    open(tag, attr) {
      if (tag === 'row') {
        rowIndex = attr.r ? Number(attr.r) - 1 : rowIndex + 1;
        column = -1;
        if (rowIndex >= MAX_ROWS) {
          truncated = true;
          throw STOP;
        }
      } else if (tag === 'c') {
        column = attr.r ? columnIndex(attr.r) : column + 1;
        cell = { type: attr.t ?? 'n', style: Number(attr.s ?? 0), v: '', f: null, t: '' };
      } else if (cell && (tag === 'v' || tag === 't')) target = tag;
      else if (cell && tag === 'f') {
        target = 'f';
        cell.f = '';
      }
    },
    text(value) {
      if (cell && target) cell[target] += value;
    },
    close(tag) {
      if (tag === 'v' || tag === 'f' || tag === 't') target = null;
      if (tag !== 'c' || !cell) return;
      const value = finish();
      cell = null;
      if (value === '') return;
      if (column >= MAX_COLS) {
        truncated = true;
        return;
      }
      while (rows.length <= rowIndex) rows.push([]);
      const row = rows[rowIndex];
      while (row.length < column) row.push('');
      row[column] = value;
    },
  });
  return { rows, truncated };
}
