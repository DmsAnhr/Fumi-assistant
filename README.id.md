<p align="center">
  <img src="docs/icon.png" width="128" alt="Ikon Fumi">
</p>

<h1 align="center">Fumi</h1>

<p align="center">
  Asisten chat pribadi untuk file Word, Excel, dan PDF, dibangun di atas Claude API.<br>
  Kirim file dari HP, ceritakan maunya apa, unduh hasilnya.
</p>

<p align="center">
  <img alt="Node.js 22.13+" src="https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=nodedotjs&logoColor=white">
  <img alt="Claude API" src="https://img.shields.io/badge/built%20on-Claude%20API-d97757?logo=anthropic&logoColor=white">
  <img alt="Ramah HP" src="https://img.shields.io/badge/made%20for-iPhone%20home%20screen-black?logo=apple">
  <img alt="Lisensi" src="https://img.shields.io/badge/license-MIT-blue">
</p>

<p align="center">
  <a href="README.md">English</a> · Bahasa Indonesia
</p>

<p align="center">
  <img src="docs/screenshots/pin.png" width="24%" alt="Layar PIN">
  <img src="docs/screenshots/chat.png" width="24%" alt="Chat berisi file Excel dan hasilnya">
  <img src="docs/screenshots/preview.png" width="24%" alt="Pratinjau spreadsheet">
  <img src="docs/screenshots/chat-dark.png" width="24%" alt="Chat mode gelap">
</p>
<p align="center">
  <img src="docs/screenshots/desktop.png" width="98%" alt="Tampilan desktop dengan daftar chat">
</p>
<p align="center"><sub>Screenshot memakai data karangan dan jawaban yang sudah disiapkan.</sub></p>

## Kenapa dibuat

Aku ingin asisten dokumen yang bisa dipakai dari HP oleh orang yang tidak pernah menyentuh terminal: kirim spreadsheet, ceritakan masalahnya, terima file yang sudah beres. Fumi jalan dengan API key sendiri, jadi tidak perlu berbagi akun atau langganan tambahan, dan ada batas biaya bulanannya.

Bentuknya web app kecil yang dijalankan sendiri: satu server Node.js, HTML/CSS/JavaScript polos di browser, dan file JSON untuk penyimpanan. Tanpa database, tanpa framework, tanpa proses build.

## Fitur

**Chat dengan file**

- Lampirkan Excel, Word, PDF, CSV, teks, atau foto tabel (maksimal 5 file per pesan, bawaan 20 MB per file).
- Claude mengolahnya dengan [Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) di sandbox eksekusi kode. File hasil muncul sebagai tombol unduh.
- Jawaban muncul bertahap dan bisa dihentikan. Prosesnya tetap jalan walau kamu pindah aplikasi atau mengunci HP.

**Cari dan pakai ulang file**

- Pratinjau gambar, PDF, Excel, Word, CSV, dan teks langsung di aplikasi.
- Satu daftar semua file, untuk chat ini atau semua chat.
- Sebut file lama dengan `@` untuk dipakai lagi, termasuk dari chat lain.

**Dibuat untuk HP**

- Layar PIN ala iPhone, 4 atau 6 angka.
- Tema terang, gelap, dan otomatis.
- Bisa dipasang di layar utama. Geser ke kanan untuk daftar chat, ketuk pratinjau untuk memperbesar.
- Di laptop juga enak: `Enter` mengirim, `Shift` + `Enter` baris baru.

**Biaya terjaga**

- Batas bulanan (bawaan US$5). Kalau perkiraan pemakaian sudah mencapainya, pesan baru ditolak.
- Pemakaian bulan ini terlihat di Pengaturan.

## Pasang

Butuh [Node.js](https://nodejs.org) 22.13 atau lebih baru dan API key dari [Claude Console](https://platform.claude.com) yang ada kreditnya. Jalan di macOS dan Linux; Windows belum dicoba.

```bash
git clone https://github.com/<your-username>/fumi.git
cd fumi
npm install
cp -n .env.example .env
```

Buka `.env`, isi `ANTHROPIC_API_KEY` dan `APP_PIN`, lalu:

```bash
npm start
```

Buka http://127.0.0.1:3000 dan masukkan PIN.

> Saran: buat **workspace** khusus untuk Fumi di Claude Console, pasang spend limit di sana, lalu buat API key di workspace itu. Batas di dalam aplikasi hanya perkiraan dari jumlah token; pengaman utamanya tetap limit di Console.

## Dipakai di HP

### Satu Wi-Fi

1. Di `.env`, ubah `HOST=0.0.0.0` lalu jalankan ulang.
2. Cek alamat IP komputer (di Mac: `ipconfig getifaddr en0`).
3. Di HP buka `http://<alamat-ip>:3000`.

Komputernya harus tetap menyala dan tidak tidur. Sambungan ini belum HTTPS, jadi PIN terkirim tanpa enkripsi: pakai di jaringan yang kamu percaya.

### Dari mana saja (VPS)

Salin proyek ke server (tanpa `node_modules` dan `data`), jalankan `npm install`, isi `.env` (biarkan `HOST=127.0.0.1`), jaga tetap jalan dengan `pm2` atau systemd, lalu pasang Nginx di depannya. Contoh konfigurasinya ada di [README bahasa Inggris](README.md#from-anywhere-vps). Untuk alamat publik, pakai PIN 6 angka.

### Pasang di layar utama

Di Safari, ketuk **Bagikan** → **Add to Home Screen**.

## Pengaturan

Semua ada di `.env`. Jalankan ulang setelah mengubah.

| Nama | Bawaan | Fungsi |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | wajib | API key dari Claude Console |
| `APP_PIN` | wajib | 4 atau 6 angka |
| `CLOSE` | `false` | `true` menutup aplikasi: hanya tampil "!" dan "tutup", dan API ditolak |
| `MODEL` | `claude-sonnet-5-6` | `claude-haiku-5-5` jauh lebih murah, `claude-opus-5-6` lebih teliti tapi lebih mahal |
| `EFFORT` | kosong | `low`, `medium`, atau `high` |
| `MONTHLY_BUDGET_USD` | `5` | Batas perkiraan biaya per bulan, `0` = tanpa batas |
| `MAX_UPLOAD_MB` | `20` | Ukuran maksimal per file |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | Alamat server |
| `TIMEZONE` | `Asia/Jakarta` | Untuk tanggal hari ini dan pergantian bulan |

Tarif untuk perkiraan biaya ada di [`server/pricing.js`](server/pricing.js), dicatat 22 Desember 2026. Perbarui kalau harga berubah.

Untuk mengubah cara Fumi menjawab (gaya bahasa, format surat, kebiasaan di spreadsheet), edit [`instructions.md`](instructions.md). Berlaku mulai pesan berikutnya.

## Privasi dan keamanan

- **Server sendiri, data sendiri.** Chat, file, dan catatan biaya tersimpan di `data/`. Untuk backup, salin folder itu.
- **File dikirim ke Anthropic** lewat Files API supaya bisa diolah. Menghapus chat ikut menghapus filenya di sana.
- **Pengelola server bisa membaca semua isi** `data/`. Beri tahu penggunanya.
- **API key tidak pernah keluar dari server.**
- **Penguncian PIN.** Setelah 5 kali salah, layar terkunci 1 menit, lalu 5, 15, 15, dan seterusnya 60 menit. Sesi berlaku 30 hari, dan mengganti PIN mengeluarkan semua perangkat.

Fumi dirancang untuk **satu pengguna**. Semua yang tahu PIN berbagi chat yang sama. Penguncian juga berlaku bersama, jadi orang yang iseng menebak dari internet bisa membuatmu ikut terkunci (buka dengan menghapus `data/lock.json`).

## Batasan

- Pratinjau disederhanakan. Warna, gabungan sel, dan grafik Excel tidak tampil; Excel dibatasi 200 baris dan 30 kolom per sheet, PDF 15 halaman; `.xls` lama tidak bisa dipratinjau. Unduh filenya untuk melihat yang persis.
- Rumus yang belum pernah dihitung tampil sebagai rumusnya.

## Disclaimer

Fumi adalah proyek independen, tidak berafiliasi dengan dan tidak didukung oleh Anthropic maupun Apple. Claude adalah merek dagang Anthropic.

## Lisensi

[MIT](LICENSE)
