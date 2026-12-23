// Mode tutup (CLOSE=true di .env): semua halaman diganti satu tampilan dan API ditolak.
const PAGE = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Tutup</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column;
    align-items: center; justify-content: center; font-family: system-ui, sans-serif; }
  .mark { font-size: 9rem; font-weight: 700; line-height: 1; }
  p { margin: 1rem 0 0; font-size: 1.5rem; }
</style>
</head>
<body>
<div class="mark">!</div>
<p>tutup</p>
</body>
</html>`;

export function closedPage(req, res) {
  res.set('Cache-Control', 'no-store');
  if (req.path === '/api' || req.path.startsWith('/api/')) return res.status(503).json({ error: 'tutup' });
  // Halaman ini memakai <style> sendiri, jadi CSP-nya berbeda dari aplikasi.
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
  res.type('html').send(PAGE);
}
