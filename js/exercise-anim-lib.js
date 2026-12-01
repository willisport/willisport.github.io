/* ---------------------------------------------------------------------------
   Übungs-Animationen: alle Übungen des Plans (Beine, Core, Arme, EMOM, Sprünge,
   Mobility, Ergo). Strichfigur von der Seite (fig) oder von vorn (ffig).
   Winkel: 0 = nach unten, 90 = nach vorn (rechts), 180 = nach oben; negativ = nach hinten.
   --------------------------------------------------------------------------- */

(function () {
  "use strict";
  if (!window.EA) return;
  const { f1, ease, clamp01, rad, rep, joint, line, poly, dot, label, mix, register } = window.EA;

  const GROUND = '<line class="a-prop" x1="16" y1="200" x2="304" y2="200"/>';
  const D = { torso: 58, neck: 21, thigh: 52, shin: 48, upper: 30, fore: 30 };
  const dd = (a, len) => [len * Math.sin(rad(a)), len * Math.cos(rad(a))];
  const add = (p, v) => [p[0] + v[0], p[1] + v[1]];
  const deg = (r) => (r * 180) / Math.PI;
  /** Szene verkleinern (um die Mitte am Boden), damit hohe Posen ins Bild passen. */
  const scaled = (svg, s) => `<g transform="translate(160 200) scale(${s}) translate(-160 -200)">${svg}</g>`;
  const rect = (x, y, w, h, cls) => `<rect class="${cls || "a-prop"}" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" rx="3"/>`;

  /* ---------------------------------------------------------------- Figur von der Seite (Blick nach rechts) */
  function fig(o) {
    const H = o.H, t = rad(o.torso || 0);
    const S = [H[0] + D.torso * Math.sin(t), H[1] - D.torso * Math.cos(t)];
    const hd = rad(o.head !== undefined ? o.head : (o.torso || 0));
    const head = [S[0] + D.neck * Math.sin(hd), S[1] - D.neck * Math.cos(hd)];
    const legSpec = typeof o.legs === "function" ? o.legs(H) : (o.legs || []);
    const armSpec = typeof o.arms === "function" ? o.arms(S, H) : (o.arms || []);
    const legs = legSpec.map(L => {
      let K, A, ang;
      if (L.ankle) { A = L.ankle; K = joint(H, A, D.thigh, D.shin, L.back ? false : true); ang = L.foot !== undefined ? L.foot : 90; }
      else { K = add(H, dd(L.thigh, D.thigh)); A = add(K, dd(L.shin, D.shin)); ang = L.foot !== undefined ? L.foot : L.shin + 90; }
      return { K, A, F: add(A, dd(ang, 15)), far: !!L.far };
    });
    const arms = armSpec.map(Ar => {
      let E, hand;
      if (Ar.hand) { hand = Ar.hand; E = joint(S, hand, D.upper, D.fore, Ar.right === true); }
      else { E = add(S, dd(Ar.upper, D.upper)); hand = add(E, dd(Ar.fore, D.fore)); }
      return { E, hand, far: !!Ar.far };
    });
    let svg = "";
    legs.filter(l => l.far).forEach(l => { svg += poly([H, l.K, l.A], "a-body a-far") + line(l.A, l.F, "a-body a-far"); });
    arms.filter(a => a.far).forEach(a => { svg += poly([S, a.E, a.hand], "a-limb a-far"); });
    svg += line(H, S, "a-body") + line(S, [(S[0] + head[0]) / 2, (S[1] + head[1]) / 2], "a-neck") + dot(head, 12, "a-head");
    legs.filter(l => !l.far).forEach(l => { svg += poly([H, l.K, l.A], "a-body") + line(l.A, l.F, "a-body"); });
    arms.filter(a => !a.far).forEach(a => { svg += poly([S, a.E, a.hand], "a-limb"); });
    return { svg, S, H, head, legs, arms };
  }

  /* ---------------------------------------------------------------- Figur von vorn */
  function jointOut(a, b, l1, l2, side) {
    const e1 = joint(a, b, l1, l2, true), e2 = joint(a, b, l1, l2, false);
    return side * e1[0] >= side * e2[0] ? e1 : e2;
  }
  function ffig(o) {
    const H = o.H, lean = rad(o.lean || 0);
    const S = [H[0] + D.torso * Math.sin(lean), H[1] - D.torso * Math.cos(lean)];
    const head = [S[0] + 21 * Math.sin(lean), S[1] - 21 * Math.cos(lean)];
    const sd = (side, a, len) => [side * len * Math.sin(rad(a)), len * Math.cos(rad(a))];
    const legsSpec = o.legs || {}, armsSpec = typeof o.arms === "function" ? o.arms(S) : (o.arms || {});
    let svg = "";
    const legs = {}, arms = {};
    [[-1, "l"], [1, "r"]].forEach(([side, key]) => {
      const L = legsSpec[key];
      if (!L) return;
      const hip = [H[0] + side * 8, H[1]];
      const K = L.knee || add(hip, sd(side, L.thigh, D.thigh)), A = L.ankle || add(K, sd(side, L.shin, D.shin));
      legs[key] = { K, A };
      svg += poly([hip, K, A], "a-body") + line(A, [A[0] + side * 12, A[1] + 2], "a-body");
    });
    svg += line(S, H, "a-torso") + dot(head, 12, "a-head");
    [[-1, "l"], [1, "r"]].forEach(([side, key]) => {
      const Ar = armsSpec[key];
      if (!Ar) return;
      const sh = [S[0] + side * 17, S[1]];
      let E, hand;
      if (Ar.hand) { hand = Ar.hand; E = jointOut(sh, hand, D.upper, D.fore, side); }
      else { E = add(sh, sd(side, Ar.upper, D.upper)); hand = add(E, sd(side, Ar.fore, D.fore)); }
      arms[key] = { E, hand };
      svg += poly([sh, E, hand], "a-limb");
    });
    return { svg, S, H, head, legs, arms };
  }

  const T4 = (a) => (p) => (p < 0.4 ? a[0] : p < 0.5 ? a[1] : p < 0.9 ? a[2] : a[3]);
  function mk(id, match, title, period, draw, text, steps, tips, timeline) {
    const tl = timeline || rep;
    return {
      id, match, title, period, steps, tips,
      frame: (p) => {
        const k = tl(p);
        return { svg: draw(k, p), text: typeof text === "function" ? text(p, k) : T4(text)(p) };
      },
    };
  }
  /** Halten: kurz hin, lange halten, zurück. */
  function holdTl(p) {
    if (p < 0.12) return ease(p / 0.12);
    if (p < 0.82) return 1;
    if (p < 0.94) return 1 - ease((p - 0.82) / 0.12);
    return 0;
  }

  /* ================================================================ BEINE ================================================================ */

  function squatDraw(front) {
    return (k) => {
      const H = [150 - 26 * k, 96 + 50 * k];
      const f = fig({ H, torso: 6 + (front ? 24 : 36) * k, legs: [{ ankle: [150, 196] }],
        arms: S => (front ? [{ hand: [S[0] + 16, S[1] + 12], right: false }] : [{ hand: [S[0] + 6, S[1] - 4], right: false }]) });
      const load = front ? dot([f.S[0] + 18, f.S[1] + 12], 9, "a-hand") : dot([f.S[0] + 2, f.S[1] - 5], 11, "a-barend");
      return GROUND + f.svg + load;
    };
  }
  const SQUAT_TEXT = ["Runter: Hüfte nach hinten und unten, Knie zeigen über die Zehen", "Unten kurz halten, Oberschenkel waagerecht", "Mit den Fersen kräftig nach oben drücken", "Oben: aufrecht, Spannung halten"];

  function deadliftDraw(k) {
    const H = [140 - 22 * k, 96 + 8 * k];
    const f = fig({ H, torso: 5 + 70 * k, head: 8 + 40 * k, legs: [{ ankle: [140, 196] }], arms: [{ upper: 0, fore: 0 }] });
    return GROUND + f.svg + dot(f.arms[0].hand, 9, "a-barend") + `<line class="a-prop" x1="${f1(f.arms[0].hand[0] - 22)}" y1="${f1(f.arms[0].hand[1])}" x2="${f1(f.arms[0].hand[0] + 22)}" y2="${f1(f.arms[0].hand[1])}"/>`;
  }

  function hipThrustDraw(k) {
    const H = [mix(138, 140, k), mix(177, 126, k)];
    const f = fig({ H, torso: mix(-66, -114, k), head: -75, legs: [{ ankle: [192, 196] }], arms: [{ hand: [H[0] - 4, H[1] - 14], right: true }] });
    return GROUND + rect(44, 162, 64, 38, "a-prop") + f.svg + dot([H[0] + 2, H[1] - 14], 10, "a-barend");
  }

  function adductionDraw(inward) {
    return (k) => {
      const spread = inward ? mix(52, 10, k) : mix(10, 52, k);
      const hip = [160, 146];
      const leg = (side) => { const K = [hip[0] + side * spread, hip[1] + 6]; return { knee: K, ankle: [K[0] + side * 4, K[1] + 46] }; };
      const f = ffig({ H: hip, legs: { l: leg(-1), r: leg(1) }, arms: { l: { upper: 12, fore: 8 }, r: { upper: 12, fore: 8 } } });
      return GROUND + rect(100, 152, 120, 8, "a-prop") + rect(138, 70, 44, 82, "a-prop") +
        dot(leg(-1).knee, 8, "a-hand") + dot(leg(1).knee, 8, "a-hand") + f.svg;
    };
  }

  function calfRaiseDraw(heavy) {
    return (k) => {
      const A = [170, 178 - 18 * k], T = [190, 186];
      const ang = deg(Math.atan2(T[0] - A[0], T[1] - A[1]));
      const f = fig({ H: [170, A[1] - 99], torso: 1, legs: [{ ankle: A, foot: ang }], arms: heavy ? [{ upper: 2, fore: 2 }] : [{ upper: 4, fore: 4 }] });
      const bell = heavy ? dot(f.arms[0].hand, 8, "a-hand") : "";
      return GROUND + scaled(rect(120, 186, 76, 14, "a-prop") + f.svg + bell, 0.84);
    };
  }

  function legExtensionDraw(k) {
    const H = [112, 150];
    const f = fig({ H, torso: -8, legs: [{ thigh: 90, shin: mix(0, 82, k) }], arms: [{ upper: 15, fore: 70 }] });
    const A = f.legs[0].A;
    return GROUND + line([76, 154], [136, 154], "a-prop") + line([90, 154], [84, 96], "a-prop") + f.svg + dot(add(A, [-4, -6]), 7, "a-hand");
  }

  function legCurlDraw(k) {
    const H = [112, 158];
    const f = fig({ H, torso: -90, head: -90, legs: [{ thigh: 90, shin: mix(92, 168, k) }], arms: S => [{ hand: [S[0] - 10, S[1] + 12], right: true }] });
    const A = f.legs[0].A;
    return GROUND + rect(36, 168, 190, 10, "a-prop") + f.svg + dot(add(A, [-3, -7]), 7, "a-hand");
  }

  function wallballDraw(k) {
    const H = [150 - 22 * k, 96 + 44 * k];
    const f = fig({ H, torso: 4 + 22 * k, legs: [{ ankle: [150, 196] }],
      arms: S => [{ hand: mix([S[0] + 24, S[1] - 14], [S[0] + 18, S[1] + 12], k), right: false }] });
    const hand = f.arms[0].hand;
    return GROUND + line([262, 20], [262, 200], "a-prop") + label(262, 14, "Wand") + scaled(f.svg + dot([hand[0] + 4, hand[1] - 8], 11, "a-hand"), 0.9);
  }

  function lungeDraw(weight) {
    return (k) => {
      const F = [175, 196], B = [78, 192];
      const H = [125, mix(112, 150, k)];
      const f = fig({ H, torso: 2, legs: [{ ankle: F }, { ankle: B, foot: 60 }],
        arms: S => [{ upper: 5, fore: 5 }] });
      return GROUND + f.svg + (weight ? dot(add(f.S, [3, 6]), 9, "a-hand") : "");
    };
  }

  function splitJumpDraw(k, p) {
    const air = p >= 0.4 && p < 0.5 ? Math.sin(Math.PI * (p - 0.4) / 0.1) * 18 : 0;
    const H = [128, mix(112, 146, k) - air];
    const f = fig({ H, torso: 4, legs: [{ ankle: [182, 196 - air * 0.9] }, { ankle: [84, 164], foot: 70 }], arms: [{ upper: 5, fore: 5 }] });
    return GROUND + rect(40, 168, 60, 32, "a-prop") + f.svg;
  }

  function tibialisDraw(k) {
    const f = fig({ H: [102, 100], torso: -4, head: 0, legs: [{ ankle: [134, 196], foot: 90 + 38 * k }], arms: [{ upper: 4, fore: 4 }] });
    return GROUND + line([84, 20], [84, 200], "a-prop") + f.svg + label(66, 120, "Wand", "end");
  }

  function wallSitDraw(k, p) {
    const f = fig({ H: [122, 136], torso: 0, head: 0, legs: [{ thigh: 90, shin: 0 }], arms: [{ upper: 8, fore: 8 }] });
    const ang = (p * 2 * Math.PI) - Math.PI / 2;
    const c = [270, 44];
    const end = [c[0] + 17 * Math.cos(ang), c[1] + 17 * Math.sin(ang)];
    const big = p > 0.5 ? 1 : 0;
    return GROUND + line([100, 40], [100, 200], "a-prop") + f.svg +
      dot(c, 18, "a-inset") + `<path class="a-cable" d="M${c[0]} ${c[1] - 17} A17 17 0 ${big} 1 ${f1(end[0])} ${f1(end[1])}"/>` + label(c[0], 78, "halten");
  }

  /* ================================================================ CORE ================================================================ */

  function plankDraw(k) {
    const S = [200, 150], T = [58, 196], E = [200, 194];
    const hFull = [S[0] + (T[0] - S[0]) * 0.55, S[1] + (T[1] - S[1]) * 0.55];
    const H = [hFull[0], hFull[1] + 18 * (1 - k)];
    const head = [S[0] + 19, S[1] - 6];
    return GROUND + line(S, E, "a-limb") + line(E, [E[0] + 34, E[1]], "a-limb") + poly([S, H, T], "a-body") + line(T, [T[0] - 8, T[1] + 2], "a-body") +
      line(S, head, "a-neck") + dot(head, 12, "a-head") +
      (k > 0.85 ? `<line class="a-cable" x1="${S[0] + 4}" y1="${S[1] - 6}" x2="${T[0]}" y2="${T[1] - 6}" stroke-dasharray="4 4"/>` : "");
  }
  const plankTl = (p) => (p < 0.2 ? 0 : p < 0.38 ? ease((p - 0.2) / 0.18) : p < 0.84 ? 1 : p < 0.96 ? 1 - ease((p - 0.84) / 0.12) : 0);

  function sidePlankDraw(k) {
    const S = [96, 148], F = [252, 196];
    const hFull = [S[0] + (F[0] - S[0]) * 0.5, S[1] + (F[1] - S[1]) * 0.5];
    const H = [hFull[0], hFull[1] + 28 * (1 - k)];
    const head = [S[0] - 4, S[1] - 22];
    return GROUND + line([88, 196], [118, 196], "a-limb") + line(S, [92, 192], "a-limb") + poly([S, H, F], "a-body") + line(F, [F[0] + 12, F[1]], "a-body") +
      dot(head, 12, "a-head") + line(S, [S[0] + 4, S[1] - 48], "a-limb a-far");
  }

  function russianDraw(k, p) {
    const th = Math.sin(p * Math.PI * 4);
    const cx = 160, S = [160, 110];
    const w = 24 * Math.cos(th * 0.8);
    const hands = [cx + 44 * th, 140];
    let svg = GROUND;
    svg += line([cx, 164], [cx - 26, 192], "a-body") + line([cx, 164], [cx + 26, 192], "a-body") + line([cx - 26, 192], [cx - 26, 198], "a-body") + line([cx + 26, 192], [cx + 26, 198], "a-body");
    svg += line([cx, 164], S, "a-torso") + line([cx - w, S[1]], [cx + w, S[1]], "a-body") + dot([cx + 6 * th, 90], 12, "a-head");
    svg += line([cx - w, S[1]], hands, "a-limb") + line([cx + w, S[1]], hands, "a-limb") + dot(hands, 11, "a-hand");
    return svg;
  }

  function legRaiseDraw(k) {
    const th = mix(14, 90, k);
    const H = [124, 192];
    const foot = [H[0] + 104 * Math.cos(rad(th)), H[1] - 104 * Math.sin(rad(th))];
    const knee = [H[0] + 52 * Math.cos(rad(th)), H[1] - 52 * Math.sin(rad(th))];
    return GROUND + line([60, 192], H, "a-torso") + dot([42, 190], 12, "a-head") + line([68, 194], [118, 196], "a-limb") + poly([H, knee, foot], "a-body");
  }

  function abWheelDraw(k) {
    const K = [96, 194];
    const Hp = [mix(104, 160, k), mix(152, 186, k)], Sp = [mix(150, 212, k), mix(126, 178, k)], W = [mix(152, 268, k), 190];
    const head = [Sp[0] + 16, Sp[1] - 8 * (1 - k) - 4];
    return GROUND + poly([K, Hp, Sp], "a-body") + line(K, [K[0] - 22, 197], "a-body") + line(Sp, W, "a-limb") + dot(head, 12, "a-head") +
      `<circle class="a-hand" cx="${f1(W[0])}" cy="${f1(W[1])}" r="9"/>`;
  }

  /* ================================================================ ARME / SCHULTER ================================================================ */

  function pushdownDraw(k) {
    const f = fig({ H: [150, 96], torso: 6, legs: [{ ankle: [150, 196] }], arms: [{ upper: -4, fore: mix(118, 6, k) }] });
    const hand = f.arms[0].hand;
    return GROUND + line([262, 24], [262, 200], "a-prop") + dot([252, 28], 7, "a-prop-fill") + line([252, 28], hand, "a-cable") + f.svg + dot(hand, 6, "a-hand");
  }

  function overheadTriDraw(k) {
    const f = fig({ H: [150, 142], torso: 0, legs: [{ thigh: 90, shin: 0 }], arms: [{ upper: 168, fore: mix(-14, 168, k) }] });
    return GROUND + rect(116, 146, 70, 8, "a-prop") + line([116, 146], [116, 84], "a-prop") + f.svg + dot(f.arms[0].hand, 8, "a-hand");
  }

  function lateralDraw(k) {
    const a = mix(6, 86, k);
    const f = ffig({ H: [160, 110], legs: { l: { thigh: 4, shin: 2 }, r: { thigh: 4, shin: 2 } }, arms: { l: { upper: a, fore: a - 4 }, r: { upper: a, fore: a - 4 } } });
    return GROUND + f.svg + dot(f.arms.l.hand, 7, "a-hand") + dot(f.arms.r.hand, 7, "a-hand");
  }

  function pressDraw(k) {
    const hip = [160, 146];
    const leg = (side) => { const K = [hip[0] + side * 22, hip[1] + 6]; return { knee: K, ankle: [K[0] + side * 3, K[1] + 46] }; };
    const f = ffig({ H: hip, legs: { l: leg(-1), r: leg(1) },
      arms: S => ({ l: { hand: [S[0] - mix(36, 20, k), S[1] - mix(16, 62, k)] }, r: { hand: [S[0] + mix(36, 20, k), S[1] - mix(16, 62, k)] } }) });
    const L = f.arms.l.hand, R = f.arms.r.hand;
    return GROUND + rect(120, 152, 80, 8, "a-prop") + f.svg + line(L, R, "a-prop") + dot(L, 8, "a-hand") + dot(R, 8, "a-hand");
  }

  function reverseFlyDraw(k) {
    const hip = [160, 146];
    const leg = (side) => { const K = [hip[0] + side * 22, hip[1] + 6]; return { knee: K, ankle: [K[0] + side * 3, K[1] + 46] }; };
    const f = ffig({ H: hip, legs: { l: leg(-1), r: leg(1) },
      arms: S => ({ l: { hand: [S[0] - mix(10, 78, k), S[1] + mix(18, 4, k)] }, r: { hand: [S[0] + mix(10, 78, k), S[1] + mix(18, 4, k)] } }) });
    return GROUND + rect(120, 152, 80, 8, "a-prop") + f.svg + dot(f.arms.l.hand, 7, "a-hand") + dot(f.arms.r.hand, 7, "a-hand");
  }

  /* ================================================================ EMOM / SPRÜNGE ================================================================ */

  function pullUpDraw(k) {
    const cx = 160, barY = 32;
    const sy = mix(92, 54, k);
    const hands = [[cx - 36, barY], [cx + 36, barY]];
    let svg = `<line class="a-prop" x1="96" y1="${barY}" x2="224" y2="${barY}" style="stroke-width:4"/>`;
    const Sl = [cx - 17, sy], Sr = [cx + 17, sy];
    const H = [cx, sy + 58];
    svg += line([cx - 8, H[1]], [cx - 9, H[1] + 56], "a-body") + line([cx + 8, H[1]], [cx + 9, H[1] + 54], "a-body");
    svg += line([cx, sy], H, "a-torso");
    [[Sl, hands[0], -1], [Sr, hands[1], 1]].forEach(([s, h, side]) => { svg += poly([s, jointOut(s, h, D.upper, D.fore, side), h], "a-limb"); });
    svg += dot([cx, sy - 24], 12, "a-head");
    return svg;
  }

  function pushUpDraw(k) {
    const hand = [190, 196], T = [58, 196];
    const S = [mix(190, 196, k), mix(136, 176, k)];
    const E = joint(S, hand, D.upper, D.fore, false);
    const Hh = [S[0] + (T[0] - S[0]) * 0.55, S[1] + (T[1] - S[1]) * 0.55];
    const head = [S[0] + 17, S[1] - 7];
    return GROUND + poly([S, Hh, T], "a-body") + line(T, [T[0] - 8, T[1] + 2], "a-body") + line(S, head, "a-neck") + dot(head, 12, "a-head") + poly([S, E, hand], "a-limb");
  }

  function ropeDraw(k, p) {
    const hop = 10 * Math.max(0, Math.sin(p * Math.PI * 8));
    const f = fig({ H: [150, 96 - hop], torso: 2, legs: [{ ankle: [150, 196 - hop] }], arms: S => [{ hand: [S[0] + 30, S[1] + 36], right: false }] });
    const hand = f.arms[0].hand;
    const ang = p * Math.PI * 8;
    const c = [hand[0] - 14, hand[1] - 2];
    const orbit = [c[0] + 44 * Math.sin(ang), c[1] - 78 * Math.cos(ang)];
    return GROUND + scaled(`<ellipse class="a-prop" cx="${f1(c[0])}" cy="${f1(c[1])}" rx="44" ry="78" stroke-dasharray="3 5"/>` + f.svg + dot(orbit, 5, "a-hand"), 0.88);
  }

  function boxJumpDraw(k, p) {
    const gA = [138, 196], bA = [218, 160];
    let H, A, torso, arms;
    const stand = (a) => [a[0], a[1] - 100];
    const crouch = [118, 138];
    if (p < 0.14) { const u = ease(p / 0.14); H = mix(stand(gA), crouch, u); A = gA; torso = mix(4, 40, u); arms = [{ upper: mix(5, -50, u), fore: mix(5, -50, u) }]; }
    else if (p < 0.38) { const u = (p - 0.14) / 0.24; H = add(mix(crouch, stand(bA), ease(u)), [0, -26 * Math.sin(Math.PI * u)]); A = add(mix(gA, bA, ease(u)), [0, -30 * Math.sin(Math.PI * u)]); torso = mix(40, 6, u); arms = [{ upper: mix(-50, 120, u), fore: mix(-50, 120, u) }]; }
    else if (p < 0.56) { H = stand(bA); A = bA; torso = 4; arms = [{ upper: 5, fore: 5 }]; }
    else if (p < 0.78) { const u = ease((p - 0.56) / 0.22); H = mix(stand(bA), stand(gA), u); A = mix(bA, gA, u); torso = 4; arms = [{ upper: 5, fore: 5 }]; }
    else { H = stand(gA); A = gA; torso = 4; arms = [{ upper: 5, fore: 5 }]; }
    const f = fig({ H, torso, legs: [{ ankle: A }], arms });
    return GROUND + scaled(rect(190, 160, 70, 40, "a-prop") + f.svg, 0.78);
  }
  const boxText = (p) => (p < 0.14 ? "Ausholen: leicht in die Hocke, Arme nach hinten" : p < 0.38 ? "Explosiv hochspringen" : p < 0.56 ? "Weich landen und aufrichten" : p < 0.78 ? "Runtersteigen, nicht runterspringen" : "Kurz sammeln, dann wieder von vorn");

  /* ================================================================ MOBILITY ================================================================ */

  function seatedFoldDraw(k) {
    const H = [96, 188];
    const f = fig({ H, torso: mix(2, 82, k), head: mix(2, 88, k), legs: [{ thigh: 90, shin: 90, foot: 20 }],
      arms: S => [{ hand: mix([H[0] + 22, 186], [200, 180], k), right: true }] });
    return GROUND + f.svg;
  }

  function lyingHamDraw(k) {
    const a = mix(94, 166, k);
    const H = [136, 190];
    const f = fig({ H, torso: -90, head: -90, legs: [{ thigh: 90, shin: 90, far: true }, { thigh: a, shin: a, foot: a + 90 }],
      arms: S => [{ hand: [S[0] + 48, S[1] - 22], right: true }] });
    const A = f.legs[1].A;
    return GROUND + f.svg + line(f.arms[0].hand, A, "a-cable");
  }

  function heelSitDraw(k) {
    const K = [168, 194], A = [112, 195];
    const H = [mix(126, 178, k), mix(172, 144, k)];
    const t = mix(6, -20, k);
    const f = fig({ H, torso: t, head: t, legs: [], arms: [{ upper: mix(30, -25, k), fore: mix(60, -15, k) }] });
    return GROUND + poly([H, K, A], "a-body") + line(A, [A[0] - 14, A[1]], "a-body") + f.svg;
  }

  function ninetyDraw(k) {
    const s = mix(1, -1, k);
    const C = [160, 110];
    const F1 = [C[0] + s * 12, C[1] + 48], F2 = [F1[0] + s * 48, F1[1]];
    const B1 = [C[0] - s * 48, C[1] + 8], B2 = [B1[0], B1[1] - 48];
    const head = [C[0] + s * 6, C[1] - 52];
    return poly([C, F1, F2], "a-body") + poly([C, B1, B2], "a-body") + line(C, [C[0] + s * 4, C[1] - 32], "a-torso") + dot(head, 12, "a-head") +
      line([C[0] - 18, C[1] - 28], [C[0] + 18, C[1] - 28], "a-limb") + label(160, 214, "Blick von oben");
  }

  function pigeonDraw(k) {
    const H = [140, 176];
    const t = mix(2, 78, k);
    const f = fig({ H, torso: t, head: t + 10, legs: [{ thigh: 74, shin: -80, foot: -10 }, { thigh: -82, shin: -88, foot: -100 }],
      arms: S => [{ hand: mix([S[0] + 8, 196], [S[0] + 52, 197], k), right: true }] });
    return GROUND + f.svg;
  }

  function butterflyDraw(k) {
    const H = [160, 172];
    const sy = H[1] - mix(58, 38, k);
    const kx = mix(50, 56, k), ky = mix(176, 190, k);
    let svg = GROUND;
    [-1, 1].forEach(side => {
      const K = [H[0] + side * kx, ky], A = [H[0] + side * 9, 192];
      svg += poly([[H[0] + side * 8, H[1]], K, A], "a-body");
    });
    svg += line([H[0], H[1]], [H[0], sy], "a-torso") + dot([H[0], sy - mix(20, 14, k)], 12, "a-head");
    [-1, 1].forEach(side => {
      const sh = [H[0] + side * 17, sy], hand = [H[0] + side * 12, 188];
      svg += poly([sh, jointOut(sh, hand, D.upper, D.fore, side), hand], "a-limb");
    });
    return svg;
  }

  /* ================================================================ ERGO ================================================================ */

  function rowErgDraw(k, p) {
    // k: 0 = Catch (vorn), 1 = Finish (hinten); Figur schaut nach rechts zum Schwungrad
    const u = p < 0.4 ? ease(p / 0.4) : p < 0.5 ? 1 : p < 0.9 ? 1 - ease((p - 0.5) / 0.4) : 0;
    const Hx = mix(190, 128, u), torso = mix(30, -22, u);
    const f = fig({ H: [Hx, 176], torso, legs: [{ ankle: [226, 184], foot: 70 }], arms: S => [{ hand: [S[0] + mix(52, 20, ease(clamp01((u - 0.45) / 0.55))), S[1] + mix(8, 12, u)], right: false }] });
    const hand = f.arms[0].hand;
    return GROUND + line([70, 190], [250, 190], "a-prop") + rect(Hx - 14, 182, 28, 6, "a-prop") + `<circle class="a-prop" cx="262" cy="172" r="20"/>` +
      line(hand, [244, 174], "a-cable") + f.svg + dot(hand, 5, "a-hand") + line([224, 188], [236, 176], "a-prop");
  }

  function skiErgDraw(k, p) {
    const H = [132 - 6 * k, 98 + 22 * k];
    const f = fig({ H, torso: mix(4, 62, k), head: mix(4, 40, k), legs: [{ ankle: [136, 196] }],
      arms: S => [{ hand: mix([S[0] + 26, S[1] - 56], [H[0] + 8, H[1] + 54], k), right: false }] });
    const hand = f.arms[0].hand;
    const sc = (q) => [160 + (q[0] - 160) * 0.84, 200 + (q[1] - 200) * 0.84];
    return GROUND + line([262, 14], [262, 200], "a-prop") + rect(252, 10, 20, 16, "a-prop") + line([260, 26], sc(hand), "a-cable") + scaled(f.svg + dot(hand, 5, "a-hand"), 0.84);
  }

  /* ================================================================ Registrierung ================================================================ */

  const LIST = [
    // Mobility zuerst (spezifische Namen)
    mk("seatedFold", /Sitzende Vorbeuge/i, "Sitzende Vorbeuge", 9000, seatedFoldDraw,
      ["Langsam aus der Hüfte nach vorn beugen", "Halten, bei jeder Ausatmung ein Stück tiefer", "Wieder aufrichten", "Rücken lang machen"],
      ["Setz dich mit gestreckten Beinen hin, die Füße sind angezogen.", "Mach den Rücken lang und beuge dich aus der Hüfte nach vorn.", "Greif zu den Füßen oder zum Schienbein. Jede Ausatmung darf ein Stück tiefer gehen.", "60 Sekunden ruhig weiteratmen."],
      ["Rücken nicht rund pressen. Erreichst du die Füße nicht, halte dich am Schienbein.", "Es soll ziehen, aber nicht wehtun."], holdTl),
    mk("lyingHam", /Beinrückseite in Rückenlage/i, "Beinrückseite in Rückenlage", 9000, lyingHamDraw,
      ["Bein gestreckt nach oben heben", "Halten, Fußspitze zu dir ziehen", "Langsam ablegen", "Seite wechseln"],
      ["Leg dich auf den Rücken, das Gegenbein bleibt flach am Boden.", "Streck ein Bein senkrecht nach oben. Mit Handtuch oder Band um den Fuß oder mit den Händen am Oberschenkel.", "Zieh die Fußspitze zu dir und halte 45 Sekunden.", "Seite wechseln."],
      ["Das Knie muss nicht ganz durchgestreckt sein. Wichtiger ist, dass der Rücken flach bleibt."], holdTl),
    mk("heelSit", /Fersensitz/i, "Fersensitz mit Beckenheben", 9000, heelSitDraw,
      ["Becken langsam nach oben und vorn heben", "Halten, Oberschenkelvorderseite dehnt sich", "Zurück in den Fersensitz", "Ruhig atmen"],
      ["Setz dich in den Fersensitz, der Fußspann liegt am Boden.", "Heb das Becken langsam an, bis es über den Knien oder etwas davor ist. Der Oberkörper lehnt leicht zurück.", "45 Sekunden halten, dann ablassen."],
      ["Schmerzen die Knie, leg ein Handtuch unter oder geh nur halb hoch.", "Hände dürfen hinter dem Körper abstützen."], holdTl),
    mk("ninetyNinety", /90\/90/i, "90/90 Hüftrotation", 7000, ninetyDraw,
      ["Knie nach links schwenken", "Kurz halten", "Knie nach rechts schwenken", "Aufrecht bleiben"],
      ["Setz dich auf den Boden, ein Bein vorn 90° gebeugt, das andere seitlich 90°.", "Oberkörper aufrecht, dann beide Knie auf die andere Seite schwenken.", "8 Wechsel je Seite, ruhig und ohne Schwung."],
      ["Wenn die Hüfte nicht flach auf dem Boden bleibt, stütz dich mit den Händen ab."], rep),
    mk("pigeon", /Taube/i, "Taube", 9000, pigeonDraw,
      ["Mit dem Oberkörper nach vorn sinken", "Halten, Gesäß und Außenseite der Hüfte dehnen", "Langsam aufrichten", "Seite wechseln"],
      ["Das vordere Knie liegt waagerecht vor dir, das hintere Bein streckst du lang nach hinten.", "Beuge dich mit dem Oberkörper nach vorn auf die Unterarme.", "60 Sekunden pro Seite halten und ruhig atmen."],
      ["Wenn du mit dem Gesäß in der Luft hängst, leg ein Kissen unter.", "Kein Schmerz im Knie: dann den Fuß näher zum Körper ziehen."], holdTl),
    mk("butterfly", /Schmetterling/i, "Schmetterling", 9000, butterflyDraw,
      ["Knie nach unten sinken lassen, etwas vorbeugen", "Halten, Innenseite der Oberschenkel dehnt sich", "Langsam aufrichten", "Fersen nah am Körper"],
      ["Setz dich aufrecht hin, die Fußsohlen liegen zusammen.", "Zieh die Fersen nah zum Körper und lass die Knie locker nach unten sinken.", "Mit geradem Rücken etwas nach vorn beugen. 60 Sekunden halten."],
      ["Nicht mit den Händen auf die Knie drücken."], holdTl),
    // Beine
    mk("wallball", /Wallball/i, "Wallball", 4800, wallballDraw,
      ["Tief in die Kniebeuge, Ball vor der Brust", "Unten kurz stabil", "Explosiv hoch und den Ball an die Wand werfen", "Fangen und direkt wieder in die Hocke"],
      ["Halte den Ball vor der Brust, die Füße stehen schulterbreit.", "Geh tief in die Kniebeuge.", "Drück dich explosiv hoch und wirf den Ball an die Wand, Ziel über Kopfhöhe.", "Fang ihn weich und geh direkt wieder in die Hocke."],
      ["Der Rücken bleibt gerade, die Kraft kommt aus den Beinen."]),
    mk("squatFront", /Kniebeuge mit Zusatz/i, "Kniebeuge mit Zusatzgewicht", 5000, squatDraw(true), SQUAT_TEXT,
      ["Halte das Gewicht (Ball, Kettlebell, Sandsack) vor der Brust, Füße schulterbreit.", "Hüfte nach hinten und unten, Brust bleibt oben.", "Tief, bis die Oberschenkel waagerecht sind, dann mit den Fersen nach oben drücken."],
      ["Knie zeigen in die Richtung der Zehen und kippen nicht nach innen."]),
    mk("squat", /Kniebeuge/i, "Kniebeuge (Stange auf dem Rücken)", 5200, squatDraw(false), SQUAT_TEXT,
      ["Die Stange liegt auf dem oberen Rücken, nicht auf dem Halswirbel. Füße schulterbreit, Zehen leicht nach außen.", "Bauch anspannen, tief einatmen und die Brust raus.", "Hüfte nach hinten und unten, Knie zeigen in Richtung der Zehen.", "Mit den Fersen kräftig nach oben drücken."],
      ["Wird der Rücken rund, ist das Gewicht zu schwer.", "Schmerzt das Knie, geh weniger tief."]),
    mk("deadlift", /Kreuzheben/i, "Rumänisches Kreuzheben", 5200, deadliftDraw,
      ["Hüfte nach hinten schieben, Oberkörper kippt nach vorn", "Unten: Dehnung hinten am Oberschenkel", "Hüfte nach vorn schieben und aufrichten", "Oben: Po fest"],
      ["Stange vor den Oberschenkeln, Rücken gerade, Knie leicht gebeugt.", "Schieb die Hüfte nach hinten. Die Stange gleitet nah an den Beinen bis unter die Knie.", "Spür die Dehnung hinten am Oberschenkel, dann schieb die Hüfte nach vorn und richte dich auf."],
      ["Der Rücken bleibt die ganze Zeit gerade, der Blick geht schräg nach unten."]),
    mk("hipThrust", /Hip Thrust/i, "Hip Thrust", 4800, hipThrustDraw,
      ["Hüfte hochdrücken, bis Schulter, Hüfte und Knie eine Linie bilden", "Oben: Po fest anspannen", "Langsam ablassen", "Unten kurz Spannung halten"],
      ["Der obere Rücken liegt auf der Bank, die Füße stehen hüftbreit.", "Kinn leicht zur Brust, Rippen bleiben unten.", "Drück die Hüfte hoch, bis Schulter, Hüfte und Knie eine Linie bilden. 1 Sekunde halten.", "Langsam ablassen."],
      ["Der Po arbeitet, nicht der untere Rücken. Kein Hohlkreuz."]),
    mk("adductorIn", /Adduktoren Innenseite|Adduktoren \(Innen/i, "Adduktoren (Innenseite) an der Maschine", 5000, adductionDraw(true),
      ["Beine kontrolliert zusammenführen", "Kurz halten", "Langsam öffnen (3 Sekunden)", "Nicht fallen lassen"],
      ["Setz dich gerade hin, die Beine liegen außen an den Polstern.", "Führ die Beine ruhig zusammen und halt kurz.", "Lass sie langsam wieder auseinandergehen."], ["Kein Schwung. Das Gewicht darf nicht zurückschlagen."]),
    mk("adductorOut", /Adduktoren Außenseite|Adduktoren Aussenseite/i, "Abduktoren (Außenseite) an der Maschine", 5000, adductionDraw(false),
      ["Beine kontrolliert nach außen öffnen", "Kurz halten", "Langsam zusammenführen (3 Sekunden)", "Nicht fallen lassen"],
      ["Setz dich gerade hin, die Beine liegen innen an den Polstern.", "Drück die Beine nach außen und halt kurz.", "Lass sie langsam wieder zusammengehen."], ["Rücken an der Lehne lassen, Hüfte bleibt ruhig."]),
    mk("calfRaise", /Wadenheben/i, "Wadenheben auf der Stufe", 4800, calfRaiseDraw(false),
      ["Ganz hoch auf die Zehenspitzen", "Oben 1 Sekunde halten", "Langsam absenken (3 Sekunden)", "Unten die Wade dehnen"],
      ["Stell den Ballen auf die Stufenkante, die Fersen hängen frei.", "Knie gestreckt, drück dich ganz hoch auf die Zehenspitzen. 1 Sekunde halten.", "Lass die Fersen in 3 Sekunden bis unter die Stufe sinken."],
      ["Das langsame Absenken ist der wichtigste Teil, es schützt die Achillessehne."]),
    mk("legExtension", /Beinstrecker/i, "Beinstrecker", 4800, legExtensionDraw,
      ["Bein gestreckt anheben", "Oben 1 Sekunde anspannen", "Langsam senken (3 Sekunden)", "Unten kurz entspannen"],
      ["Stell die Lehne so ein, dass die Knie an der Sitzkante sitzen. Das Polster liegt knapp über den Knöcheln.", "Streck die Beine, oben kurz anspannen.", "Langsam zurück in 3 Sekunden."], ["Nicht mit Schwung. Bei Kniebeschwerden das Gewicht senken."]),
    mk("legCurl", /Beinbeuger/i, "Beinbeuger (liegend)", 4800, legCurlDraw,
      ["Fersen zum Po ziehen", "Oben anspannen", "Langsam strecken (3 Sekunden)", "Hüfte bleibt unten"],
      ["Leg dich auf den Bauch, das Polster liegt knapp über den Fersen.", "Zieh die Fersen zum Po, die Hüfte bleibt am Polster.", "Lass die Beine in 3 Sekunden wieder los."], ["Wenn die Hüfte hochkommt, ist das Gewicht zu schwer."]),
    mk("splitJump", /Sprung-Ausfallschritt/i, "Sprung-Ausfallschritt (Bein hinten auf der Bank)", 5600, splitJumpDraw,
      (p) => (p < 0.4 ? "Langsam in die Tiefe sinken" : p < 0.5 ? "Explosiv hochspringen (nur wenn das Knie ruhig ist)" : p < 0.9 ? "Weich landen und kontrolliert absenken" : "Oben stabil stehen"),
      ["Der hintere Fuß liegt auf der Bank, der vordere steht einen großen Schritt davor.", "Senk dich ab, das vordere Knie bleibt über dem Fuß.", "Nur wenn das Knie ruhig ist: Spring explosiv hoch, lande weich und senk dich sofort wieder ab."],
      ["Die Bank muss stabil sein. Bei Knieschmerz die Sprünge weglassen und nur absenken."]),
    mk("lunge", /Ausfallschritt/i, "Ausfallschritt", 5000, lungeDraw(true),
      ["Hinteres Knie Richtung Boden sinken", "Unten kurz halten", "Mit dem vorderen Fuß hochdrücken", "Aufrecht stehen"],
      ["Mach einen großen Schritt nach vorn, der Oberkörper bleibt aufrecht.", "Senk das hintere Knie Richtung Boden, das vordere Knie bleibt über dem Fuß.", "Drück dich mit dem vorderen Fuß zurück nach oben."], ["Das vordere Knie kippt nicht nach innen."]),
    mk("tibialis", /Schienbeinheber/i, "Schienbeinheber", 3600, tibialisDraw,
      ["Zehen zu den Schienbeinen hochziehen", "Oben kurz halten", "Langsam absenken", "Fersen bleiben am Boden"],
      ["Lehn den Rücken an die Wand, die Füße stehen einen Schritt davor.", "Die Fersen bleiben am Boden, du ziehst die Zehen so hoch es geht.", "Kurz halten und langsam absenken."], ["Das schützt Schienbein und Achillessehne beim Laufen."]),
    mk("wallSit", /Wandsitzen/i, "Wandsitzen", 6000, wallSitDraw,
      ["Rücken an der Wand, Oberschenkel waagerecht", "Halten, Gewicht auf den Fersen", "Halten", "Gleich ist es geschafft"],
      ["Rücken an die Wand, Füße einen Schritt davor.", "Rutsch runter, bis die Knie 90° gebeugt sind und genau über den Knöcheln stehen.", "Halte die Position (zum Beispiel 75 Sekunden). Hände nicht auf die Oberschenkel legen."], ["Die Knie bleiben über den Füßen und fallen nicht nach innen."], (p) => 1),
    // Core
    mk("sidePlank", /Seitlicher Plank|Seitstütz/i, "Seitlicher Plank", 7000, sidePlankDraw,
      (p, k) => (k < 0.5 ? "Hüfte hängt durch: noch nicht richtig" : "Hüfte hoch: Schulter, Hüfte und Füße eine Linie"),
      ["Leg dich auf die Seite, der Unterarm liegt unter der Schulter.", "Heb die Hüfte, bis dein Körper eine gerade Linie bildet.", "Halte 60 Sekunden pro Seite und atme normal."], ["Die Hüfte sinkt nicht ab und der Körper dreht sich nicht nach vorn."], plankTl),
    mk("plank", /Plank/i, "Plank (Unterarmstütz)", 7000, plankDraw,
      (p, k) => (k < 0.5 ? "Falsch: Hüfte hängt durch" : "Richtig: Körper in einer geraden Linie"),
      ["Ellbogen genau unter den Schultern, Unterarme auf dem Boden.", "Körper von Kopf bis Ferse in einer Linie, Bauch und Po fest.", "Normal atmen, 60 Sekunden halten."], ["Po nicht hochstrecken und nicht durchhängen lassen.", "Blick auf den Boden, Nacken lang."], plankTl),
    mk("russianTwist", /Russian Twist/i, "Russian Twist", 5200, russianDraw, (p) => (Math.sin(p * Math.PI * 4) > 0 ? "Oberkörper nach rechts drehen" : "Oberkörper nach links drehen"),
      ["Setz dich auf, lehn den Oberkörper leicht zurück. Die Füße sind angehoben oder am Boden.", "Der Rücken bleibt lang, die Brust offen.", "Dreh den Oberkörper (nicht nur die Arme) von Seite zu Seite."], ["Zu schwer? Stell die Füße auf den Boden."], (p) => 0),
    mk("legRaise", /Leg Raise|Beinheben/i, "Leg Raises", 5400, legRaiseDraw,
      ["Gestreckte Beine nach oben heben", "Oben kurz halten", "Langsam absenken (3 Sekunden)", "Rücken bleibt am Boden"],
      ["Leg dich auf den Rücken, die Hände liegen neben dem Körper oder unter dem Po.", "Heb die gestreckten Beine, bis sie senkrecht stehen.", "Senk sie langsam, ohne ins Hohlkreuz zu fallen."], ["Hebt der Rücken ab, stoppe die Beine früher."]),
    mk("abWheel", /Bauchroller/i, "Bauchroller", 6000, abWheelDraw,
      ["Langsam ausrollen, Bauch bleibt fest", "Nur so weit, wie der Rücken stabil bleibt", "Mit dem Bauch zurückziehen", "Kurz sammeln"],
      ["Knie dich hin, das Rad steht direkt vor den Knien.", "Bauch fest, Po leicht nach vorn, Rücken stabil.", "Roll nur so weit aus, wie du den Rücken stabil hältst.", "Zieh dich mit dem Bauch (nicht dem Rücken) zurück."], ["Fang mit kleinen Strecken an und steigere sie über Wochen."]),
    // Arme / Schulter
    mk("pushdown", /Trizeps vor|Trizepsdrücken/i, "Trizeps vor dem Körper (Kabel)", 4800, pushdownDraw,
      ["Unterarme nach unten strecken", "Unten anspannen", "Langsam zurück bis 90°", "Ellbogen bleiben am Körper"],
      ["Steh aufrecht vor dem hohen Kabel, die Ellbogen sind an den Rippen.", "Streck die Unterarme nach unten, die Ellbogen bewegen sich nicht.", "Lass die Hände langsam bis auf 90° zurückkommen."], ["Nicht mit dem Oberkörper nach unten drücken."]),
    mk("overheadTri", /Trizeps hinter|Überkopf/i, "Trizeps hinter dem Körper (Überkopf)", 5200, overheadTriDraw,
      ["Arme nach oben strecken", "Oben anspannen", "Langsam hinter den Kopf absenken", "Ellbogen zeigen nach oben"],
      ["Halte Griff oder Kurzhantel mit beiden Händen hinter dem Kopf, die Ellbogen zeigen nach oben.", "Streck die Arme nach oben, die Oberarme bleiben nah am Kopf.", "Senk langsam wieder hinter den Kopf."], ["Rippen bleiben unten, kein Hohlkreuz."]),
    mk("lateral", /Seitheben/i, "Seitheben", 5000, lateralDraw,
      ["Arme seitlich bis auf Schulterhöhe heben", "Oben kurz halten", "Langsam absenken (3 Sekunden)", "Ellbogen leicht gebeugt"],
      ["Steh aufrecht mit leichten Kurzhanteln, die Ellbogen sind leicht gebeugt.", "Heb die Arme seitlich bis auf Schulterhöhe, nicht höher.", "Senk sie in 3 Sekunden wieder ab."], ["Kein Schwung aus dem Rücken. Lieber leichter."]),
    mk("press", /Schulterdrücken/i, "Schulterdrücken", 5000, pressDraw,
      ["Gewichte nach oben drücken", "Oben kurz halten", "Langsam zurück auf Schulterhöhe", "Rumpf bleibt fest"],
      ["Die Hanteln liegen auf Schulterhöhe, die Ellbogen leicht vor dem Körper.", "Drück sie nach oben, bis die Arme fast gestreckt sind.", "Senk sie kontrolliert zurück."], ["Bauch anspannen, kein Hohlkreuz."]),
    mk("reverseFly", /Reverse Butterfly|Hintere Schulter|Reverse Flys/i, "Hintere Schulter (Reverse Butterfly)", 5000, reverseFlyDraw,
      ["Arme nach außen öffnen, Schulterblätter zusammen", "Hinten kurz halten", "Langsam zurück nach vorn", "Brust bleibt am Polster"],
      ["Setz dich mit der Brust an das Polster, die Griffe sind vor dir.", "Öffne die Arme im Bogen nach außen und zieh die Schulterblätter zusammen.", "Lass die Arme langsam wieder nach vorn kommen."], ["Nicht die Schultern hochziehen."]),
    // EMOM / Sprünge
    mk("pullUp", /Klimmzüg/i, "Klimmzug", 5400, pullUpDraw,
      ["Hochziehen, bis das Kinn über der Stange ist", "Oben kurz halten", "Langsam ablassen", "Unten: Schultern nach unten ziehen"],
      ["Greif die Stange etwas weiter als schulterbreit, Schultern nach unten.", "Zieh dich hoch, bis das Kinn über der Stange ist.", "Lass dich langsam wieder ab, bis die Arme fast gestreckt sind."], ["Mit Gummiband: leg es unter die Knie. Kein Schwung aus den Beinen."]),
    mk("pushUp", /Liegestütz/i, "Liegestütz", 4800, pushUpDraw,
      ["Brust Richtung Boden", "Unten kurz", "Hochdrücken bis die Arme gestreckt sind", "Körper bleibt eine Linie"],
      ["Hände unter den Schultern, Körper in einer geraden Linie.", "Ellbogen etwa 45° nach hinten, die Brust geht zum Boden.", "Drück dich hoch, bis die Arme gestreckt sind."], ["Die Hüfte hängt nicht durch und ragt nicht hoch."]),
    mk("rope", /Seilspring/i, "Seilspringen", 4800, ropeDraw,
      (p) => "Kleine, schnelle Sprünge auf den Fußballen, das Seil dreht sich aus den Handgelenken",
      ["Halte die Ellbogen am Körper, die Hände etwa auf Hüfthöhe.", "Das Seil dreht sich aus den Handgelenken, nicht aus den Schultern.", "Spring nur wenige Zentimeter hoch und lande leise auf den Fußballen."], ["Kurzer Bodenkontakt. Locker weiteratmen."], (p) => 0),
    mk("boxJump", /Boxjump/i, "Boxjump", 7000, boxJumpDraw, boxText,
      ["Hol mit den Armen Schwung und geh leicht in die Hocke.", "Spring explosiv auf die Box und lande mit beiden Füßen mittig, Knie leicht gebeugt.", "Steh aufrecht auf, dann steig herunter. Nicht runterspringen."], ["Box nur knie- bis oberschenkelhoch wählen. Runtersteigen schont Achillessehne und Knie."], (p) => 0),
    // Ergo
    mk("rowErg", /Rudern/i, "Rudergerät", 4400, rowErgDraw,
      (p) => (p < 0.4 ? "Drive: erst Beine drücken, dann Oberkörper, dann Arme" : p < 0.5 ? "Finish: Griff am Brustbein" : p < 0.9 ? "Zurück: Arme, Oberkörper, dann Knie" : "Catch: Beine gebeugt, Arme gestreckt"),
      ["Catch: Knie gebeugt, Arme gestreckt, Oberkörper leicht vor.", "Drive: Erst die Beine drücken, dann den Oberkörper nach hinten, zuletzt die Arme zum Brustbein.", "Rückweg in umgekehrter Reihenfolge: Arme, Oberkörper, dann die Knie."], ["Der Rücken bleibt gerade. 60 % der Kraft kommt aus den Beinen."], (p) => 0),
    mk("skiErg", /Ski\s?Erg/i, "SkiErg", 3800, skiErgDraw,
      (p) => (p < 0.4 ? "Mit gestreckten Armen nach unten ziehen, Hüfte beugen" : p < 0.5 ? "Unten: Griffe an den Oberschenkeln" : p < 0.9 ? "Aufrichten, Arme wieder nach oben" : "Oben: Arme gestreckt"),
      ["Steh schulterbreit, die Arme sind oben.", "Beuge Hüfte und Knie leicht und zieh die Griffe mit gestreckten Armen nach unten.", "Richte dich wieder auf und bring die Arme nach oben."], ["Die Kraft kommt aus Hüfte und Rumpf, nicht nur aus den Armen."]),
  ];

  register(LIST);
})();
