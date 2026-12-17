/* Mill by PewPlay — original PewPlay game, revised.
   Nine Men's Morris rules kept from the original: nine pieces each, placing
   phase, then sliding along the lines, flying to any empty point with three
   pieces left, a mill removes an opponent piece (pieces in a mill are
   protected unless nothing else can be taken), win by leaving the rival
   with two pieces or no legal move. Computer levels and logic are the
   original ones (Easy/Normal/Hard = alpha-beta minimax depth 1/2/4).
   Old save keys kept: opp (0-2 computer level, 3 = 2 players), played,
   stats {w,l}, muted. Colour alternates by games played, as before,
   unless the player picks Light or Dark.
   Turn-based multiplayer: no pewplay-net.js, no latency rule 4a.
   Zero-bar HUD: mode top-left, big piece counts top-centre, red
   fullscreen top-right (also in the menu), mini ping bottom-left
   online only (ping/pong over the same channel; older clients ignore it).
   Online uses the common lobby; the host arbitrates every move
   and removal (the guest sends only its intention) and broadcasts the
   public board. Nothing is hidden in Mill.
   Points 0-23: three rings of eight, clockwise from the top-left corner. */
(function () {
  'use strict';

  var GAME_ID = 'mill';
  var LEVELS = ['Easy', 'Normal', 'Hard'];
  var MARKS = { 1: '●', 2: '■' };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- board geometry (original) ---------- */
  var PTS = [];
  for (var r = 0; r < 3; r++) {
    var a = r, b = 3, c = 6 - r;
    PTS.push([a, a], [b, a], [c, a], [c, b], [c, c], [b, c], [a, c], [a, b]);
  }
  var ADJ = PTS.map(function () { return []; });
  for (var r2 = 0; r2 < 3; r2++) for (var k = 0; k < 8; k++) {
    var i1 = r2 * 8 + k, j1 = r2 * 8 + (k + 1) % 8;
    ADJ[i1].push(j1); ADJ[j1].push(i1);
  }
  [1, 3, 5, 7].forEach(function (kk) {
    for (var rr = 0; rr < 2; rr++) {
      var i2 = rr * 8 + kk, j2 = (rr + 1) * 8 + kk;
      ADJ[i2].push(j2); ADJ[j2].push(i2);
    }
  });
  var MILLS = [];
  for (var r3 = 0; r3 < 3; r3++) [0, 2, 4, 6].forEach(function (kk) {
    MILLS.push([r3 * 8 + kk, r3 * 8 + kk + 1, r3 * 8 + (kk + 2) % 8]);
  });
  [1, 3, 5, 7].forEach(function (kk) { MILLS.push([kk, 8 + kk, 16 + kk]); });
  var MILLS_OF = PTS.map(function (_, i) {
    return MILLS.filter(function (m) { return m.indexOf(i) >= 0; });
  });
  var RING = ['Outer', 'Middle', 'Inner'];
  var POS = ['top-left', 'top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left'];
  function ptName(i) { return RING[(i / 8) | 0] + ' ' + POS[i % 8]; }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      if (v === null) localStorage.removeItem(GAME_ID + ':' + k);
      else localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { /* storage full or blocked */ }
    return null;
  }

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null, master = null;
  function audio() {
    if (!AC) {
      try {
        AC = new (window.AudioContext || window.webkitAudioContext)();
        master = AC.createGain(); master.gain.value = 0.5; master.connect(AC.destination);
      } catch (e) { AC = null; }
    }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide, delay) {
    if (muted || !audio()) return;
    var t0 = AC.currentTime + (delay || 0);
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t0 + dur);
    g.gain.setValueAtTime(vol || 0.08, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sPlace() { tone(300, 0.06, 'triangle', 0.1); tone(1200, 0.03, 'sine', 0.03); }
  function sMove() { tone(260, 0.06, 'triangle', 0.1); }
  function sSelect() { tone(520, 0.04, 'sine', 0.06); }
  function sMill() { tone(660, 0.09, 'triangle', 0.1); tone(880, 0.12, 'triangle', 0.09, null, 0.09); }
  function sRemove() { tone(180, 0.16, 'sawtooth', 0.07, 100); }
  function sBad() { tone(160, 0.07, 'square', 0.04); }
  function sWin() { [392, 523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.2, 'triangle', 0.07, null, i * 0.11); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ---------- rules (original engine) ---------- */
  function newState() { return { b: new Array(24).fill(0), hand: [0, 9, 9], on: [0, 0, 0] }; }
  function clone(s) { return { b: s.b.slice(), hand: s.hand.slice(), on: s.on.slice() }; }
  function inMill(b, i) {
    return MILLS_OF[i].some(function (m) { return m.every(function (j) { return b[j] === b[i]; }); });
  }
  function phaseOf(s, c) { return s.hand[c] > 0 ? 'place' : s.on[c] === 3 ? 'fly' : 'move'; }
  function moves(s, c) {
    var out = [], ph = phaseOf(s, c), i, j;
    if (ph === 'place') {
      for (i = 0; i < 24; i++) if (!s.b[i]) out.push([-1, i]);
      return out;
    }
    for (i = 0; i < 24; i++) {
      if (s.b[i] !== c) continue;
      var targets = ph === 'fly' ? PTS.map(function (_, n) { return n; }) : ADJ[i];
      for (var t = 0; t < targets.length; t++) { j = targets[t]; if (!s.b[j]) out.push([i, j]); }
    }
    return out;
  }
  function removable(s, c) {
    var opp = 3 - c, all = [];
    for (var i = 0; i < 24; i++) if (s.b[i] === opp) all.push(i);
    var free = all.filter(function (i) { return !inMill(s.b, i); });
    return free.length ? free : all;
  }
  function applyMove(s, c, mv) {
    var n = clone(s);
    if (mv[0] < 0) { n.hand[c]--; n.on[c]++; } else n.b[mv[0]] = 0;
    n.b[mv[1]] = c;
    return n;
  }
  function lost(s, c) { return s.hand[c] === 0 && (s.on[c] < 3 || !moves(s, c).length); }
  function millLines(b, to, c) {
    return MILLS_OF[to].filter(function (m) {
      return m.every(function (j) { return b[j] === c; });
    });
  }

  /* ---------- computer (original minimax) ---------- */
  function evaluate(s, c) {
    var o = 3 - c;
    if (lost(s, o)) return 1e5;
    if (lost(s, c)) return -1e5;
    var v = ((s.on[c] + s.hand[c]) - (s.on[o] + s.hand[o])) * 100;
    MILLS.forEach(function (m) {
      var mine = m.filter(function (i) { return s.b[i] === c; }).length;
      var theirs = m.filter(function (i) { return s.b[i] === o; }).length;
      var empty = 3 - mine - theirs;
      if (mine === 3) v += 30;
      if (theirs === 3) v -= 30;
      if (mine === 2 && empty === 1) v += 18;
      if (theirs === 2 && empty === 1) v -= 22;
    });
    if (!s.hand[c] && !s.hand[o]) v += (moves(s, c).length - moves(s, o).length) * 4;
    return v;
  }
  function children(s, c) {
    var out = [];
    moves(s, c).forEach(function (mv) {
      var n = applyMove(s, c, mv);
      if (inMill(n.b, mv[1])) {
        removable(n, c).forEach(function (r) {
          var k = clone(n); k.b[r] = 0; k.on[3 - c]--;
          out.push({ mv: mv, rem: r, s: k, mill: true });
        });
      } else out.push({ mv: mv, rem: -1, s: n, mill: false });
    });
    out.sort(function (a, b) { return (b.mill ? 1 : 0) - (a.mill ? 1 : 0); });
    return out;
  }
  function search(s, c, depth, alpha, beta, root) {
    if (depth === 0 || lost(s, c) || lost(s, 3 - c)) return { v: evaluate(s, c) };
    var best = { v: -Infinity }, ch = children(s, c);
    if (!ch.length) return { v: -1e5 };
    for (var n = 0; n < ch.length; n++) {
      var v = -search(ch[n].s, 3 - c, depth - 1, -beta, -alpha, false).v +
        (root ? Math.random() * 3 : 0);
      if (v > best.v) best = { v: v, k: ch[n] };
      alpha = Math.max(alpha, v);
      if (alpha >= beta) break;
    }
    return best;
  }
  function bestPlay(s, c, level) {
    var depth = [1, 2, 4][level] - (s.hand[c] > 6 && level === 2 ? 1 : 0);
    var r = search(s, c, depth, -Infinity, Infinity, true);
    return r.k || null;
  }

  /* ---------- DOM ---------- */
  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage');
  var overlayEl = $('overlay'), resultEl = $('result'), hintEl = $('hint');
  var modeEl = $('hud-mode'), scoreEl = $('scoreboard'), recordEl = $('record');
  var pingEl = $('ping'), pingMs = $('ping-ms'), btnFs = $('btn-fullscreen');
  var pointsEl = $('points'), millLine = $('mill-line');
  var hintBtn = $('btn-hint'), undoBtn = $('btn-undo');

  var ptBtns = [];
  PTS.forEach(function (p, i) {
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'pt'; btn.dataset.pt = String(i);
    btn.style.left = (80 + p[0] * 90) / 7 + '%';
    btn.style.top = (80 + p[1] * 90) / 7 + '%';
    btn.innerHTML = '<span class="dot"></span>';
    btn.addEventListener('click', function () { humanPoint(i); });
    pointsEl.appendChild(btn);
    ptBtns.push(btn);
  });

  /* ---------- state ---------- */
  var mode = 'cpu';                 // cpu | duo | online
  var opp = clamp(store('opp') === null ? 1 : store('opp'), 0, 3);
  var level = opp === 3 ? 1 : opp;
  var sidePref = clamp(store('side') === null ? 0 : store('side'), 0, 2);
  var humanColor = 1;
  var playing = false, paused = false, panelOpen = false, counted = false;
  var room = null, mySeat = 1, hostSeat = 1;
  var stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var timers = [];
  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }
  var S = null;   // authoritative game (cpu / duo / online host)
  var G = null;   // guest snapshot view (online guest)
  var sel = -1, hintPt = -1, history = [];

  function resetGame() {
    S = { b: new Array(24).fill(0), hand: [0, 9, 9], on: [0, 0, 0], turn: 1,
          removing: false, over: false, winner: 0, last: { kind: 'start' } };
    sel = -1; hintPt = -1; history = [];
  }
  function view() { return (mode === 'online' && mySeat !== hostSeat) ? G : S; }
  function names() {
    if (mode === 'cpu') { var n = {}; n[humanColor] = 'You'; n[3 - humanColor] = 'Computer'; return n; }
    if (mode === 'duo') return { 1: 'Player 1', 2: 'Player 2' };
    var m = {}; m[mySeat] = 'You'; m[3 - mySeat] = 'Rival'; return m;
  }
  function colorName(p) { return p === 1 ? 'Light' : 'Dark'; }
  function myColor() { return mode === 'cpu' ? humanColor : mode === 'online' ? mySeat : 0; }
  function isYou(p) { return mode !== 'duo' && p === myColor(); }
  function total(v, p) { return v.on[p] + v.hand[p]; }
  function canAct() {
    var v = view();
    if (!playing || !v || panelOpen || localLock || v.over) return false;
    if (mode === 'cpu') return v.turn === humanColor;
    if (mode === 'online') return v.turn === mySeat;
    return true;
  }
  function targetsFor(v) {
    if (!canAct() || v.removing) return [];
    var ph = phaseOf(v, v.turn);
    if (ph === 'place') return PTS.map(function (_, i) { return i; })
      .filter(function (i) { return !v.b[i]; });
    if (sel < 0) return [];
    var t = ph === 'fly' ? PTS.map(function (_, i) { return i; }) : ADJ[sel];
    return t.filter(function (j) { return !v.b[j]; });
  }

  /* ---------- move flow (authoritative side) ---------- */
  function legalMove(v, p, from, to) {
    if (!v || v.over || v.removing || v.turn !== p) return false;
    if (to < 0 || to > 23 || v.b[to]) return false;
    var ph = phaseOf(v, p);
    if (ph === 'place') return from === -1;
    if (from < 0 || from > 23 || v.b[from] !== p) return false;
    return ph === 'fly' || ADJ[from].indexOf(to) >= 0;
  }
  function doMove(p, from, to) {
    if (!legalMove(S, p, from, to)) return false;
    history.push(snapshotLocal());
    var n = applyMove(S, p, [from, to]);
    S.b = n.b; S.hand = n.hand; S.on = n.on;
    sel = -1; hintPt = -1; hintEl.textContent = '';
    var lines = millLines(S.b, to, p);
    S.last = { kind: 'move', mover: p, from: from, to: to, rem: -1,
               mill: lines.length ? lines[0] : null };
    if (from < 0) sPlace(); else sMove();
    if (lines.length) {
      S.removing = true;
      sMill();
      broadcast(); render(); saveContinue();
      advance();
      return true;
    }
    endTurn();
    return true;
  }
  function doRemove(p, at) {
    if (!S || S.over || !S.removing || S.turn !== p) return false;
    if (removable(S, p).indexOf(at) < 0) return false;
    S.b[at] = 0; S.on[3 - p]--;
    S.removing = false;
    S.last.rem = at;
    sRemove();
    endTurn();
    return true;
  }
  function endTurn() {
    S.turn = 3 - S.turn;
    if (lost(S, S.turn)) {
      S.over = true; S.winner = 3 - S.turn;
      finishGame();
    }
    broadcast(); render();
    if (S.over) after(reduced ? 0.3 : 1.1, gameOverPanel);
    else { saveContinue(); advance(); }
  }
  function advance() {
    if (!playing || !S || S.over) return;
    if (mode !== 'cpu' || S.turn === humanColor) return;
    after(reduced ? 0.25 : 0.65, function () {
      if (!playing || mode !== 'cpu' || !S || S.over || S.turn === humanColor) return;
      if (S.removing) {           // safety net, normally resolved below
        var rm = removable(S, S.turn);
        if (rm.length) doRemove(S.turn, rm[0]);
        return;
      }
      var k = bestPlay(S, S.turn, level);
      if (!k) return;
      var rem = k.rem;
      doMove(S.turn, k.mv[0], k.mv[1]);
      if (S && S.removing) {
        after(reduced ? 0.25 : 0.6, function () {
          if (playing && mode === 'cpu' && S && S.removing && S.turn !== humanColor) {
            var ok = removable(S, S.turn);
            doRemove(S.turn, ok.indexOf(rem) >= 0 ? rem : ok[0]);
          }
        });
      }
    });
  }
  function finishGame() {
    store('save', null); syncContinue();
    if (mode === 'cpu' && !counted) {
      counted = true;
      var st = store('stats') || { w: 0, l: 0 };
      if (S.winner === humanColor) st.w++; else st.l++;
      store('stats', st); updateRecord();
    }
    if (mode === 'duo' || isYou(S.winner)) sWin(); else sLose();
  }
  function snapshotLocal() {
    return { b: S.b.slice(), hand: S.hand.slice(), on: S.on.slice(), turn: S.turn,
             removing: S.removing, last: JSON.parse(JSON.stringify(S.last)) };
  }
  function saveContinue() {
    if (mode === 'online' || !S || S.over) return;
    store('save', { mode: mode, level: level, humanColor: humanColor,
                    b: S.b, hand: S.hand, on: S.on, turn: S.turn,
                    removing: S.removing, last: S.last });
    syncContinue();
  }
  function undo() {
    if (mode === 'online' || !playing || panelOpen || !history.length) return;
    if (mode === 'cpu' && S.turn !== humanColor && !S.removing) return;
    var steps = mode === 'duo' ? 1 : (S.removing ? 1 : 2);
    var h = null;
    for (var i = 0; i < steps && history.length; i++) h = history.pop();
    if (!h) return;
    S.b = h.b; S.hand = h.hand; S.on = h.on; S.turn = h.turn;
    S.removing = h.removing; S.last = h.last; S.over = false; S.winner = 0;
    sel = -1; hintPt = -1; hintEl.textContent = '';
    resultEl.textContent = 'Undone. ' + (isYou(S.turn) ? 'Your turn.' : names()[S.turn] + ' to move.');
    sClick(); saveContinue(); render();
  }

  /* ---------- texts ---------- */
  function phaseText(v) {
    var ph = phaseOf(v, v.turn);
    if (v.removing) return 'Mill! Remove a ' + colorName(3 - v.turn).toLowerCase() + ' piece';
    if (ph === 'place') return 'Place a piece (' + v.hand[v.turn] + ' in hand)';
    if (ph === 'fly') return sel >= 0 ? 'Fly to any empty point' : 'Fly a piece anywhere';
    return sel >= 0 ? 'Choose where to move' : 'Move a piece';
  }
  function lastText(v) {
    var n = names(), last = v.last || { kind: 'start' };
    if (v.over) {
      var w = v.winner;
      return MARKS[w] + ' ' + (mode === 'duo' ? n[w] + ' wins' : isYou(w) ? 'You win' : n[w] + ' wins') +
        '! ' + (total(v, 3 - w) < 3 ? colorName(3 - w) + ' is down to two pieces.'
                                     : colorName(3 - w) + ' has no legal moves.');
    }
    if (last.kind === 'start')
      return MARKS[v.turn] + ' ' + (isYou(v.turn) ? 'Your turn' : n[v.turn] + ' to move') +
        ' — ' + phaseText(v).toLowerCase() + '.';
    var who = isYou(last.mover) ? 'You' : n[last.mover];
    if (v.removing && last.mover === v.turn)
      return 'Mill! ' + who + (isYou(last.mover) ? ' remove' : ' removes') +
        ' a ' + colorName(3 - v.turn).toLowerCase() + ' piece.';
    var msg = '';
    if (last.rem >= 0) msg = who + (isYou(last.mover) ? ' take' : ' takes') +
      ' the piece at ' + ptName(last.rem).toLowerCase() + '. ';
    return msg + MARKS[v.turn] + ' ' +
      (isYou(v.turn) ? 'Your turn — ' + phaseText(v).toLowerCase() + '.'
                     : n[v.turn] + ' to move.');
  }
  function hintText() {
    var v = view();
    if (!v || v.over) return '';
    if (mode === 'cpu' && v.turn !== humanColor) return 'The computer is thinking…';
    if (mode === 'online' && v.turn !== mySeat) return 'Waiting for your rival…';
    if (v.removing) return 'Tap a glowing ' + colorName(3 - v.turn).toLowerCase() +
      ' piece. Pieces in a mill are protected.';
    var ph = phaseOf(v, v.turn);
    if (ph === 'place') return 'Tap an empty point. Three in a row makes a mill.';
    if (ph === 'fly') return 'Down to three pieces: you may fly to any empty point.';
    return sel >= 0 ? 'Tap a glowing point to move there, or another piece.'
                    : 'Tap one of your pieces, then a glowing point.';
  }

  /* ---------- render ---------- */
  function render() {
    var v = view(); if (!v) return;
    var n = names();
    $('hud-mode-name').textContent = mode === 'cpu' ? 'vs Computer'
      : mode === 'duo' ? '2 players' : 'Online';
    $('hud-mode-sub').textContent = mode === 'cpu' ? LEVELS[level] + ' · you are ' + colorName(humanColor)
      : mode === 'duo' ? 'Light vs Dark, same device'
      : 'You are ' + colorName(mySeat) + ' · nine pieces each';
    [1, 2].forEach(function (pl) {
      $('sb-name-' + pl).textContent = MARKS[pl] + ' ' + n[pl];
      $('sb-score-' + pl).textContent = total(v, pl);
      $('sb-sub-' + pl).textContent = v.hand[pl] ? v.hand[pl] + ' in hand · ' + v.on[pl] + ' on board'
        : v.on[pl] + ' on board' + (v.on[pl] === 3 ? ' · can fly' : '');
      $('sb-side-' + pl).classList.toggle('turn', !v.over && v.turn === pl);
    });
    $('sb-turn').textContent = v.over ? 'Game over'
      : MARKS[v.turn] + ' ' + (v.removing ? 'Mill! ' : '') +
        (isYou(v.turn) ? 'Your turn' : n[v.turn] + ' to move');
    if (!panelOpen) resultEl.textContent = lastText(v);
    if (hintPt < 0) hintEl.textContent = hintText();
    var targets = targetsFor(v);
    var rem = canAct() && v.removing ? removable(v, v.turn) : [];
    var last = v.last || {};
    ptBtns.forEach(function (btn, i) {
      var c = v.b[i];
      btn.className = 'pt' + (c ? ' p' + c : '') +
        (i === sel ? ' sel' : '') +
        (targets.indexOf(i) >= 0 ? ' target' : '') +
        (rem.indexOf(i) >= 0 ? ' removable' : '') +
        (last.kind === 'move' && last.to === i && !v.over ? ' lastmove' : '') +
        (i === hintPt ? ' hinted' : '');
      btn.innerHTML = c ? '<span class="piece"></span>' : '<span class="dot"></span>';
      btn.setAttribute('aria-label', ptName(i) + ', ' +
        (c ? colorName(c).toLowerCase() + ' piece' : 'empty') +
        (rem.indexOf(i) >= 0 ? ', can be removed' : '') +
        (targets.indexOf(i) >= 0 ? ', can move here' : ''));
      btn.setAttribute('aria-pressed', String(i === sel));
    });
    if (last.kind === 'move' && last.mill) {
      var a = PTS[last.mill[0]], b = PTS[last.mill[2]];
      millLine.setAttribute('x1', 80 + a[0] * 90); millLine.setAttribute('y1', 80 + a[1] * 90);
      millLine.setAttribute('x2', 80 + b[0] * 90); millLine.setAttribute('y2', 80 + b[1] * 90);
      millLine.classList.remove('hidden');
    } else millLine.classList.add('hidden');
    [1, 2].forEach(function (p) {
      var el = $('hand-' + p), html = '<span class="hand-label">' + MARKS[p] + ' ' +
        colorName(p) + '</span>';
      for (var i = 0; i < v.hand[p]; i++) html += '<span class="mini p' + p + '"></span>';
      if (!v.hand[p]) html += '<span class="hand-label">' + v.on[p] + ' on board</span>';
      el.innerHTML = html;
    });
    hintBtn.disabled = !canAct();
    undoBtn.disabled = mode === 'online' || !history.length || v.over ||
      (mode === 'cpu' && v.turn !== humanColor && !v.removing);
  }

  /* ---------- human input ---------- */
  function explain(i) {
    var v = view();
    if (!v || v.over) return 'The game is over.';
    if (mode === 'cpu' && v.turn !== humanColor) return 'The computer is thinking…';
    if (mode === 'online' && v.turn !== mySeat) return 'It is your rival\u2019s turn.';
    if (v.removing) {
      if (v.b[i] === 3 - v.turn) return 'That piece is protected by a mill.';
      return 'Pick a glowing ' + colorName(3 - v.turn).toLowerCase() + ' piece to remove.';
    }
    var ph = phaseOf(v, v.turn);
    if (ph === 'place') return 'That point is taken — place on an empty point.';
    if (v.b[i] === 3 - v.turn) return 'That is a ' + colorName(3 - v.turn).toLowerCase() +
      ' piece — select one of yours.';
    if (!v.b[i]) {
      if (sel < 0) return 'Select one of your pieces first.';
      return 'Pieces slide along the lines to a neighbouring empty point.';
    }
    return 'You cannot move there now.';
  }
  function humanPoint(i) {
    var v = view(); if (!v || !playing || panelOpen) return;
    if (!canAct()) { resultEl.textContent = explain(i); sBad(); return; }
    if (v.removing) {
      if (removable(v, v.turn).indexOf(i) >= 0) sendRemove(i);
      else { resultEl.textContent = explain(i); sBad(); }
      return;
    }
    var ph = phaseOf(v, v.turn);
    if (ph === 'place') {
      if (!v.b[i]) sendMove(-1, i);
      else { resultEl.textContent = explain(i); sBad(); }
      return;
    }
    if (v.b[i] === v.turn) {
      sel = sel === i ? -1 : i;
      hintPt = -1; sSelect(); render();
      return;
    }
    if (sel >= 0 && legalMove(v, v.turn, sel, i)) { sendMove(sel, i); return; }
    resultEl.textContent = explain(i); sBad();
  }
  function sendMove(from, to) {
    if (mode === 'online' && mySeat !== hostSeat) {
      localLock = true; sel = -1; render();
      var m = { k: 'move', from: from, to: to };
      if (!room.sendDirect(m, { reliable: true })) room.send('move', m);
      return;
    }
    doMove(view().turn, from, to);
  }
  function sendRemove(at) {
    if (mode === 'online' && mySeat !== hostSeat) {
      localLock = true; render();
      var m = { k: 'remove', at: at };
      if (!room.sendDirect(m, { reliable: true })) room.send('remove', m);
      return;
    }
    doRemove(view().turn, at);
  }
  function showHint() {
    var v = view();
    if (!canAct()) { resultEl.textContent = explain(0); sBad(); return; }
    if (v.removing) {
      var rm = removable(v, v.turn);
      hintPt = rm[0];
      hintEl.textContent = '★ Take the piece at ' + ptName(rm[0]).toLowerCase() + '.';
      sClick(); render();
      hintEl.textContent = '★ Take the piece at ' + ptName(rm[0]).toLowerCase() + '.';
      return;
    }
    var k = bestPlay(v, v.turn, 2);
    if (!k) return;
    hintPt = k.mv[1];
    if (k.mv[0] >= 0) sel = k.mv[0];
    var why = k.mill ? 'makes a mill and takes a piece'
      : phaseOf(v, v.turn) === 'place' ? 'the strongest placement by search'
      : 'the strongest move by search';
    var text = '★ ' + (k.mv[0] < 0 ? 'Place at ' : 'Move to ') +
      ptName(k.mv[1]).toLowerCase() + ': ' + why + '.';
    sClick(); render();
    hintEl.textContent = text;
  }
  hintBtn.addEventListener('click', function (e) { e.currentTarget.blur(); showHint(); });
  undoBtn.addEventListener('click', function (e) { e.currentTarget.blur(); undo(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (panelOpen && paused) { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (e.key === 'm' || e.key === 'M') { toggleSound(); return; }
    if (!playing || panelOpen) return;
    if (e.key === 'h' || e.key === 'H') { showHint(); return; }
    if (e.key === 'z' || e.key === 'Z') { undo(); return; }
    if (/^Arrow/.test(e.key)) {
      var cur = ptBtns.indexOf(document.activeElement);
      if (cur < 0) { ptBtns[0].focus(); e.preventDefault(); return; }
      var dx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      var dy = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      var best = -1, bd = 1e9;
      PTS.forEach(function (p, i) {
        if (i === cur) return;
        var vx = p[0] - PTS[cur][0], vy = p[1] - PTS[cur][1];
        if (vx * dx + vy * dy <= 0) return;
        var d = Math.abs(vx) + Math.abs(vy) + Math.abs(vx * dy - vy * dx) * 2;
        if (d < bd) { bd = d; best = i; }
      });
      if (best >= 0) ptBtns[best].focus();
      e.preventDefault();
    }
  });

  /* ---------- panels ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function gameOverPanel() {
    var v = view();
    if (!v || !v.over || panelOpen) return;
    var n = names();
    var lines = MARKS[1] + ' ' + n[1] + ': ' + total(v, 1) + ' pieces\n' +
                MARKS[2] + ' ' + n[2] + ': ' + total(v, 2) + ' pieces\n' +
                (total(v, 3 - v.winner) < 3 ? 'Reduced to two pieces.' : 'No legal moves left.');
    if (mode === 'cpu') {
      var st = store('stats') || { w: 0, l: 0 };
      lines += '\nWins ' + st.w + ' · Losses ' + st.l;
    }
    if (mode === 'online') lines += '\nPlay again if your rival agrees too — you swap colours.';
    var title = mode === 'duo' ? n[v.winner] + ' wins!'
      : isYou(v.winner) ? 'You win!' : n[v.winner] + ' wins';
    showPanel('Game over', title, lines,
      'Play again', function () {
        hidePanel();
        if (mode === 'online') requestRematch();
        else startLocal(mode);
      },
      'Main menu', openMenu);
  }

  /* ---------- mini ping (online only) ---------- */
  var pingRtt = null, pingTimer = null;
  function updatePing() {
    var show = playing && mode === 'online' && pingRtt != null;
    pingEl.classList.toggle('hidden', !show);
    if (show) {
      var ms = Math.round(pingRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function pingSend(m) { if (room && !room.sendDirect(m, { reliable: true })) room.send(m.k, m); }
  function pingProbe() { pingSend({ k: 'ping', t: performance.now() }); }
  function pingReceive(m) {
    if (m.k === 'ping') { pingSend({ k: 'pong', t: m.t }); return true; }
    if (m.k === 'pong') {
      if (m.t) { var r = performance.now() - m.t; pingRtt = pingRtt == null ? r : pingRtt + (r - pingRtt) * 0.4; updatePing(); }
      return true;
    }
    return false;
  }

  /* ---------- online: host arbitrates moves (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, hostSeat: hostSeat,
      b: S.b, hand: S.hand, on: S.on, turn: S.turn,
      removing: S.removing, last: S.last, over: S.over, winner: S.winner
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  function hostReceive(m) {
    if (!room || !room.isHost || !S) return;
    var guestSeat = 3 - hostSeat;
    if (m.k === 'move') {
      if (S.turn === guestSeat) doMove(guestSeat, m.from, m.to);
    } else if (m.k === 'remove') {
      if (S.turn === guestSeat) doRemove(guestSeat, m.at);
    } else if (m.k === 'again') { againPeer = true; checkRematch(); }
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    var wasOver = G && G.over;
    var prevLast = G && G.last;
    appliedSeq = snap.seq; G = snap; localLock = false;
    hostSeat = snap.hostSeat; mySeat = 3 - hostSeat;
    if (snap.last && snap.last.kind === 'move' &&
        (!prevLast || prevLast.to !== snap.last.to || prevLast.rem !== snap.last.rem ||
         prevLast.mover !== snap.last.mover)) {
      if (snap.last.rem >= 0) sRemove();
      else if (snap.removing) sMill();
      else if (snap.last.from < 0) sPlace(); else sMove();
    }
    if (!snap.over && panelOpen) hidePanel();
    if (!snap.over) { againMe = false; againPeer = false; }
    render();
    if (snap.over && !wasOver) {
      if (isYou(snap.winner)) sWin(); else sLose();
      after(reduced ? 0.3 : 1.1, gameOverPanel);
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Game over', 'Rematch?', 'Waiting for your rival to accept the rematch…',
      'Waiting…', function () {}, 'Leave game', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = [];
    hostSeat = 3 - hostSeat;
    mySeat = hostSeat;
    resetGame();
    broadcast(); render();
  }
  function startOnline(r) {
    room = r; mode = 'online'; hostSeat = 1;
    mySeat = r.isHost ? 1 : 2;
    playing = true; paused = false; counted = false;
    localLock = false; againMe = false; againPeer = false; timers = [];
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    pingRtt = null; updatePing();
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    modeEl.classList.remove('hidden'); scoreEl.classList.remove('hidden');
    $('btn-pause').classList.remove('hidden');
    hidePanel();
    if (r.isHost) {
      resetGame();
      broadcast(); render();
    } else {
      resultEl.textContent = 'Setting up the board…';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, from: d.from, to: d.to, at: d.at };
      if (pingReceive(d)) return; // older clients simply ignore ping/pong
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    pingProbe();
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(pingProbe, 2000);
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    pingRtt = null; updatePing();
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- screens ---------- */
  function showStage() {
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    modeEl.classList.remove('hidden'); scoreEl.classList.remove('hidden');
    $('btn-pause').classList.remove('hidden');
    hidePanel();
  }
  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    hostSeat = 1; mySeat = 1;
    var played = store('played') || 0;
    if (m === 'cpu') {
      humanColor = sidePref === 0 ? (played % 2 === 0 ? 1 : 2) : sidePref;
      opp = level;
    } else { humanColor = 1; opp = 3; }
    store('opp', opp);
    store('played', played + 1);
    showStage();
    resetGame();
    saveContinue();
    render(); advance();
  }
  function continueGame() {
    var sv = store('save');
    if (!sv || !sv.b) return;
    leaveOnline();
    mode = sv.mode === 'duo' ? 'duo' : 'cpu';
    level = clamp(sv.level || 0, 0, 2);
    humanColor = sv.humanColor === 2 ? 2 : 1;
    playing = true; paused = false; counted = false; timers = [];
    hostSeat = 1; mySeat = 1;
    showStage();
    S = { b: sv.b.slice(), hand: sv.hand.slice(), on: sv.on.slice(),
          turn: sv.turn === 2 ? 2 : 1, removing: !!sv.removing,
          over: false, winner: 0, last: sv.last || { kind: 'start' } };
    sel = -1; hintPt = -1; history = [];
    syncSegs();
    render(); advance();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; timers = [];
    hidePanel();
    stageEl.classList.add('hidden');
    modeEl.classList.add('hidden'); scoreEl.classList.add('hidden');
    $('btn-pause').classList.add('hidden'); updatePing();
    startEl.classList.remove('hidden');
    updateRecord(); syncContinue();
  }
  function pauseGame() {
    if (!playing || panelOpen) return;
    var v = view(); if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Mill', 'Online games keep going — the board can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      var nn = names();
      showPanel('Paused', 'Mill',
        MARKS[1] + ' ' + nn[1] + ' ' + total(v, 1) + ' pieces · ' +
        MARKS[2] + ' ' + nn[2] + ' ' + total(v, 2) + ' pieces.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function updateRecord() {
    var st = store('stats') || { w: 0, l: 0 };
    var played = store('played') || 0;
    recordEl.textContent = played
      ? 'Wins ' + st.w + ' · Losses ' + st.l + ' · games started: ' + played : '';
  }
  function syncContinue() {
    var sv = store('save');
    var btn = $('btn-continue');
    if (sv && sv.b) {
      btn.classList.remove('hidden');
      btn.textContent = 'Continue ' + (sv.mode === 'duo' ? '2-player' : LEVELS[clamp(sv.level || 0, 0, 2)]) +
        ' game · ' + (sv.on[1] + sv.hand[1]) + ' – ' + (sv.on[2] + sv.hand[2]);
    } else btn.classList.add('hidden');
  }
  function segGroup(selector, attr, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset[attr];
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset[attr];
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  function syncSegs() {
    document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
      b.classList.toggle('on', +b.dataset.level === level);
      b.setAttribute('aria-pressed', String(+b.dataset.level === level));
    });
    document.querySelectorAll('.seg-btn.side').forEach(function (b) {
      b.classList.toggle('on', +b.dataset.side === sidePref);
      b.setAttribute('aria-pressed', String(+b.dataset.side === sidePref));
    });
  }
  segGroup('.seg-btn.lvl', 'level', level, function (v) { level = v; opp = v; store('opp', v); });
  segGroup('.seg-btn.side', 'side', sidePref, function (v) { sidePref = v; store('side', v); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  $('btn-continue').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); continueGame(); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Mill', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  function toggleSound() {
    muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  }
  soundBtn.addEventListener('click', function (e) { e.currentTarget.blur(); toggleSound(); });
  syncSound(); updateRecord(); syncContinue();

  // fullscreen: red button inside the game, menu included.
  // iPhone Safari has no element fullscreen: the button stays hidden.
  // If the request is refused (iframe without allowfullscreen) it hides.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  window.addEventListener('resize', function () { if (playing) render(); });
  document.addEventListener('pewplay-theme', function () { if (playing) render(); });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* demo positions for screenshots, as in the original (?demo=1..3) */
  function demo(n) {
    mode = 'cpu'; humanColor = 1; playing = true; paused = false; timers = [];
    showStage();
    resetGame();
    var seq = { 1: [0, 9, 2, 17, 4, 21, 23, 13],
                2: [0, 9, 2, 17, 4, 21, 23, 13, 6, 15, 18, 10, 20, 11, 8, 3, 12, 22],
                3: [0, 9, 2, 17] }[n] || [];
    seq.forEach(function (i) {
      if (S.b[i]) return;
      var st = applyMove(S, S.turn, [-1, i]);
      S.b = st.b; S.hand = st.hand; S.on = st.on;
      S.turn = 3 - S.turn;
    });
    if (n === 3) {
      var st3 = applyMove(S, 1, [-1, 1]);
      S.b = st3.b; S.hand = st3.hand; S.on = st3.on;
      S.turn = 1; S.removing = true;
      S.last = { kind: 'move', mover: 1, from: -1, to: 1, rem: -1, mill: [0, 1, 2] };
    } else {
      S.turn = 1;
      S.last = { kind: 'move', mover: 2, from: -1, to: seq[seq.length - 1], rem: -1, mill: null };
    }
    render();
  }

  /* ---------- main loop: timers and online heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var vv = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && vv && !vv.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && vv && !vv.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  resetGame();
  playing = false;
  var demoN = /[?&]demo=([1-3])/.exec(location.search);
  if (demoN) demo(+demoN[1]);
  requestAnimationFrame(frame);
})();
