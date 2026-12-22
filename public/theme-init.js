// Dijalankan sebelum halaman digambar supaya tema tidak berkedip.
(() => {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const read = () => {
    try {
      return localStorage.getItem('theme') || 'auto';
    } catch {
      return 'auto';
    }
  };
  let choice = read();
  const apply = () => {
    const dark = choice === 'dark' || (choice === 'auto' && media.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#ffffff');
  };
  media.addEventListener('change', apply);
  window.appTheme = {
    get: () => choice,
    set(value) {
      choice = value;
      try {
        localStorage.setItem('theme', value);
      } catch {
        // mode privat: tema berlaku sampai halaman ditutup
      }
      apply();
    },
  };
  apply();
})();
