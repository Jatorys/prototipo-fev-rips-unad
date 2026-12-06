document.addEventListener('DOMContentLoaded', function () {
  const toggle = document.getElementById('fl-menu-toggle');
  const sidebar = document.getElementById('sidebar');
  if (!toggle || !sidebar) return;
  const mobile = window.matchMedia('(max-width: 991px)');
  const backdrop = document.querySelector('.fl-backdrop');
  const main = document.querySelector('.fl-main');
  const close = sidebar.querySelector('.fl-menu-close');
  try { document.body.classList.toggle('sidebar-collapsed', sessionStorage.getItem('fevripsunad.menu.collapsed') === '1'); } catch (_) {}
  function sync() {
    const open = mobile.matches ? document.body.classList.contains('menu-open') : !document.body.classList.contains('sidebar-collapsed');
    toggle.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !(mobile.matches && open);
    main.inert = mobile.matches && open;
    sidebar.inert = !open;
  }
  function closeMobile() {
    document.body.classList.remove('menu-open');
    sync();
    toggle.focus();
  }
  toggle.addEventListener('click', function () {
    if (mobile.matches) {
      document.body.classList.toggle('menu-open');
      sync();
      if (document.body.classList.contains('menu-open')) close.focus();
    } else {
      const collapsed = document.body.classList.toggle('sidebar-collapsed');
      try { sessionStorage.setItem('fevripsunad.menu.collapsed', collapsed ? '1' : '0'); } catch (_) {}
      sync();
    }
  });
  close.addEventListener('click', closeMobile);
  backdrop.addEventListener('click', closeMobile);
  document.addEventListener('keydown', function (event) {
    if (!mobile.matches || !document.body.classList.contains('menu-open')) return;
    if (event.key === 'Escape') closeMobile();
    if (event.key === 'Tab') {
      const elements = Array.from(sidebar.querySelectorAll('a[href],button')).filter(el => el.getClientRects().length);
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  mobile.addEventListener('change', function () { document.body.classList.remove('menu-open'); sync(); });
  sync();
});
