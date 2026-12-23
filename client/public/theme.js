/* Runs before the first paint so a dark-mode user never sees a white flash. A file, because the content policy bans inline scripts. */
(function () {
  try {
    var t = localStorage.getItem('rf.theme') || 'system';
    var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch (e) { document.documentElement.dataset.theme = 'light'; }
})();
