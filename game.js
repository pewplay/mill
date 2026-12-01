// ================================================================
//  MILL — PewPlay
//  @bg #2b1d12
//  @accent #e8b04a
//  @files art.js
//  Il filetto (Nine Men's Morris): piazza nove pedine, poi muovile;
//  ogni tris toglie una pedina all'avversario. Volo con tre pedine.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, easeInOut } = PP;
  const A = PP.art;

  const GAME_ID = 'mill';
  const OPP = [
    { label: 'Easy', desc: 'Looks one move ahead' },
    { label: 'Normal', desc: 'Sees your next reply' },
    { label: 'Hard', desc: 'Plans several moves ahead' },
    { label: '2 players', desc: 'Take turns on one device' },
  ];
  // coordinate dei 24 punti su una griglia 7×7
  const PTS = [];
  for (let r = 0; r < 3; r++) { const a = r, b = 3, c = 6 - r; PTS.push([a, a], [b, a], [c, a], [c, b], [c, c], [b, c], [a, c], [a, b]); }
  const ADJ = PTS.map(() => []);
  for (let r = 0; r < 3; r++) for (let k = 0; k < 8; k++) { const i = r * 8 + k, j = r * 8 + (k + 1) % 8; ADJ[i].push(j); ADJ[j].push(i); }
  for (const k of [1, 3, 5, 7]) for (let r = 0; r < 2; r++) { const i = r * 8 + k, j = (r + 1) * 8 + k; ADJ[i].push(j); ADJ[j].push(i); }
  const MILLS = [];
  for (let r = 0; r < 3; r++) for (const k of [0, 2, 4, 6]) MILLS.push([r * 8 + k, r * 8 + k + 1, r * 8 + (k + 2) % 8]);
  for (const k of [1, 3, 5, 7]) MILLS.push([k, 8 + k, 16 + k]);
  const MILLS_OF = PTS.map((_, i) => MILLS.filter(m => m.includes(i)));

  let opp = 1;
  let pendingRem = -1;
  let S, turn, removing, sel, over, history, thinking, humanColor, anim, lastMill, hoverP;
  let geo = {}, btns = {};

  // stato: b[24], inHand[3], onBoard[3]
  const newState = () => ({ b: new Array(24).fill(0), hand: [0, 9, 9], on: [0, 0, 0] });
  const clone = s => ({ b: s.b.slice(), hand: s.hand.slice(), on: s.on.slice() });
  const inMill = (b, i) => MILLS_OF[i].some(m => m.every(j => b[j] === b[i]));
  const phase = (s, c) => (s.hand[c] > 0 ? 'place' : s.on[c] === 3 ? 'fly' : 'move');

  function moves(s, c) {
    const out = [], ph = phase(s, c);
    if (ph === 'place') { for (let i = 0; i < 24; i++) if (!s.b[i]) out.push([-1, i]); return out; }
    for (let i = 0; i < 24; i++) {
      if (s.b[i] !== c) continue;
      const targets = ph === 'fly' ? [...Array(24).keys()] : ADJ[i];
      for (const j of targets) if (!s.b[j]) out.push([i, j]);
    }
    return out;
  }
  function removable(s, c) {
    const opp = 3 - c, all = [];
    for (let i = 0; i < 24; i++) if (s.b[i] === opp) all.push(i);
    const free = all.filter(i => !inMill(s.b, i));
    return free.length ? free : all;
  }
  function apply(s, c, [from, to]) {
    const n = clone(s);
    if (from < 0) { n.hand[c]--; n.on[c]++; } else n.b[from] = 0;
    n.b[to] = c;
    return n;
  }
  const lost = (s, c) => s.hand[c] === 0 && (s.on[c] < 3 || !moves(s, c).length);

  // ── COMPUTER: minimax con potatura alfa-beta ────
  function evaluate(s, c) {
    const o = 3 - c;
    if (lost(s, o)) return 1e5;
    if (lost(s, c)) return -1e5;
    let v = ((s.on[c] + s.hand[c]) - (s.on[o] + s.hand[o])) * 100;
    for (const m of MILLS) {
      const mine = m.filter(i => s.b[i] === c).length, theirs = m.filter(i => s.b[i] === o).length, empty = 3 - mine - theirs;
      if (mine === 3) v += 30; if (theirs === 3) v -= 30;
      if (mine === 2 && empty === 1) v += 18; if (theirs === 2 && empty === 1) v -= 22;
    }
    if (!s.hand[c] && !s.hand[o]) v += (moves(s, c).length - moves(s, o).length) * 4;
    return v;
  }
  function children(s, c) {
    const out = [];
    for (const mv of moves(s, c)) {
      const n = apply(s, c, mv);
      if (inMill(n.b, mv[1])) for (const r of removable(n, c)) { const k = clone(n); k.b[r] = 0; k.on[3 - c]--; out.push({ mv, rem: r, s: k, mill: true }); }
      else out.push({ mv, rem: -1, s: n, mill: false });
    }
    out.sort((a, b) => b.mill - a.mill);
    return out;
  }
  function search(s, c, depth, alpha, beta, root) {
    if (depth === 0 || lost(s, c) || lost(s, 3 - c)) return { v: evaluate(s, c) };
    let best = { v: -Infinity };
    const ch = children(s, c);
    if (!ch.length) return { v: -1e5 };
    for (const k of ch) {
      const v = -search(k.s, 3 - c, depth - 1, -beta, -alpha, false).v + (root ? Math.random() * 3 : 0);
      if (v > best.v) best = { v, k };
      alpha = Math.max(alpha, v);
      if (alpha >= beta) break;
    }
    return best;
  }
  function cpuMove() {
    const depth = [1, 2, 4][opp] - (S.hand[turn] > 6 && opp === 2 ? 1 : 0);
    const r = search(S, turn, depth, -Infinity, Infinity, true);
    if (!r.k) return;
    doMove(r.k.mv, true);
    if (removing) { pendingRem = r.k.rem; thinking = 0.6; }
  }

  // ── PARTITA ─────────────────────────────────────
  function start() {
    S = newState(); turn = 1; removing = false; sel = -1; over = false; history = []; anim = null; lastMill = null;
    const g = store.get('played', 0);
    humanColor = opp === 3 ? 1 : (g % 2 === 0 ? 1 : 2);
    thinking = opp !== 3 && humanColor === 2 ? 0.6 : 0;
    store.set('played', g + 1);
  }
  const isCpu = () => opp !== 3 && turn !== humanColor && !over;

  function doMove(mv, cpu) {
    history.push({ S: clone(S), turn });
    const [from, to] = mv;
    anim = { from: from < 0 ? handSpot(turn) : ptXY(from), to: ptXY(to), t: 0, c: turn, idx: to };
    S = apply(S, turn, mv);
    sel = -1;
    sfx.tone(from < 0 ? 300 : 260, 0.05, 'triangle', 0.1); sfx.noise(0.04, 0.07, 3000);
    if (inMill(S.b, to)) {
      removing = true; lastMill = MILLS_OF[to].filter(m => m.every(j => S.b[j] === turn));
      sfx.tone(660, 0.08, 'triangle', 0.1); setTimeout(() => sfx.tone(880, 0.1, 'triangle', 0.09), 90);
      return;
    }
    endTurn();
  }
  function doRemove(i) {
    const p = ptXY(i);
    S.b[i] = 0; S.on[3 - turn]--;
    PP.burst(p.x, p.y, ['#e8b04a', '#fff', '#a0522d'], 22, 220, 3, 0.7, 200);
    sfx.tone(180, 0.15, 'sawtooth', 0.07, 100);
    removing = false; lastMill = null;
    endTurn();
  }
  function endTurn() {
    turn = 3 - turn;
    if (lost(S, turn)) return finish(3 - turn);
    if (isCpu()) thinking = 0.55;
  }
  function finish(w) {
    over = true;
    const humanWon = opp === 3 || w === humanColor;
    const st = store.get('stats', { w: 0, l: 0 });
    if (opp !== 3) { if (humanWon) st.w++; else st.l++; store.set('stats', st); }
    if (humanWon) sfx.win(); else sfx.lose();
    PP.game.overDelay = 1300;
    const name = w === 1 ? 'Light' : 'Dark';
    PP.result({
      title: opp === 3 ? `${name} wins!` : humanWon ? 'You win!' : 'The computer wins',
      score: S.on[w], label: 'pieces left on the board', record: false,
      text: S.on[3 - w] < 3 ? 'Reduced to two pieces.' : 'No legal moves left.',
      stats: opp === 3 ? [] : [{ label: 'Wins', value: st.w }, { label: 'Losses', value: st.l }],
    });
  }
  function undo() {
    if (over || !history.length || isCpu()) return;
    const back = opp === 3 ? 1 : 2;
    for (let k = 0; k < back && history.length; k++) { const h = history.pop(); S = h.S; turn = h.turn; }
    removing = false; sel = -1; anim = null; lastMill = null;
    if (isCpu()) thinking = 0.5;
  }

  // ── GEOMETRIA ───────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H, top = 58, side = W / H > 1.3;
    const size = side ? Math.min(W - 280, H - top - 16, 720) : Math.min(W - 24, H - top - 170, 720);
    const x0 = (W - size) / 2, y0 = side ? top + (H - top - 16 - size) / 2 : top + 50 + Math.max(0, (H - top - 170 - size) / 2);
    geo = { W, H, size, x0, y0, side, pad: size * 0.08, step: (size - size * 0.16) / 6 };
  }
  const ptXY = i => ({ x: geo.x0 + geo.pad + PTS[i][0] * geo.step, y: geo.y0 + geo.pad + PTS[i][1] * geo.step });
  function handSpot(c) {
    const { side, x0, y0, size, W } = geo;
    if (side) return { x: c === 1 ? x0 / 2 : x0 + size + (W - x0 - size) / 2, y: y0 + size * 0.3 };
    return { x: W / 2, y: c === 1 ? y0 + size + 50 : y0 - 34 };
  }

  const COL = { 1: '#efe3c8', 2: '#3a2a20' };
  function piece(ctx, x, y, r, c, glow) {
    if (glow) A.glow(ctx, x, y, r * 1.8, glow, 0.6);
    A.shadow(ctx, x + r * 0.1, y + r * 0.35, r * 1.05, r * 0.7, 0.45);
    A.disc(ctx, x, y, r, COL[c], { depth: r * 0.22 });
    // incisione centrale
    ctx.strokeStyle = c === 1 ? 'rgba(120,90,50,.45)' : 'rgba(255,230,190,.2)'; ctx.lineWidth = Math.max(1, r * 0.08);
    ctx.beginPath(); ctx.arc(x, y, r * 0.45, 0, Math.PI * 2); ctx.stroke();
  }

  function draw(ctx, W, H) {
    layout();
    A.fillTex(ctx, 'stone', { color: '#4a3b2e', seed: 4 }, 0, 0, W, H);
    A.vignette(ctx, W, H, 0.65);
    const { x0, y0, size, pad, step } = geo;
    A.drop(ctx, 34, 16, 0.55, () => { ctx.fillStyle = '#7a4b25'; ctx.beginPath(); ctx.roundRect(x0, y0, size, size, size * 0.04); ctx.fill(); });
    ctx.save(); ctx.beginPath(); ctx.roundRect(x0, y0, size, size, size * 0.04); ctx.clip();
    A.fillTex(ctx, 'wood', { color: '#a86b35', dark: '#6e3f1a', rings: 14, seed: 12, warp: 0.8 }, x0, y0, size, size);
    const lg = ctx.createRadialGradient(x0 + size * 0.35, y0 + size * 0.3, 0, x0 + size / 2, y0 + size / 2, size * 0.8);
    lg.addColorStop(0, 'rgba(255,230,190,.2)'); lg.addColorStop(1, 'rgba(0,0,0,.25)');
    ctx.fillStyle = lg; ctx.fillRect(x0, y0, size, size);
    ctx.restore();
    // linee intarsiate (scure con filo chiaro)
    const lines = c => {
      ctx.beginPath();
      for (let r = 0; r < 3; r++) { const a = pad + r * step, w = (6 - 2 * r) * step; ctx.rect(x0 + a, y0 + a, w, w); }
      for (const [ax, ay, bx, by] of [[3, 0, 3, 2], [3, 4, 3, 6], [0, 3, 2, 3], [4, 3, 6, 3]]) { ctx.moveTo(x0 + pad + ax * step, y0 + pad + ay * step); ctx.lineTo(x0 + pad + bx * step, y0 + pad + by * step); }
      ctx.strokeStyle = c; ctx.stroke();
    };
    ctx.lineWidth = Math.max(4, size * 0.014); lines('rgba(30,14,4,.75)');
    ctx.save(); ctx.translate(0, 1); ctx.lineWidth = Math.max(1, size * 0.003); lines('rgba(255,220,170,.25)'); ctx.restore();
    // punti
    for (let i = 0; i < 24; i++) { const p = ptXY(i); ctx.fillStyle = 'rgba(30,14,4,.85)'; ctx.beginPath(); ctx.arc(p.x, p.y, size * 0.017, 0, Math.PI * 2); ctx.fill(); }
    if (!S) return;
    const r = Math.min(step * 0.36, 30);
    // mosse possibili
    const hint = !over && !isCpu() && PP.state === 'playing';
    if (hint && !removing) {
      const ph = phase(S, turn);
      const targets = ph === 'place' ? null : sel >= 0 ? (ph === 'fly' ? [...Array(24).keys()] : ADJ[sel]).filter(j => !S.b[j]) : [];
      if (targets) for (const j of targets) { const p = ptXY(j); ctx.fillStyle = 'rgba(255,220,120,.55)'; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.35, 0, Math.PI * 2); ctx.fill(); }
    }
    if (lastMill) for (const m of lastMill) { const a = ptXY(m[0]), b = ptXY(m[2]); ctx.save(); ctx.strokeStyle = 'rgba(255,210,90,.75)'; ctx.lineWidth = r * 0.5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore(); }
    const rem = removing && hint ? removable(S, turn) : [];
    for (let i = 0; i < 24; i++) {
      if (!S.b[i] || (anim && anim.idx === i && anim.t < 1)) continue;
      const p = ptXY(i);
      const glow = i === sel ? '#ffd166' : rem.includes(i) && Math.sin(PP.time * 7) > -0.2 ? '#ff5a4a' : null;
      piece(ctx, p.x, p.y - (i === sel ? 4 : 0), r, S.b[i], glow);
    }
    if (anim) { const t = easeInOut(clamp(anim.t, 0, 1)); piece(ctx, lerp(anim.from.x, anim.to.x, t), lerp(anim.from.y, anim.to.y, t) - Math.sin(t * Math.PI) * r, r, anim.c); }
    // pedine in mano
    for (const c of [1, 2]) {
      const h = handSpot(c), n = S.hand[c];
      for (let k = 0; k < n; k++) {
        if (geo.side) piece(ctx, h.x + ((k % 3) - 1) * r * 1.15, h.y + Math.floor(k / 3) * r * 1.15, r * 0.5, c);
        else piece(ctx, h.x + (k - (n - 1) / 2) * r * 0.95, h.y, r * 0.42, c);
      }
    }
    PP.drawFx();
    // intestazione
    piece(ctx, 26, 30, 11, turn);
    let what;
    if (over) what = 'Game over';
    else if (isCpu()) what = 'Computer is thinking…';
    else if (removing) what = 'Mill! Remove a piece';
    else { const ph = phase(S, turn); what = ph === 'place' ? 'Place a piece' : ph === 'fly' ? 'Fly a piece anywhere' : sel >= 0 ? 'Choose where to move' : 'Move a piece'; }
    const who = opp === 3 ? `${turn === 1 ? 'Light' : 'Dark'}: ` : '';
    PP.text(who + what, 46, 24, 16, '#fff', 'left', 800);
    PP.text(`Light ${S.on[1] + S.hand[1]} · Dark ${S.on[2] + S.hand[2]}${opp !== 3 ? ` · you are ${humanColor === 1 ? 'light' : 'dark'}` : ''}`, 46, 43, 11.5, 'rgba(255,255,255,.7)', 'left', 650);
    btns.undo = A.button(ctx, geo.side ? W - 120 : W / 2 - 50, geo.side ? H - 56 : H - 50, 100, 38, 'Undo', { disabled: !history.length || over || isCpu() });
    A.grain(ctx, W, H, 0.04);
  }

  // ── INPUT ───────────────────────────────────────
  function ptAt(p) {
    let best = -1, bd = geo.step * 0.45;
    for (let i = 0; i < 24; i++) { const q = ptXY(i), d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } }
    return best;
  }
  function pointerDown(p) {
    if (!S) return;
    if (A.hit(p, btns.undo)) return undo();
    if (over || isCpu() || (anim && anim.t < 1)) return;
    const i = ptAt(p); if (i < 0) return;
    if (removing) {
      if (removable(S, turn).includes(i)) doRemove(i);
      else { PP.floatText(S.b[i] === 3 - turn ? 'That piece is protected by a mill' : 'Pick an opponent piece', p.x, p.y - 20, '#ffd0c0', 14); sfx.tone(160, 0.06, 'square', 0.04); }
      return;
    }
    const ph = phase(S, turn);
    if (ph === 'place') { if (!S.b[i]) doMove([-1, i]); return; }
    if (S.b[i] === turn) { sel = sel === i ? -1 : i; sfx.tone(520, 0.03, 'sine', 0.06); return; }
    if (sel >= 0 && !S.b[i] && (ph === 'fly' || ADJ[sel].includes(i))) return doMove([sel, i]);
    sfx.tone(160, 0.05, 'square', 0.04);
  }
  function update(dt) {
    if (anim) anim.t += dt * 4;
    if (S && isCpu()) {
      thinking -= dt;
      if (thinking <= 0) { thinking = 99; if (removing) { const rm = removable(S, turn); doRemove(rm.includes(pendingRem) ? pendingRem : rm[0]); } else cpuMove(); }
    }
  }

  function demo(n) {
    start(); humanColor = 1; thinking = 99;
    const seq = { 1: [0, 9, 2, 17, 4, 21, 23, 13], 2: [0, 9, 2, 17, 4, 21, 23, 13, 6, 15, 18, 10, 20, 11, 8, 3, 12, 22], 3: [0, 9, 2, 17] }[n] || [];
    for (const i of seq) { if (S.b[i]) continue; S = apply(S, turn, [-1, i]); turn = 3 - turn; }
    if (n === 3) { S = apply(S, 1, [-1, 1]); removing = true; lastMill = [[0, 1, 2]]; }
    turn = 1; anim = null;
  }

  function icon(c, S0) {
    const S = S0;
    A.fillTex(c, 'wood', { color: '#a86b35', dark: '#6e3f1a', rings: 8, seed: 12 }, 0, 0, S, S);
    A.vignette(c, S, S, 0.5);
    const pad = S * 0.12, st = (S - pad * 2) / 6;
    c.strokeStyle = 'rgba(30,14,4,.8)'; c.lineWidth = S * 0.022;
    c.beginPath();
    for (let r = 0; r < 3; r++) c.rect(pad + r * st, pad + r * st, (6 - 2 * r) * st, (6 - 2 * r) * st);
    c.moveTo(S / 2, pad); c.lineTo(S / 2, pad + 2 * st); c.moveTo(S / 2, S - pad); c.lineTo(S / 2, S - pad - 2 * st);
    c.moveTo(pad, S / 2); c.lineTo(pad + 2 * st, S / 2); c.moveTo(S - pad, S / 2); c.lineTo(S - pad - 2 * st, S / 2);
    c.stroke();
    for (const [x, y, col] of [[0, 0, 1], [3, 0, 1], [6, 0, 1], [1, 1, 2], [5, 3, 2], [3, 4, 2], [0, 6, 1]]) piece(c, pad + x * st, pad + y * st, st * 0.42, col, null);
    c.strokeStyle = 'rgba(255,210,90,.8)'; c.lineWidth = st * 0.25; c.lineCap = 'round'; c.beginPath(); c.moveTo(pad, pad); c.lineTo(S - pad, pad); c.stroke();
    for (const x of [0, 3, 6]) piece(c, pad + x * st, pad, st * 0.42, 1, null);
  }

  PP.run({
    id: GAME_ID,
    title: 'Mill',
    intro: 'Place your nine pieces, then move them along the lines.\nEvery row of three — a mill — lets you remove an opponent piece. Leave them with two and you win.',
    stats: () => { const st = store.get('stats', { w: 0, l: 0 }); return [{ label: 'Wins', value: st.w, hi: true }, { label: 'Losses', value: st.l }]; },
    choices: () => [{ label: 'Opponent', style: 'cards', value: opp, options: OPP, onChange: i => { opp = i; store.set('opp', i); } }],
    pauseText: () => `Light ${S.on[1] + S.hand[1]} pieces · Dark ${S.on[2] + S.hand[2]} pieces`,
    init() { opp = store.get('opp', 1); },
    start, update, draw, pointerDown, demo, icon,
  });
})();
