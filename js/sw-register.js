// Offline-Cache / schneller Start (Ausschalten: Seite mit ?nosw=1 oeffnen)
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  if (/[?&]nosw=1/.test(location.search)) {
    navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister()));
    if (window.caches) caches.keys().then(ks => ks.forEach(k => caches.delete(k)));
  } else {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
}
