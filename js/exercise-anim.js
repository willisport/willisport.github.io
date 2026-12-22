/* ---------------------------------------------------------------------------
   Übungs-Animationen, Teil 1: Figur, Zeitablauf, Antippen.
   Die Übungen selbst stehen in js/exercise-anim-lib.js.

   Die Figur ist ein kleines 3D-Skelett in Zentimetern: x = Blickrichtung, y = nach oben,
   z = rechte Körperseite. Eine "Kamera" zeichnet sie von der Seite, von vorn oder schräg.
   Arme und Beine behalten dabei immer ihre Länge, Gelenke knicken nur in die gewählte Richtung.
   --------------------------------------------------------------------------- */

(function () {
  "use strict";

  /* ------------------------------------------------------------------ Rechnen */

  const f1 = (n) => String(Math.round(n * 10) / 10);
  const rad = (deg) => (deg * Math.PI) / 180;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dotp = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const unit = (a) => mul(a, 1 / (len(a) || 1));

  /** Zwischenwert für Zahlen, Listen und Objekte (Posen). */
  function mix(a, b, k) {
    if (typeof a === "number") return a + ((typeof b === "number" ? b : a) - a) * k;
    if (Array.isArray(a)) return a.map((v, i) => mix(v, b[i], k));
    if (a && typeof a === "object") {
      const o = {};
      Object.keys(a).forEach(q => { o[q] = b && q in b ? mix(a[q], b[q], k) : a[q]; });
      return o;
    }
    return a;
  }

  /** Pose Nummer k aus einer Liste, z. B. 1.5 = genau zwischen der zweiten und dritten. */
  function poseAt(list, k) {
    const i = Math.max(0, Math.min(list.length - 2, Math.floor(k)));
    return mix(list[i], list[i + 1], clamp01(k - i));
  }

  /* ------------------------------------------------------------------ Kamera + Szene */

  /** yaw: 0 = von der Seite (Blick nach rechts), 90 = von vorn, -90 = von hinten; pitch = Blick von oben; s = Bildpunkte je cm. */
  function camera(o) {
    const yw = rad(o.yaw === undefined ? 22 : o.yaw), pt = rad(o.pitch === undefined ? 8 : o.pitch), s = o.s || 1;
    const x0 = o.x === undefined ? 160 : o.x, y0 = o.y === undefined ? 204 : o.y;
    const cy = Math.cos(yw), sy = Math.sin(yw), cp = Math.cos(pt), sp = Math.sin(pt);
    const c = (p) => {
      const d = p[0] * sy + p[2] * cy;
      return [x0 + s * (p[0] * cy - p[2] * sy), y0 - s * (p[1] * cp - d * sp), d * cp + p[1] * sp];
    };
    c.s = s; c.sp = sp; c.y0 = y0; c.dir = [sy * cp, sp, cy * cp];         // dir = zum Betrachter
    return c;
  }

  const COL = {
    body: "var(--ice-300)", arm: "var(--sky-400)", load: "var(--amber)", prop: "var(--muted)", fill: "var(--surface-3)",
    bg: "var(--surface-2)", hint: "var(--teal)", mus: "var(--c-kraft)",
  };
  const col = (n) => COL[n] || n;
  const path = (qs, close) => "M" + qs.map(q => f1(q[0]) + " " + f1(q[1])).join("L") + (close ? "Z" : "");
  const ROUND = "stroke-linecap:round;stroke-linejoin:round";

  /** Zeichenliste: jedes Teil hat eine Tiefe und wird von hinten nach vorn gezeichnet. */
  function scene(view) {
    const cam = camera(view || {}), items = [];
    const sc = { cam, s: cam.s, body: null };
    const depth = (pts) => pts.reduce((m, p) => m + cam(p)[2], 0) / pts.length;
    sc.put = (d, svg) => { items.push([d, svg]); return sc; };

    /** Linie durch 3D-Punkte: w = Dicke in cm, c = Farbe, bias = weiter vorn (+) oder hinten (-). */
    sc.line = (pts, o = {}) => sc.put(depth(pts) + (o.bias || 0),
      `<path d="${path(pts.map(cam))}" style="fill:none;stroke:${col(o.c || "prop")};stroke-width:${f1((o.w || 2) * cam.s)};${ROUND}${o.dash ? ";stroke-dasharray:" + o.dash : ""}${o.op ? ";opacity:" + o.op : ""}"/>`);

    /** Fläche durch 3D-Punkte. */
    sc.face = (pts, o = {}) => sc.put(depth(pts) + (o.bias || 0),
      `<path d="${path(pts.map(cam), true)}" style="fill:${col(o.fill || "fill")}${o.fop ? ";fill-opacity:" + o.fop : ""};stroke:${col(o.c || "prop")};stroke-width:${o.w || 1.5};stroke-linejoin:round"/>`);

    /** Runder Ball. */
    sc.ball = (p, r, o = {}) => {
      const q = cam(p);
      return sc.put(q[2] + (o.bias || 0), `<circle cx="${f1(q[0])}" cy="${f1(q[1])}" r="${f1(r * cam.s)}" style="fill:${col(o.fill || "load")};stroke:${COL.bg};stroke-width:1.5"/>`);
    };

    /** Scheibe (Hantelscheibe, Schwungrad): Mitte p, Achse n, Radius r. */
    sc.disc = (p, n, r, o = {}) => {
      n = unit(n);
      const a = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : unit([-n[2], 0, n[0]]);
      const b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
      const pts = [];
      for (let i = 0; i < 28; i++) { const t = (i / 28) * 2 * Math.PI; pts.push(add(p, add(mul(a, r * Math.cos(t)), mul(b, r * Math.sin(t))))); }
      return sc.face(pts, o);
    };

    /** Quader (Bank, Box, Stufe): nur die drei sichtbaren Seiten. */
    sc.box = (x0, x1, y0, y1, z0, z1, o = {}) => {
      const sides = [
        [[1, 0, 0], [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]]], [[-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]],
        [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]], [[0, 0, -1], [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]]],
        [[0, 1, 0], [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]],
      ].filter(q => dotp(q[0], cam.dir) > 0.02);
      return sc.put(depth([[x0, y0, z0], [x1, y1, z1]]) + (o.bias || 0),
        `<g style="stroke:${COL.prop};stroke-width:1.4;stroke-linejoin:round">${sides.map(q => {
          const d = path(q[1].map(cam), true);
          return `<path d="${d}" style="fill:${COL.bg}"/><path d="${d}" style="fill:${COL.fill};fill-opacity:${q[0][1] ? 1 : q[0][2] ? 0.7 : 0.45}"/>`;
        }).join("")}</g>`);
    };

    /** Boden als ruhiger Streifen. */
    sc.floor = (half = 55) => {
      const a = cam.y0 - half * cam.sp * cam.s, b = Math.min(224, cam.y0 + half * cam.sp * cam.s);
      return sc.put(-9999, `<rect x="0" y="${f1(a)}" width="320" height="${f1(Math.max(b - a, 2))}" style="fill:${COL.fill};opacity:.7"/>`);
    };

    /** Matte am Boden von x0 bis x1. */
    sc.mat = (x0, x1, w = 32) => sc.put(-9998, `<path d="${path([[x0, 0, -w], [x1, 0, -w], [x1, 0, w], [x0, 0, w]].map(cam), true)}" style="fill:${COL.bg};fill-opacity:.75;stroke:${COL.prop};stroke-width:1.2;stroke-opacity:.55;stroke-linejoin:round"/>`);

    /** Wand quer zur Blickrichtung an der Stelle x. */
    sc.wall = (x, h, o = {}) => sc.face([[x, 0, -42], [x, 0, 42], [x, h, 42], [x, h, -42]], { bias: o.bias || 0, fop: 0.8 });

    /** Langhantel: Mitte p. */
    sc.barbell = (p, o = {}) => {
      const r = o.r || 22, h = o.half || 60, at = (t) => add(p, [0, 0, t]), b = o.bias || 0;
      sc.line([at(-h - 12), at(h + 12)], { w: 2.8, c: "load", bias: b });
      [-1, 1].forEach(sd => {
        sc.disc(at(sd * h), [0, 0, 1], r, { fill: "load", fop: 0.25, c: "load", w: 2.6, bias: sd * 2 });
        sc.disc(at(sd * h), [0, 0, 1], 3, { fill: "load", c: "load", bias: sd * 3 });
      });
      return sc;
    };

    /** Kurzhantel oder Griff: Mitte p, Achse dir. */
    sc.dumbbell = (p, dir, o = {}) => {
      const d = unit(dir), at = (t) => add(p, mul(d, t)), b = o.bias === undefined ? 4 : o.bias, hd = depth([p]);
      const seg = (a, e, w) => `<path d="${path([cam(at(a)), cam(at(e))])}" style="stroke-width:${f1(w * cam.s)}"/>`;
      return sc.put(hd + b, `<g style="fill:none;stroke:${COL.bg};stroke-linecap:round">${seg(-9, -12, 13)}${seg(9, 12, 13)}</g><g style="fill:none;stroke:${COL.load};stroke-linecap:round">${seg(-12, 12, 3.4)}${seg(-9, -12, 10)}${seg(9, 12, 10)}</g>`);
    };

    sc.text = (x, y, t, anchor) => sc.put(9998, `<text x="${x}" y="${y}" text-anchor="${anchor || "middle"}" style="fill:${COL.prop};font:600 13px var(--font-body, system-ui, sans-serif)">${t}</text>`);

    /** Pfeil für die Bewegungsrichtung (Punkte in cm oder in Bildpunkten). */
    sc.arrow = (a, b) => {
      const p = a.length > 2 ? cam(a) : a, q = b.length > 2 ? cam(b) : b, w = Math.atan2(q[1] - p[1], q[0] - p[0]);
      const h = (t) => [q[0] - 9 * Math.cos(w + t), q[1] - 9 * Math.sin(w + t)];
      return sc.put(9997, `<path d="${path([p, q])}${path([h(0.6), q, h(-0.6)])}" style="fill:none;stroke:${COL.hint};stroke-width:3.4;${ROUND}"/>`);
    };

    /** Zeichen "halten" für Halteübungen: kleine Uhr oben rechts. */
    sc.holding = () => sc.put(9996, `<g style="fill:none;stroke:${COL.hint};stroke-width:2.6;${ROUND}"><circle cx="236" cy="20" r="9.5"/><path d="M236 14.5V20L240 22.5"/></g><text x="251" y="25" style="fill:${COL.hint};font:700 14px var(--font-body, system-ui, sans-serif)">halten</text>`);

    /** Lupe: Ausschnitt (Mitte c, Breite w in Bildpunkten) vergrößert in den Kasten x, y, b × h. */
    sc.zoom = (c, w, x, y, b, h) => { sc.lens = { c: c.length > 2 ? cam(c) : c, w, x, y, b, h }; return sc; };

    sc.svg = () => {
      const all = items.map((it, i) => [it[0], i, it[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), z = sc.lens;
      const join = (l) => l.map(it => it[2]).join("");
      if (!z) return join(all);
      const hh = (z.w * z.h) / z.b;
      return join(all) + `<rect x="${z.x}" y="${z.y}" width="${z.b}" height="${z.h}" rx="10" style="fill:${COL.bg}"/><svg x="${z.x}" y="${z.y}" width="${z.b}" height="${z.h}" viewBox="${f1(z.c[0] - z.w / 2)} ${f1(z.c[1] - hh / 2)} ${f1(z.w)} ${f1(hh)}">${join(all.filter(it => it[0] < 9000))}</svg><rect x="${z.x}" y="${z.y}" width="${z.b}" height="${z.h}" rx="10" style="fill:none;stroke:${COL.prop};stroke-width:1.6"/>`;
    };
    sc.person = (pose) => { sc.body = drawPerson(sc, pose); return sc; };
    return sc;
  }

  /* ------------------------------------------------------------------ Skelett */

  // Maße in cm für eine Person mit etwa 1,80 m (übliche Körperanteile)
  const B = { ankle: 8, shin: 44, thigh: 44, torso: 52, hip: 9.5, sho: 17.5, upper: 31, fore: 33, neck: 21, head: 11 };

  /** Knie/Ellbogen zwischen a und b, das Gelenk zeigt in Richtung pole. Ist b zu weit weg, wird es herangeholt. */
  function bend(a, b, l1, l2, pole) {
    let v = sub(b, a), d = len(v), over = 0;
    const max = l1 + l2 - 0.05, min = Math.abs(l1 - l2) + 1;
    if (d > max) { over = d - max; b = add(a, mul(v, max / d)); v = sub(b, a); d = max; }
    if (d < min) { b = add(a, mul(unit(v), min)); v = sub(b, a); d = min; }
    const u = mul(v, 1 / d), x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    const n = unit(sub(pole, mul(u, dotp(pole, u))));
    return { j: add(add(a, mul(u, x)), mul(n, h)), b, n, over };
  }

  /** Pose -> Gelenkpunkte.
      P Hüftmitte · lean Oberkörper nach vorn (90 = waagerecht, -90 = Rückenlage) · roll zur rechten Seite · turn Blickrichtung drehen
      twist Schultern gegen das Becken drehen · head Neigung des Kopfes (gemessen wie lean)
      leg (beide) oder legs {r, l}: {a: Knöchel, pole: Knierichtung, foot} oder in Winkeln {hip, abd, knee, foot}
      arm (beide) oder arms {r, l}: {h: Hand, pole: Ellbogenrichtung} oder {up: Richtung Oberarm, fo: Richtung Unterarm}
      foot: {pitch, out} zum Boden (0 = flach, + = Ferse hoch) oder {fl} zum Schienbein (0 = rechter Winkel, + = gestreckt)
      Gilt eine Angabe für beide Seiten, wird sie für links gespiegelt. */
  function skeleton(o) {
    const lean = rad(o.lean || 0), roll = rad(o.roll || 0), turn = rad(o.turn || 0), tw = rad(o.twist || 0);
    const X = [1, 0, 0], Y = [0, 1, 0];
    let up = add(mul(Y, Math.cos(lean)), mul(X, Math.sin(lean))), fw = sub(mul(X, Math.cos(lean)), mul(Y, Math.sin(lean))), rt = [0, 0, 1];
    [up, rt] = [add(mul(up, Math.cos(roll)), mul(rt, Math.sin(roll))), sub(mul(rt, Math.cos(roll)), mul(up, Math.sin(roll)))];
    if (turn) {
      const spin = (v) => [v[0] * Math.cos(turn) - v[2] * Math.sin(turn), v[1], v[0] * Math.sin(turn) + v[2] * Math.cos(turn)];
      up = spin(up); fw = spin(fw); rt = spin(rt);
    }
    const fs = add(mul(fw, Math.cos(tw)), mul(rt, Math.sin(tw))), rs = sub(mul(rt, Math.cos(tw)), mul(fw, Math.sin(tw)));
    const P = o.P, S = add(P, mul(up, B.torso));
    const nod = rad((o.head === undefined ? (o.lean || 0) : o.head) - (o.lean || 0));
    const hd = add(mul(up, Math.cos(nod)), mul(fs, Math.sin(nod))), face = sub(mul(fs, Math.cos(nod)), mul(up, Math.sin(nod)));
    const k = { P, S, up, fw, rt, fs, rs, head: add(S, mul(hd, B.neck)), face, neck: hd, over: 0, leg: {}, arm: {} };
    [["r", 1], ["l", -1]].forEach(([id, sd]) => {
      const flip = (v) => (sd < 0 ? [v[0], v[1], -v[2]] : v);
      const own = o.legs && o.legs[id], L = own || o.leg, H = add(P, mul(rt, sd * B.hip));
      if (L) {
        let K, A, sh, an, th;                                        // sh = Richtung Schienbein, an = Schienbein-Vorderseite, th = Oberschenkel-Vorderseite
        if (L.a) {
          const pole = L.pole || X, g = bend(H, own ? L.a : flip(L.a), B.thigh, B.shin, own ? pole : flip(pole));
          K = g.j; A = g.b; k.over = Math.max(k.over, g.over);
          sh = unit(sub(A, K)); an = unit(sub(g.n, mul(sh, dotp(g.n, sh))));
          const d = unit(sub(K, H)); th = unit(sub(g.n, mul(d, dotp(g.n, d))));
        } else {
          const h = rad(L.hip || 0), ab = rad(L.abd || 0), kn = rad(L.knee || 0);
          let d = add(mul(up, -Math.cos(h)), mul(fw, Math.sin(h)));
          th = add(mul(fw, Math.cos(h)), mul(up, Math.sin(h)));
          d = add(mul(d, Math.cos(ab)), mul(rt, sd * Math.sin(ab)));
          K = add(H, mul(d, B.thigh)); sh = sub(mul(d, Math.cos(kn)), mul(th, Math.sin(kn)));
          A = add(K, mul(sh, B.shin)); an = add(mul(th, Math.cos(kn)), mul(d, Math.sin(kn)));
        }
        const F = L.foot || {};
        let dir, sole;
        if (F.fl !== undefined) {
          const b = rad(F.fl);
          dir = add(mul(an, Math.cos(b)), mul(sh, Math.sin(b))); sole = sub(mul(sh, Math.cos(b)), mul(an, Math.sin(b)));
        } else {
          const p = rad(F.pitch || 0), t = rad(F.out || 0) * sd + turn;
          dir = [Math.cos(p) * Math.cos(t), -Math.sin(p), Math.cos(p) * Math.sin(t)];
          sole = [-Math.sin(p) * Math.cos(t), -Math.cos(p), -Math.sin(p) * Math.sin(t)];
        }
        const base = add(A, mul(sole, 4.6)), ball = add(base, mul(dir, 11.5));
        const flat = F.fl === undefined && F.pitch > 0 ? unit([dir[0], 0, dir[2]]) : dir;                          // Ferse oben: die Zehen bleiben flach
        k.leg[id] = { H, K, A, sh, an, th, dir, sole, heel: add(base, mul(dir, -5)), ball, toe: add(ball, mul(flat, 4.5)) };
      }
      const ownA = o.arms && o.arms[id], M = ownA || o.arm, Q = add(S, mul(rs, sd * B.sho));
      k.arm[id] = { S: Q };
      if (M) {
        const pole = M.up || M.pole || [0, -1, 0], h = M.up ? add(Q, add(mul(unit(ownA ? M.up : flip(M.up)), B.upper), mul(unit(ownA ? M.fo : flip(M.fo)), B.fore))) : ownA ? M.h : flip(M.h);
        const g = bend(Q, h, B.upper, B.fore, ownA ? pole : flip(pole));
        k.over = Math.max(k.over, g.over);
        k.arm[id] = { S: Q, E: g.j, W: g.b, n: g.n };
      }
    });
    return k;
  }

  /** Fußballen fest am Boden (Punkt b), Ferse je nach pitch höher oder tiefer: gibt den Knöchel zurück. */
  function ankleOnBall(b, pitch) {
    const p = rad(pitch), dir = [Math.cos(p), -Math.sin(p), 0], sole = [-Math.sin(p), -Math.cos(p), 0];
    return sub(sub(b, mul(dir, 11.5)), mul(sole, 4.6));
  }

  function drawPerson(sc, o) {
    const k = skeleton(o), cam = sc.cam, s = cam.s, halo = 2.2, bias = o.bias || {}, mus = o.mus || [];
    const stroke = (pts, w, c) => `<path d="${path(pts.map(cam))}" style="stroke:${c};stroke-width:${f1(w)}"/>`;
    const D = (...ps) => ps.reduce((m, p) => m + cam(p)[2], 0) / ps.length;
    const far = (a, b) => (b ? clamp01(((cam(b)[2] - cam(a)[2]) / (len(sub(a, b)) || 1) - 0.25) / 0.5) : 0);      // Seite, die weiter weg ist, wird blasser
    const along = (a, b, off, w, t0, t1) => [[add(add(a, mul(sub(b, a), t0)), mul(off, w * 0.27)), add(add(a, mul(sub(b, a), t1)), mul(off, w * 0.27))], w * 0.4];
    const limb = (parts, marks, c, fade, d) => sc.put(d,
      `<g style="fill:none;${ROUND}">${parts.map(([pts, w]) => stroke(pts, w * s + halo * 2, COL.bg)).join("")}</g>` +
      `<g style="fill:none;${ROUND}${fade > 0.02 ? ";opacity:" + f1(1 - 0.45 * fade) : ""}">${parts.map(([pts, w]) => stroke(pts, w * s, c)).join("")}${marks.map(([pts, w]) => stroke(pts, w * s, COL.mus)).join("")}</g>`);
    [["r", "l"], ["l", "r"]].forEach(([id, ot]) => {
      const L = k.leg[id], M = k.arm[id], sd = id === "r" ? 1 : -1;
      const has = (m) => mus.includes(m) || mus.includes(m + ":" + id);
      if (L) {
        const m = [], inner = mul(k.rt, -sd);
        if (has("quad")) m.push(along(L.H, L.K, L.th, 14, 0.2, 0.86));
        if (has("ham")) m.push(along(L.H, L.K, mul(L.th, -1), 14, 0.18, 0.88));
        if (has("add")) m.push(along(L.H, L.K, inner, 14, 0.12, 0.8));
        if (has("abd")) m.push(along(L.H, L.K, mul(inner, -1), 14, -0.12, 0.35));
        if (has("calf")) m.push(along(L.K, L.A, mul(L.an, -1), 11.5, 0.12, 0.58));
        if (has("soleus")) m.push(along(L.K, L.A, mul(L.an, -1), 11, 0.45, 0.88));
        if (has("tib")) m.push(along(L.K, L.A, L.an, 11, 0.12, 0.72));
        limb([[[L.H, L.K], 14], [[L.K, L.A], 10.5], [[L.heel, L.ball, L.toe], 7]], m, COL.body, far(L.H, k.leg[ot] && k.leg[ot].H), D(L.H, L.K, L.A) + (bias["leg" + id] || bias.leg || 0));
      }
      if (M.E) {
        const m = [], d = unit(sub(M.E, M.S)), back = unit(sub(M.n, mul(d, dotp(M.n, d))));
        if (has("tri")) m.push(along(M.S, M.E, back, 9.5, 0.2, 0.85));
        if (has("bic")) m.push(along(M.S, M.E, mul(back, -1), 9.5, 0.25, 0.85));
        if (has("delt")) m.push([[M.S, add(M.S, mul(d, 5))], 7]);
        if (has("fore")) { const e = unit(sub(M.W, M.E)), up = unit(sub(M.n, mul(e, dotp(M.n, e)))); m.push(along(M.E, M.W, mul(up, -1), 8, 0.1, 0.5)); }
        limb([[[M.S, M.E], 9.5], [[M.E, M.W], 8], [[M.W, M.W], 10]], m, COL.arm, far(M.S, k.arm[ot].S), D(M.S, M.E, M.W) + (bias["arm" + id] || bias.arm || 0));
      }
    });

    // Rumpf: Schultern und Becken als eine breite, runde Fläche
    const at = (h, f, r) => add(add(add(k.P, mul(k.up, h)), mul(k.fw, f)), mul(k.rt, r || 0));
    const body = path([add(k.S, mul(k.rs, -13)), add(k.S, mul(k.rs, 13)), at(0, 0, 7), at(0, 0, -7)].map(cam), true);
    const marks = [];
    if (mus.includes("abs")) marks.push([[at(12, 5.5), at(32, 5.5)], 5]);
    if (mus.includes("back")) marks.push([[at(6, -5.5), at(26, -5.5)], 5]);
    if (mus.includes("chest")) marks.push([[at(34, 5.5), at(45, 5.5)], 6]);
    if (mus.includes("upback")) marks.push([[at(34, -5.5), at(47, -5.5)], 5]);
    sc.put(D(k.S, k.P) + (bias.torso || 0),
      `<path d="${body}" style="stroke:${COL.bg};fill:${COL.bg};stroke-width:${f1(15 * s + halo * 2)};stroke-linejoin:round"/>` +
      `<g style="fill:none;${ROUND}">${stroke([k.S, add(k.S, mul(k.neck, 12))], 8.5 * s, COL.body)}<path d="${body}" style="stroke:${COL.body};fill:${COL.body};stroke-width:${f1(15 * s)}"/>${marks.map(([p, w]) => stroke(p, w * s, COL.mus)).join("")}</g>`);
    // Muskeln, die über dem Bein bzw. Arm liegen (Po, Rückenseite)
    const near = cam(k.leg.r ? k.leg.r.H : k.P)[2] >= cam(k.leg.l ? k.leg.l.H : k.P)[2] ? 1 : -1;
    if (mus.includes("glute")) sc.put(D(k.P) + 24, `<g style="fill:none;${ROUND}">${stroke([at(3, -5, near * 8), at(-4, -5.5, near * 8)], 7 * s, COL.mus)}</g>`);
    if (mus.includes("lat")) [1, -1].forEach(sd => sc.put(D(k.S) + (sd === near ? 6 : -12), `<g style="fill:none;${ROUND}">${stroke([at(42, -4, sd * 13), at(20, -4, sd * 9)], 5 * s, COL.mus)}</g>`));
    if (mus.includes("obl")) [1, -1].forEach(sd => sc.put(Math.max(D(k.P), D(k.S, k.P)) + 6, `<g style="fill:none;${ROUND}">${stroke([at(12, 3, sd * 9), at(30, 3, sd * 11)], 4 * s, COL.mus)}</g>`));

    const h = cam(k.head), nose = cam(add(k.head, mul(k.face, 11.4)));
    sc.put(h[2] + (bias.head || 0),
      `<circle cx="${f1(h[0])}" cy="${f1(h[1])}" r="${f1(B.head * s + 1.8)}" style="fill:${COL.bg}"/>` +
      `<g style="fill:${COL.body}"><circle cx="${f1(nose[0])}" cy="${f1(nose[1])}" r="${f1(2.9 * s)}"/><circle cx="${f1(h[0])}" cy="${f1(h[1])}" r="${f1(B.head * s)}"/></g>`);
    return k;
  }

  /* ------------------------------------------------------------------ Übungen eintragen */

  const ANIMS = [];

  /** Eine Übung:
      id, match (Namensteil), not (Namen, die trotzdem NICHT gemeint sind), title, muscles (Text), stretch (true = Dehnung)
      hold: true  = Halteübung (Uhr statt Wiederholungen)
      sides: true = erst eine Seite, dann die andere · alternate: true = Seiten wechseln sich bei jeder Wiederholung ab
      phases: [{s: Sekunden, say: Text, k: Zahl oder [von, bis], arrow: [von, bis], e: Zeitverlauf}] · draw(k, {p, i, u}) -> Szene
      stills: [[p, Text], …] nur nötig, wenn das Blättern andere Bilder zeigen soll als die Phasen */
  function register(list) {
    list.forEach(a => {
      const total = a.phases.reduce((m, f) => m + f.s, 0);
      let t = 0;
      const ph = a.phases.map(f => { const from = t / total; t += f.s; return { ...f, from, to: t / total }; });
      a.period = total * 1000;
      a.hold = a.hold === true; a.sides = a.sides === true; a.alternate = a.alternate === true;
      a.phases = (a.stills || ph.map(f => [f.from + (f.to - f.from) * (f.still === undefined ? 0.5 : f.still), f.say])).map(q => ({ at: q[0], text: q[1] }));
      a.frame = (p) => {
        p = ((p % 1) + 1) % 1;
        let i = ph.findIndex(f => p < f.to);
        if (i < 0) i = ph.length - 1;
        const f = ph[i], u = clamp01((p - f.from) / (f.to - f.from));
        const k = Array.isArray(f.k) ? mix(f.k[0], f.k[1], (f.e || ease)(u)) : f.k;
        const sc = a.draw(k, { p, i, u });
        if (f.arrow) sc.arrow(f.arrow[0], f.arrow[1]);
        if (f.hold) sc.holding();
        return { svg: sc.svg(), text: f.say, phase: i, body: sc.body };
      };
      ANIMS.push(a);
    });
    document.querySelectorAll("[data-anim-checked]").forEach(r => { delete r.dataset.animChecked; });       // Zeilen nochmal prüfen
    scheduleTag();
  }

  /** Passende Animation zu einem Übungsnamen oder null. Lieber keine als eine falsche. */
  function findAnim(name) {
    const n = String(name || "").trim();
    return (n && ANIMS.find(a => a.match.test(n) && !(a.not && a.not.test(n)))) || null;
  }

  /* ------------------------------------------------------------------ Abspielen */

  const LIVE = [];                                                   // alle offenen Figuren
  let raf = 0, last = 0, seq = 0;
  const mq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const calm = () => !!(mq && mq.matches) || document.documentElement.classList.contains("th-calm");
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const still = (e) => e.paused || calm();
  const running = (e) => !still(e) && e.visible && !document.hidden;

  const io = "IntersectionObserver" in window ? new IntersectionObserver(list => {
    list.forEach(x => { const e = LIVE.find(q => q.stage === x.target); if (e) e.visible = x.isIntersecting; });
    wake();
  }) : null;

  function paint(e) {
    const out = e.anim.frame(e.t / e.anim.period);
    if (e.svg !== out.svg) e.stage.innerHTML = e.svg = out.svg;                       // beim Halten bleibt das Bild gleich
    const steps = e.anim.phases, text = e.step === null ? out.text : steps[e.step].text;
    if (e.phase && e.phase.textContent !== text) e.phase.textContent = text;
    if (e.count) {
      const c = e.step === null ? "" : `Schritt ${e.step + 1} von ${steps.length}`;
      if (e.count.textContent !== c) e.count.textContent = c;
    }
  }

  /** Läuft nur, solange mindestens eine Figur sichtbar ist (höchstens 30 Bilder pro Sekunde, das schont den Akku). */
  function loop(now) {
    raf = 0;
    const dt = now - last;
    if (dt >= 30) {
      last = now;
      for (let i = LIVE.length - 1; i >= 0; i--) {
        const e = LIVE[i];
        if (!e.stage.isConnected) { drop(e); continue; }
        if (running(e)) { e.t = (e.t + Math.min(dt, 100)) % e.anim.period; paint(e); }
      }
    }
    if (LIVE.some(running)) raf = requestAnimationFrame(loop);
  }
  function wake() {
    if (!raf && LIVE.some(running)) { last = performance.now(); raf = requestAnimationFrame(loop); }
  }
  function drop(e) {
    const i = LIVE.indexOf(e);
    if (i >= 0) LIVE.splice(i, 1);
    if (io) io.unobserve(e.stage);
  }

  /** Nächste Phase als stehendes Bild. */
  function nextStep(e) {
    const n = e.anim.phases.length;
    let i = e.step === null ? e.anim.phases.findIndex(f => f.at > e.t / e.anim.period) : (e.step + 1) % n;
    if (i < 0) i = 0;
    e.step = i; e.paused = true; e.t = e.anim.phases[i].at * e.anim.period;
    refresh(e);
  }
  function playPause(e) {
    e.paused = !e.paused; e.step = null;
    refresh(e); wake();
  }
  /** Knöpfe und Bild an den Zustand anpassen (läuft, Pause, ruhiger Modus). */
  function refresh(e) {
    if (calm() && e.step === null) { e.step = 0; e.t = e.anim.phases[0].at * e.anim.period; }
    if (!still(e)) e.step = null;                                    // ruhiger Modus wieder aus: der Text läuft wieder mit
    if (e.play) { e.play.hidden = calm(); e.play.textContent = e.paused ? "Abspielen" : "Pause"; }
    if (e.next) e.next.textContent = calm() || e.step !== null ? "Weiter" : "In Schritten";
    if (e.phase) e.phase.setAttribute("aria-live", still(e) ? "polite" : "off");
    paint(e);
  }
  function refreshAll() { LIVE.forEach(refresh); wake(); }

  document.addEventListener("visibilitychange", wake);
  if (mq && mq.addEventListener) mq.addEventListener("change", refreshAll);
  let wasCalm = calm();
  new MutationObserver(() => { if (calm() !== wasCalm) { wasCalm = calm(); refreshAll(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  const BTN = 'type="button" class="btn-small" style="min-height:44px"';

  /** Figur in ein Element setzen (auch für den Trainings-Modus).
      name = Übungsname oder Animation; o.controls = Knöpfe zeigen (Standard ja), o.text = Text zur Phase zeigen (Standard ja).
      Gibt {anim, stage, step(), play(), pause(), destroy()} zurück oder null, wenn es keine passende Animation gibt. */
  function mount(host, name, o = {}) {
    const anim = name && name.frame ? name : findAnim(name);
    if (!anim || !host) return null;
    host.innerHTML = `
      <svg class="anim-stage" viewBox="0 0 320 224" role="img" aria-label="Animation: ${esc(anim.title)}" style="cursor:pointer;touch-action:manipulation"></svg>
      ${o.text === false ? "" : `<div class="anim-sub anim-count" style="text-align:center;min-height:1.4em"></div><div class="anim-phase" style="margin-top:0"></div>`}
      ${o.controls === false ? "" : `<div class="anim-ctl" style="gap:8px;flex-wrap:wrap"><button ${BTN} data-anim-act="play">Pause</button><button ${BTN} data-anim-act="next">In Schritten</button></div>`}`;
    const q = (s) => host.querySelector(s);
    const e = { anim, stage: q(".anim-stage"), phase: q(".anim-phase"), count: q(".anim-count"), play: q('[data-anim-act="play"]'), next: q('[data-anim-act="next"]'), t: 0, step: null, paused: false, visible: !io };
    e.stage.addEventListener("click", () => { if (calm() || e.step !== null) nextStep(e); else playPause(e); });       // Bild antippen: anhalten bzw. weiterblättern
    if (e.play) e.play.addEventListener("click", () => playPause(e));
    if (e.next) e.next.addEventListener("click", () => nextStep(e));
    LIVE.push(e);
    refresh(e);
    if (io) io.observe(e.stage);
    wake();
    return { anim, stage: e.stage, step: () => nextStep(e), play: () => { if (e.paused) playPause(e); }, pause: () => { if (!e.paused) playPause(e); }, destroy: () => { drop(e); host.innerHTML = ""; } };
  }

  /* ------------------------------------------------------------------ Antippen */

  // Jedes Element mit data-ex="Übungsname", dazu die bisherigen Listen
  const ROW_SEL = "[data-ex], .exercise-row, .uacc-ex li, .lib-ex";
  const CONTROL = "input, select, textarea, button, a, label, summary";

  function rowName(row) {
    if (row.dataset.ex) return row.dataset.ex.trim();
    if (row.classList.contains("lib-ex")) { const i = row.querySelector(".lx-name"); return i ? i.value.trim() : ""; }
    const n = row.querySelector(".exercise-name, b");
    return (n ? n.textContent : row.textContent || "").trim();
  }

  function tagRows(root) {
    (root || document).querySelectorAll(ROW_SEL).forEach(row => {
      const name = rowName(row);
      if (row.classList.contains("lib-ex")) {                         // Bibliothek (bearbeiten): Abspiel-Knopf neben der Übung
        const btn = row.querySelector(".lx-anim");
        if (btn) btn.hidden = !findAnim(name);
        return;
      }
      if (row.dataset.animChecked === name || row.closest(".anim-panel, .hovercard") || row.querySelector("[data-ex]")) return;
      if (row.dataset.animChecked !== undefined && row.classList.contains("anim-open")) toggle(row);        // Zeile zeigt jetzt eine andere Übung
      row.dataset.animChecked = name;
      const has = !!findAnim(name);
      row.classList.toggle("has-anim", has);
      if (!has) { if (row.getAttribute("role") === "button") ["role", "tabindex", "aria-expanded"].forEach(a => row.removeAttribute(a)); return; }
      if (row.tagName !== "BUTTON") { row.tabIndex = 0; row.setAttribute("role", "button"); }
      row.setAttribute("aria-expanded", "false");
      if (!row.title) row.title = "Antippen: Anleitung mit Bild";
      row.style.cursor = "pointer";
    });
  }

  const OPEN = new Map();                                             // Zeile -> aufgeklappte Anleitung {panel, e, name, root, nth, y}
  let watch = 0;

  /** Zu sehen? Inhalt von zugeklappten <details> hat in neuen Browsern trotzdem eine Größe. */
  const shown = (el) => (el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0);

  const rootOf = (row) => row.closest(".tab-panel, [id^='tab-']") || document.body;
  const sameRows = (root, name) => [...root.querySelectorAll(ROW_SEL)].filter(x => x.classList.contains("has-anim") && rowName(x) === name);

  /** Solange eine Anleitung offen ist: merken, wo die Figur auf dem Bildschirm steht (null = zugeklappt oder anderer Tab). */
  function notePlaces() {
    OPEN.forEach(o => { if (o.e.stage.isConnected) o.y = shown(o.e.stage) ? o.e.stage.getBoundingClientRect().top : null; });
    if (!OPEN.size) { clearInterval(watch); watch = 0; }
  }

  /** Die Seite wurde neu gezeichnet (z. B. jede Minute auf "Heute"): dieselbe Anleitung an derselben Stelle weiter zeigen. */
  function reopen() {
    [...OPEN].forEach(([row, o]) => {
      if (row.isConnected) return;
      OPEN.delete(row); drop(o.e);
      if (o.panel.isConnected) o.panel.remove();
      if (o.y === null) return;
      const list = o.root.isConnected ? sameRows(o.root, o.name) : [], next = list[o.nth] || list[0];
      if (next && shown(next) && !OPEN.has(next)) toggle(next, o);        // nur, wenn die Zeile zu sehen ist
    });
  }

  function toggle(row, keep) {
    const open = OPEN.get(row);
    if (open) {
      OPEN.delete(row); drop(open.e);
      const there = open.panel.isConnected;
      open.panel.remove();
      row.classList.remove("anim-open"); row.setAttribute("aria-expanded", "false");
      if (there) return;
    }
    const name = rowName(row), anim = findAnim(name);
    if (!anim) return;
    const panel = document.createElement(row.tagName === "TR" ? "tr" : row.tagName === "LI" || row.parentElement.tagName !== "UL" ? "div" : "li");
    const box = panel.tagName === "TR" ? panel.appendChild(Object.assign(document.createElement("td"), { colSpan: 99 })) : panel;
    panel.className = "anim-panel"; panel.id = "anim-panel-" + (++seq);
    box.innerHTML = `
      <div class="anim-title">${esc(anim.title)}</div>
      ${anim.muscles ? `<div class="anim-sub" style="font-size:13px"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${COL.mus};margin-right:6px"></span>${anim.stretch ? "Dehnt" : "Arbeitet"}: ${esc(anim.muscles)}</div>` : ""}
      <div class="anim-figure"></div>
      <ol class="anim-steps">${anim.steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>
      <ul class="anim-tips">${anim.tips.map(s => `<li>${esc(s)}</li>`).join("")}</ul>`;
    // Steht die Zeile in einer Überschrift zum Aufklappen, kommt die Anleitung dahinter, sonst wäre sie dort eingesperrt
    const sum = row.closest("summary"), det = sum && sum.parentElement;
    if (det && det.tagName === "DETAILS") (det.open ? sum : det).insertAdjacentElement("afterend", panel);
    else if (row.tagName === "LI") row.appendChild(panel);
    else row.insertAdjacentElement("afterend", panel);
    const fig = mount(box.querySelector(".anim-figure"), anim);
    const e = LIVE.find(q => q.stage === fig.stage), root = rootOf(row);
    const o = { panel, e, name, root, nth: Math.max(0, sameRows(root, name).indexOf(row)), y: fig.stage.getBoundingClientRect().top };
    OPEN.set(row, o);
    if (!watch) watch = setInterval(notePlaces, 500);
    row.classList.add("anim-open"); row.setAttribute("aria-expanded", "true"); row.setAttribute("aria-controls", panel.id);
    fig.stage.style.scrollMargin = "90px 0 150px";                    // Kopfzeile oben, Leiste unten freihalten
    if (keep) {
      e.t = keep.e.t; e.step = keep.e.step; e.paused = keep.e.paused;
      refresh(e); wake();
      const top = fig.stage.getBoundingClientRect().top;
      if (keep.y > -200 && keep.y < innerHeight && Math.abs(top - keep.y) > 1) window.scrollBy({ top: top - keep.y, behavior: "instant" });
      o.y = keep.y;
      return;
    }
    fig.stage.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }

  /** Zeile zu einem Tipp, aber nur wenn dort nichts anderes bedient wird (Feld, Knopf, Haken). */
  function rowOf(target) {
    if (!target.closest || target.closest(".anim-panel, .hovercard")) return null;
    const row = target.closest(ROW_SEL);
    if (!row || !row.classList.contains("has-anim")) return null;
    const ctl = target.closest(CONTROL + ", [data-toggle-date]");
    return ctl && ctl !== row && row.contains(ctl) ? null : row;
  }

  document.addEventListener("click", (e) => {
    const lib = e.target.closest ? e.target.closest(".lx-anim") : null;
    if (lib) { toggle(lib.closest(".lib-ex")); return; }
    const row = rowOf(e.target);
    if (!row) return;
    e.preventDefault();                                               // ein umgebendes <summary> klappt nicht mit um
    toggle(row);
  });
  document.addEventListener("keydown", (e) => {
    const row = e.target;
    if ((e.key !== "Enter" && e.key !== " ") || e.repeat || !row.classList || !row.classList.contains("has-anim")) return;
    e.preventDefault(); e.stopPropagation();
    toggle(row);
  }, true);
  document.addEventListener("keyup", (e) => {
    if (e.key === " " && e.target.classList && e.target.classList.contains("has-anim")) e.preventDefault();       // Firefox klappt <summary> erst beim Loslassen um
  }, true);

  document.addEventListener("input", (e) => {
    if (e.target.classList && e.target.classList.contains("lx-name")) {
      const row = e.target.closest(".lib-ex");
      const btn = row && row.querySelector(".lx-anim");
      if (btn) btn.hidden = !findAnim(rowName(row));
    }
  });

  let scheduled = false;
  function scheduleTag() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; tagRows(document); reopen(); });
  }
  new MutationObserver((records) => {
    if (records.every(r => r.target.closest && r.target.closest(".anim-stage, .anim-panel"))) return;       // nur die Animation selbst hat sich bewegt
    scheduleTag();
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-ex"] });

  window.EA = { rad, clamp01, ease, add, sub, mul, unit, mix, poseAt, scene, skeleton, ankleOnBall, register, B };
  window.ExerciseAnim = { findAnim, mount, toggle, tagRows, ANIMS };
  scheduleTag();
})();
