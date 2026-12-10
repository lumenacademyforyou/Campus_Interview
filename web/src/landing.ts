import './index.css';

// The landing page is plain HTML: this wires its theme switch and the scroll reveal.
const KEY = 'scored-theme';
const btn = document.getElementById('theme');
const sync = () => {
  const dark = document.documentElement.dataset.theme === 'dark';
  if (btn) btn.firstElementChild!.textContent = dark ? 'light_mode' : 'dark_mode';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#081a36' : '#fcf7ec');
};
btn?.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem(KEY, next);
  document.documentElement.dataset.theme = next;
  sync();
});
sync();

const reveal = document.querySelectorAll<HTMLElement>('[data-reveal]');
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  reveal.forEach((el, i) => { el.style.opacity = '0'; el.style.animationDelay = `${(i % 4) * 70}ms`; });
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target as HTMLElement;
      el.style.opacity = '';
      el.classList.add('animate-fade-up');
      io.unobserve(el);
    }
  }, { threshold: 0.15 });
  reveal.forEach((el) => io.observe(el));
}
