// İlk boyamadan önce temayı koy (src/theme.ts ile aynı kural), koyu temada beyaz ekran parlamasın
(function () {
  var t = null;
  try { t = localStorage.getItem('tema'); } catch (e) {}
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
})();
