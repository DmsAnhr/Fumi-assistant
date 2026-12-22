// Gerakan sentuh: tanpa zoom, halaman tidak ikut tergeser, dan geser untuk buka/tutup daftar chat.

const narrow = window.matchMedia('(max-width: 859px)');
const LONG_PRESS = 400; // ms; setelah ini geseran dianggap memilih teks

/** Adakah elemen (dari target ke atas) yang bisa digulir ke arah geseran? */
function canScroll(target, horizontal, delta, strict) {
  for (let node = target; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (!/(auto|scroll)/.test(horizontal ? style.overflowX : style.overflowY)) continue;
    const room = horizontal ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight;
    if (room <= 1) continue;
    if (!strict) return true;
    const position = horizontal ? node.scrollLeft : node.scrollTop;
    if (delta > 0 ? position > 0 : position < room - 1) return true;
  }
  return false;
}

export function initGestures({ app, sidebar, scrim, openSidebar, closeSidebar }) {
  // Safari iPhone mengabaikan "user-scalable=no", jadi cubit untuk zoom ditolak di sini juga.
  for (const type of ['gesturestart', 'gesturechange']) {
    document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
  }

  let touch = null;

  const canDrag = (target, dx) =>
    narrow.matches &&
    !app.hidden &&
    !document.querySelector('dialog[open]') &&
    !target.closest('textarea, input') &&
    !canScroll(target, true, dx, false) && // tabel dan kode yang lebar tetap bisa digeser
    getSelection().isCollapsed &&
    (app.classList.contains('sidebar-open') ? dx < 0 : dx > 0);

  const place = (x) => {
    sidebar.style.transform = `translateX(${x - touch.width}px)`;
    scrim.style.opacity = String(x / touch.width);
  };

  document.addEventListener(
    'touchstart',
    (event) => {
      if (touch?.drawer) finish(); // jari kedua saat sedang menarik
      const point = event.touches[0];
      touch =
        event.touches.length === 1
          ? { x: point.clientX, y: point.clientY, time: event.timeStamp, target: event.target, decided: false, drawer: false, block: false }
          : null;
    },
    { passive: true },
  );

  document.addEventListener(
    'touchmove',
    (event) => {
      if (event.touches.length > 1) {
        if (event.cancelable) event.preventDefault();
        return;
      }
      if (!touch) return;
      const point = event.touches[0];
      const dx = point.clientX - touch.x;
      const dy = point.clientY - touch.y;

      if (!touch.decided) {
        if (!dx && !dy) return;
        touch.decided = true;
        if (event.timeStamp - touch.time > LONG_PRESS) return;
        const horizontal = Math.abs(dx) > Math.abs(dy);
        if (horizontal && canDrag(touch.target, dx)) {
          touch.drawer = true;
          touch.width = sidebar.offsetWidth;
          touch.from = app.classList.contains('sidebar-open') ? touch.width : 0;
          touch.position = touch.from;
          touch.speed = 0;
          touch.last = { x: point.clientX, time: event.timeStamp };
          document.activeElement?.blur?.(); // tutup keyboard
          app.classList.add('dragging');
        } else {
          // Saat keyboard terbuka, ujung guliran juga ditahan supaya halaman tidak ikut bergeser.
          const typing = document.documentElement.classList.contains('typing');
          // Arah kedua ikut dicek: gerakan pertama jari sering agak miring.
          const can = (axis, delta) => delta !== 0 && canScroll(touch.target, axis, delta, typing);
          touch.block = !can(true, dx) && !can(false, dy);
        }
      }

      if (touch.drawer) {
        const elapsed = event.timeStamp - touch.last.time;
        if (elapsed > 0) touch.speed = (point.clientX - touch.last.x) / elapsed;
        touch.last = { x: point.clientX, time: event.timeStamp };
        touch.position = Math.max(0, Math.min(touch.width, touch.from + dx));
        place(touch.position);
      }
      if ((touch.drawer || touch.block) && event.cancelable) event.preventDefault();
    },
    { passive: false },
  );

  function finish(event) {
    if (!touch?.drawer) return void (touch = null);
    // Kibasan cepat menentukan arah; kalau pelan, lihat posisinya.
    const flick = event && event.timeStamp - touch.last.time < 80 && Math.abs(touch.speed) > 0.35;
    const open = flick ? touch.speed > 0 : touch.position > touch.width / 2;
    app.classList.remove('dragging');
    sidebar.style.transform = '';
    scrim.style.opacity = '';
    touch = null;
    if (open) openSidebar();
    else closeSidebar();
  }

  document.addEventListener('touchend', finish, { passive: true });
  document.addEventListener('touchcancel', () => finish(), { passive: true });
}
