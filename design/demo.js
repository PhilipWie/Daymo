// Only makes these reference pages clickable. Do not copy into the app.
const $$ = (s) => [...document.querySelectorAll(s)];
$$('[data-set-view]').forEach((b) => b.addEventListener('click', () => {
  $$('[data-view]').forEach((v) => { v.hidden = v.dataset.view !== b.dataset.setView; });
}));
$$('[data-dismiss]').forEach((b) => b.addEventListener('click', () => {
  document.querySelector(`[data-item="${b.dataset.dismiss}"]`).hidden = true;
}));
$$('[data-theme-select]').forEach((s) => s.addEventListener('change', () => {
  const dark = s.value === 'dark' || (s.value === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}));
if (new URLSearchParams(location.search).get('theme') === 'dark') document.documentElement.dataset.theme = 'dark';
let left = 1116, running = true;
$$('[data-timer]').forEach((b) => b.addEventListener('click', () => {
  running = !running;
  $$('[data-timer-label]').forEach((l) => { l.textContent = running ? 'Pause' : 'Weiter'; });
}));
setInterval(() => {
  if (!running || left <= 0) return;
  left -= 1;
  const t = [left / 60, left % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
  $$('[data-clock]').forEach((c) => { c.textContent = t; });
}, 1000);
