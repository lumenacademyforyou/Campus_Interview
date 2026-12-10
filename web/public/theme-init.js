// Apply the saved theme before the first paint (see src/ui/theme.ts). A file, not an inline script, so the
// Content-Security-Policy can allow our own scripts only.
(function () {
  var c = 'system';
  try { c = localStorage.getItem('scored-theme') || 'system'; } catch (e) {}
  var d = c === 'dark' || (c === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
  var m = document.querySelector('meta[name="theme-color"]');
  if (d && m) m.setAttribute('content', '#081a36');
})();
