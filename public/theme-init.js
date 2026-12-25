// Script bloquant chargé dans le <head> : il s'exécute avant le premier rendu.
// Il évite deux flashs : le thème épinglé, et l'en-tête « visiteur » pour une personne connectée.
(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem('feuillet-theme');
    if (theme === 'light' || theme === 'dark') {
      root.dataset.theme = theme;
      var meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.content = theme;
    }
    // Simple indice d'affichage : aucun droit n'en dépend, la base reste seule juge.
    if (localStorage.getItem('feuillet-session')) root.dataset.session = 'on';
  } catch (error) {
    // Stockage bloqué par le navigateur : on garde le thème du système.
  }
})();
