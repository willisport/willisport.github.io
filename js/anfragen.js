/* Tab Anfragen: Nachrichten zum Training. Sie liegen als GitHub-Issues mit dem Label "anfrage" und sind oeffentlich.
   Gaeste sehen den Tab nicht (Wunsch von Willi, 03.12.2026). */

const REQ = { items: null, error: "", at: 0, busy: false, text: "", from: "", reply: {}, msg: {} };
const REQ_FRESH_MS = 5 * 60 * 1000;          // ohne Anmeldung erlaubt GitHub nur 60 Abfragen je Stunde
const REQ_MAX_CHARS = 1000;

/* ---------- laden ---------- */

async function reqGet(path) {
  const res = await fetch(ghApi(path), { headers: { Accept: "application/vnd.github+json" } });
  if (res.status === 403 || res.status === 429) throw new Error("GitHub macht gerade Pause (zu viele Abfragen). In einer Stunde geht es wieder.");
  if (!res.ok) throw new Error(`GitHub antwortet nicht richtig (${res.status}).`);
  return res.json();
}

async function loadRequests(force = false) {
  if (REQ.busy || (!force && REQ.items && Date.now() - REQ.at < REQ_FRESH_MS)) return;
  REQ.busy = true;
  paintRequests();
  try {
    const issues = (await reqGet("issues?labels=anfrage&state=all&per_page=20")).filter(i => !i.pull_request);
    // Antworten nur dort holen, wo es welche gibt
    const comments = await Promise.all(issues.map(i => (i.comments ? reqGet(`issues/${i.number}/comments`).catch(() => null) : [])));
    REQ.items = issues.map((i, n) => ({ ...reqParse(i), answers: comments[n] && comments[n].map(c => String(c.body || "")), missing: !comments[n] }));
    REQ.error = "";
    REQ.at = Date.now();
  } catch (err) {
    REQ.error = err instanceof TypeError ? "Keine Verbindung zu GitHub." : String(err.message || err);
  } finally {
    REQ.busy = false;
    paintRequests();
  }
}

const reqIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Issue -> { number, open, date, text, from } */
function reqParse(issue) {
  const body = String(issue.body || "").replace(/\r/g, "").trim(), who = /\n+Von: ([^\n]{1,40})$/.exec(body);
  const text = (who ? body.slice(0, who.index) : body).trim() || String(issue.title || "");
  return { number: Number(issue.number), open: issue.state === "open", date: reqIso(new Date(issue.created_at)), text, from: who ? who[1].trim() : "" };
}

/* ---------- Welcher Tag ist gemeint? ---------- */

/** Datum, Wochentag oder "morgen" aus dem Text, gerechnet ab dem Tag der Nachricht. null = nichts genannt */
function reqDay(text, sent) {
  const t = ` ${text.toLowerCase()} `, dm = /(?<!\d)(\d{1,2})\.\s?(\d{1,2})\.(?!\d*\s*uhr)(\s?20\d{2})?/.exec(t);
  if (dm && +dm[1] >= 1 && +dm[1] <= 31 && +dm[2] >= 1 && +dm[2] <= 12) {
    const at = (y) => `${y}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`, year = Number((dm[3] || "").trim()) || Number(sent.slice(0, 4));
    return !dm[3] && at(year) < sent ? at(year + 1) : at(year);
  }
  const wd = WD_NAMES.map((name, i) => ({ i, pos: t.search(new RegExp(`(?<![a-zäöüß])${name.toLowerCase()}`)) })).filter(x => x.pos >= 0).sort((a, b) => a.pos - b.pos)[0];
  if (wd) return isoAddDays(sent, (wd.i - WD_NAMES.indexOf(weekdayNameOf(sent)) + 7) % 7);
  if (/(?<![a-zäöüß])übermorgen(?![a-zäöüß])/.test(t)) return isoAddDays(sent, 2);
  if (/(?<![a-zäöüß])morgen(?![a-zäöüß])/.test(t) && !/guten morgen/.test(t)) return isoAddDays(sent, 1);
  return /(?<![a-zäöüß])heute(?![a-zäöüß])/.test(t) ? sent : null;
}

const reqWork = (day) => day.agenda.find(a => a.start && a.end && /^(arbeit|schule|termin)$/.test(a.kind));

/** Was an dem gemeinten Tag schon im Plan steht */
function reqDayHtml(iso) {
  const day = dayFor(iso), busy = day.agenda.filter(a => a.start && a.end).map(a => `${a.title} ${a.start}–${a.end}`).join(", ");
  const units = sortUnitsByTime(day.units).filter(u => (u.status || "planned") === "planned" && !isMorningUnit(u));
  return `
    <div class="rq-day">
      <div class="rq-day-head"><b>${escapeHtml(fmtDateLong(iso).replace(/ \d{4}$/, ""))}</b><span>${escapeHtml(busy || "keine Schicht, kein Termin")}</span></div>
      ${units.map(u => `
        <div class="rq-unit"><span class="rq-time">${escapeHtml(unitTimeInfo(u).time || "offen")}</span><span class="rq-name">${escapeHtml(unitTitle(u))}</span>
          <button type="button" class="btn-act" data-unit-act="move" data-date="${iso}" data-key="${escapeHtml(unitKey(u))}">Verschieben</button></div>`).join("") || `<p class="card-note">Kein Training geplant.</p>`}
    </div>`;
}

/* ---------- zeichnen ---------- */

function reqItemHtml(r) {
  const day = r.open ? reqDay(r.text, r.date) : null, show = day && day >= isoToday() && day <= isoAddDays(isoToday(), 60);
  const answers = (r.answers || []).map(a => `<div class="rq-answer"><b>Antwort</b>${escapeHtml(a)}</div>`).join("");
  return `
    <article class="rq-item" data-req="${r.number}">
      <div class="rq-meta">${r.from ? `<b>${escapeHtml(r.from)}</b>` : ""}<span>${fmtDateShort(r.date)}</span>${r.open ? "" : `<span class="rq-done">${icon("check", 14)}erledigt</span>`}</div>
      <p class="rq-text">${escapeHtml(r.text)}</p>
      ${answers}${r.missing ? `<p class="card-note">Die Antwort lässt sich gerade nicht laden.</p>` : ""}
      ${show ? reqDayHtml(day) : ""}
      ${r.open ? reqReplyHtml(r, show ? day : null) : ""}
    </article>`;
}

function reqReplyHtml(r, day) {
  if (!getAdminKey()) return "";                              // der Hinweis steht einmal ueber der Liste
  const work = day && reqWork(dayFor(day)), quick = ["Passt, ich bin dabei!", work && work.kind === "arbeit" ? "Da arbeite ich leider." : "Da kann ich leider nicht.", "Geht es auch an einem anderen Tag?"];
  return `
    <div class="rq-quick">${quick.map(q => `<button type="button" class="btn-act" data-req-quick="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join("")}</div>
    <div class="rq-send">
      <input type="text" class="text-input" data-req-reply="${r.number}" maxlength="${REQ_MAX_CHARS}" placeholder="Deine Antwort" aria-label="Deine Antwort" value="${escapeHtml(REQ.reply[r.number] || "")}" />
      <button type="button" class="btn-act is-primary" data-req-act="reply">Senden</button>
    </div>${reqMsgHtml(r.number)}`;
}

const reqMsgHtml = (where) => { const m = REQ.msg[where]; return `<p class="rq-msg${m ? ` is-${m.kind}` : ""}" data-req-msg="${where}" role="status">${m ? escapeHtml(m.text) : ""}</p>`; };
function reqMsg(where, text, kind = "info") {
  REQ.msg[where] = { text, kind };
  const el = document.querySelector(`#tab-planaenderungen [data-req-msg="${where}"]`);
  if (el) { el.textContent = text; el.className = `rq-msg is-${kind}`; }
}

function reqFormHtml() {
  return `
    <label class="field-label" for="req-text">Deine Nachricht</label>
    <textarea id="req-text" class="note-box" maxlength="${REQ_MAX_CHARS}" placeholder="z. B. Laufen wir Donnerstag um 12 Uhr zusammen?">${escapeHtml(REQ.text)}</textarea>
    <label class="field-label" for="req-from">Von wem (freiwillig)</label>
    <input type="text" id="req-from" class="text-input" maxlength="40" autocomplete="off" value="${escapeHtml(REQ.from)}" />
    <p class="card-note">Nachricht und Antwort sind öffentlich zu sehen. Bitte nichts Privates schreiben.</p>
    <button type="button" class="btn-big is-primary" data-req-act="send">Senden</button>${reqMsgHtml("form")}`;
}

function reqListHtml() {
  if (!REQ.items) return `<p class="card-note">${REQ.error ? escapeHtml(REQ.error) : "Lädt …"}</p>`;
  const open = REQ.items.filter(r => r.open), done = REQ.items.filter(r => !r.open), error = REQ.error ? `<p class="card-note">${escapeHtml(REQ.error)}</p>` : "";
  const doneHtml = done.length ? `
    <details class="rq-old"${REQ.showOld ? " open" : ""}><summary>${icon("check", 18)}Erledigt (${done.length})${icon("down", 18)}</summary>${done.map(reqItemHtml).join("")}</details>` : "";
  const noKey = open.length && !getAdminKey() ? `<div class="rq-nokey"><span>Zum Antworten brauchst du einmal deinen Freischalt-Code.</span><button type="button" class="btn-act" data-req-act="logins">Code eintragen</button></div>` : "";
  return error + noKey + (open.length ? open.map(reqItemHtml).join("") : `<p class="card-note">Gerade ist nichts offen.</p>`) + doneHtml;
}

function renderPlanaenderungen() {
  const panel = document.getElementById("tab-planaenderungen");
  if (!panel) return;
  if (typeof GITHUB_REPO === "undefined") { panel.innerHTML = `<div class="stack"><div class="card"><p class="card-note">Anfragen gibt es nur auf der Seite im Internet.</p></div></div>`; return; }
  const form = `<details class="card fold-card" id="req-form"${REQ.showForm ? " open" : ""}><summary class="card-head"><span class="card-title">Selbst etwas schreiben</span>${icon("down", 18)}</summary>${reqFormHtml()}</details>`;
  const list = `<section class="card"><div class="card-head"><h2 class="card-title">Nachrichten an dich</h2><button type="button" class="btn-act" data-req-act="reload">Neu laden</button></div><div id="req-list"></div></section>`;
  panel.innerHTML = widgetCols("planaenderungen", "wv-cols rq", [["list", "Nachrichten an dich", list]], [["form", "Selbst etwas schreiben", form]]);
  paintRequests();
  deferTabLoad("planaenderungen", () => loadRequests());      // erst beim Oeffnen des Tabs
}

function paintRequests() {
  const list = document.getElementById("req-list");
  if (!list) return;
  const active = document.activeElement, typing = active && active.dataset && active.dataset.reqReply && list.contains(active) ? { n: active.dataset.reqReply, at: active.selectionStart } : null;
  list.innerHTML = reqListHtml();
  const input = typing && list.querySelector(`[data-req-reply="${typing.n}"]`);
  if (input) { input.focus(); input.setSelectionRange(typing.at, typing.at); }
}

/* ---------- senden ---------- */

async function reqPost(payload) {
  const res = await fetch(HOSTED_SYNC_WORKER_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const result = await res.json().catch(() => ({}));
  if (!result.ok) throw new Error(result.error || `Der Server meldet einen Fehler (${res.status}).`);
}
const reqErrorText = (err) => (err instanceof TypeError ? "Keine Verbindung. Dein Text bleibt stehen, versuch es gleich nochmal." : `Das hat nicht geklappt: ${err.message || err}`);

async function sendRequest(btn) {
  const text = REQ.text.trim(), field = document.getElementById("req-from"), from = (field ? field.value : "").trim().replace(/\s+/g, " ");
  if (!text) { reqMsg("form", "Schreib erst etwas hinein.", "warn"); return; }
  btn.disabled = true;
  reqMsg("form", "Wird gesendet …");
  try {
    await reqPost({ action: "create-request", title: text.length > 60 ? `${text.slice(0, 57)}…` : text, body: from ? `${text}\n\nVon: ${from}` : text });
    REQ.text = "";
    const box = document.getElementById("req-text");
    if (box) box.value = "";
    reqMsg("form", "Gesendet.", "ok");
    loadRequests(true);
  } catch (err) {
    reqMsg("form", reqErrorText(err), "warn");
  } finally {
    btn.disabled = false;
  }
}

async function sendReply(btn, number) {
  const text = (REQ.reply[number] || "").trim();
  if (!text) { reqMsg(number, "Tipp eine Antwort an oder schreib selbst eine.", "warn"); return; }
  btn.disabled = true;
  reqMsg(number, "Wird gesendet …");
  try {
    await reqPost({ action: "reply-request", issueNumber: number, replyText: text, adminKey: getAdminKey() });
    delete REQ.reply[number];
    delete REQ.msg[number];
    const item = (REQ.items || []).find(r => r.number === number);
    if (item) { item.open = false; item.answers = [...(item.answers || []), text]; REQ.showOld = true; }      // sofort zeigen, GitHub braucht einen Moment
    paintRequests();
    toast({ kind: "ok", title: "Antwort gesendet", text: "Die Nachricht ist erledigt." });
  } catch (err) {
    reqMsg(number, reqErrorText(err), "warn");
    btn.disabled = false;
  }
}

document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.id === "req-text") REQ.text = el.value;
  else if (el.id === "req-from") REQ.from = el.value;
  else if (el.dataset && el.dataset.reqReply) REQ.reply[el.dataset.reqReply] = el.value;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.reqReply) { e.preventDefault(); const b = e.target.parentElement.querySelector('[data-req-act="reply"]'); if (b && !b.disabled) b.click(); }
});
document.addEventListener("toggle", (e) => {
  if (e.target.id === "req-form") REQ.showForm = e.target.open;
  else if (e.target.classList && e.target.classList.contains("rq-old")) REQ.showOld = e.target.open;
}, true);
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-req-act], [data-req-quick]");
  if (!b) return;
  const item = b.closest("[data-req]"), number = item ? Number(item.dataset.req) : 0;
  if (b.dataset.reqQuick) {
    const input = item.querySelector("[data-req-reply]");
    REQ.reply[number] = input.value = b.dataset.reqQuick;
    input.focus();
    return;
  }
  ({ reload: () => loadRequests(true), logins: () => openTab("logins"), send: () => sendRequest(b), reply: () => sendReply(b, number) })[b.dataset.reqAct]();
});
