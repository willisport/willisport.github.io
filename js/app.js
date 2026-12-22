/* Aus den geladenen Daten und den eigenen Eingaben den Stand fuer die Seite bauen und zeichnen.
   PRISTINE_DATA = so, wie der Sync sie geliefert hat; APP_DATA = heute, mit allen Verschiebungen, Haken und Uhrzeiten. */

let PRISTINE_DATA = null;
let RENDERED_DAY = "";

function renderAll(freshData) {
  if (freshData) PRISTINE_DATA = freshData;
  if (!PRISTINE_DATA) return;
  WEEK_CACHE = {};
  RENDERED_DAY = isoToday();
  const data = rollToToday(structuredClone(PRISTINE_DATA));
  prepareDays(data.week.days, data.week.startDate);
  const today = data.week.days.find(d => d.date === data.today.date);
  if (today) data.today.units = today.units; else prepareDays([data.today], "");
  data.today.note = noteFor(data.today.date);
  applyDeload(data);
  APP_DATA = data;
  SYNC_UI.iso = data.syncedAt || null;
  markAllTabsStale();
  renderTab(ACTIVE_TAB);
  updateSyncChip();
  document.dispatchEvent(new CustomEvent("willi:render"));
}

document.addEventListener("DOMContentLoaded", () => { renderNav(); bootApp(); });
