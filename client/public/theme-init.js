try {
  var m = localStorage.getItem('cly_theme_mode');
  var d =
    m === 'dark' ||
    ((!m || m === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', d);
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
  document.documentElement.style.colorScheme = d ? 'dark' : 'light';
} catch (e) {}
