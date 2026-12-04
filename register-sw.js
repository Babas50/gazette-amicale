// Rend l'appli installable et utilisable hors connexion (sauf l'IA)
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
