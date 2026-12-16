// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// mill online relay, finto Firebase semantica RTDB vera, diretto off.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];

/* engine replica for the bot (same geometry/evaluate as game.js) */
const PTS = [];
for (let r = 0; r < 3; r++) { const a = r, b = 3, c = 6 - r; PTS.push([a,a],[b,a],[c,a],[c,b],[c,c],[b,c],[a,c],[a,b]); }
const ADJ = PTS.map(() => []);
for (let r = 0; r < 3; r++) for (let k = 0; k < 8; k++) { const i = r*8+k, j = r*8+(k+1)%8; ADJ[i].push(j); ADJ[j].push(i); }
[1,3,5,7].forEach(kk => { for (let rr = 0; rr < 2; rr++) { const i = rr*8+kk, j = (rr+1)*8+kk; ADJ[i].push(j); ADJ[j].push(i); } });
const MILLS = [];
for (let r = 0; r < 3; r++) [0,2,4,6].forEach(kk => MILLS.push([r*8+kk, r*8+kk+1, r*8+(kk+2)%8]));
[1,3,5,7].forEach(kk => MILLS.push([kk, 8+kk, 16+kk]));
const MILLS_OF = PTS.map((_, i) => MILLS.filter(m => m.includes(i)));
const cloneS = s => ({ b: s.b.slice(), hand: s.hand.slice(), on: s.on.slice() });
const inMill = (b, i) => MILLS_OF[i].some(m => m.every(j => b[j] === b[i]));
const phaseOf = (s, c) => s.hand[c] > 0 ? 'place' : s.on[c] === 3 ? 'fly' : 'move';
function moves(s, c) {
  const out = [], ph = phaseOf(s, c);
  if (ph === 'place') { for (let i = 0; i < 24; i++) if (!s.b[i]) out.push([-1, i]); return out; }
  for (let i = 0; i < 24; i++) {
    if (s.b[i] !== c) continue;
    const t = ph === 'fly' ? PTS.map((_, n) => n) : ADJ[i];
    for (const j of t) if (!s.b[j]) out.push([i, j]);
  }
  return out;
}
function removable(s, c) {
  const opp = 3 - c, all = [];
  for (let i = 0; i < 24; i++) if (s.b[i] === opp) all.push(i);
  const free = all.filter(i => !inMill(s.b, i));
  return free.length ? free : all;
}
function applyMove(s, c, mv) {
  const n = cloneS(s);
  if (mv[0] < 0) { n.hand[c]--; n.on[c]++; } else n.b[mv[0]] = 0;
  n.b[mv[1]] = c;
  return n;
}
const lost = (s, c) => s.hand[c] === 0 && (s.on[c] < 3 || !moves(s, c).length);
function evaluate(s, c) {
  const o = 3 - c;
  if (lost(s, o)) return 1e5;
  if (lost(s, c)) return -1e5;
  let v = ((s.on[c] + s.hand[c]) - (s.on[o] + s.hand[o])) * 100;
  MILLS.forEach(m => {
    const mine = m.filter(i => s.b[i] === c).length;
    const theirs = m.filter(i => s.b[i] === o).length;
    const empty = 3 - mine - theirs;
    if (mine === 3) v += 30;
    if (theirs === 3) v -= 30;
    if (mine === 2 && empty === 1) v += 18;
    if (theirs === 2 && empty === 1) v -= 22;
  });
  if (!s.hand[c] && !s.hand[o]) v += (moves(s, c).length - moves(s, o).length) * 4;
  return v;
}
function children(s, c) {
  const out = [];
  moves(s, c).forEach(mv => {
    const n = applyMove(s, c, mv);
    if (inMill(n.b, mv[1])) {
      removable(n, c).forEach(r => {
        const k = cloneS(n); k.b[r] = 0; k.on[3 - c]--;
        out.push({ mv, rem: r, s: k, mill: true });
      });
    } else out.push({ mv, rem: -1, s: n, mill: false });
  });
  out.sort((a, b) => (b.mill ? 1 : 0) - (a.mill ? 1 : 0));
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
const bestPlay = (s, c, depth) => { const r = search(s, c, depth, -Infinity, Infinity, true); return r.k || null; };
// weak guest: worst child by own evaluate, so the strong host closes the game
const worstPlay = (s, c) => {
  const ch = children(s, c);
  if (!ch.length) return null;
  ch.sort((a, b) => (evaluate(a.s, c) + Math.random() * 5) - (evaluate(b.s, c) + Math.random() * 5));
  return ch[0];
};

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('mill:muted', 'true'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(3000);

  const info = async p => p.evaluate(() => {
    const pts = [...document.querySelectorAll('#points .pt')];
    return {
      hudTurn: document.getElementById('sb-turn').textContent,
      hudScore: document.getElementById('sb-name-1').textContent + ' ' + document.getElementById('sb-score-1').textContent + ' - ' + document.getElementById('sb-score-2').textContent + ' ' + document.getElementById('sb-name-2').textContent,
      result: document.getElementById('result').textContent,
      hint: document.getElementById('hint').textContent,
      board: pts.map(b => b.classList.contains('p1') ? 1 : b.classList.contains('p2') ? 2 : 0),
      hand1: document.querySelectorAll('#hand-1 .mini').length,
      hand2: document.querySelectorAll('#hand-2 .mini').length,
      removable: pts.map((b, i) => b.classList.contains('removable') ? i : -1).filter(i => i >= 0),
      targets: pts.filter(b => b.classList.contains('target')).length,
      panel: !document.getElementById('overlay').classList.contains('hidden'),
      ovName: document.getElementById('ov-name').textContent,
      ovText: document.getElementById('ov-text').textContent,
    };
  });
  const show = async label => {
    const h = await info(host), g = await info(guest);
    console.log(label, 'HOST', h.hudTurn, '|', h.hudScore, '|', h.result, '|| GUEST', g.hudTurn, '|', g.hudScore, '|', g.result);
  };
  await show('join');
  const j = await info(guest), jh = await info(host);
  const joinOk = j.board.length === 24 && j.board.every(x => x === 0)
    && j.hand1 === 9 && j.hand2 === 9 && /Rival to move/.test(j.hudTurn)
    && /Waiting/.test(j.hint) && /Your turn/.test(jh.hudTurn) && jh.targets === 24;
  console.log('join ok', joinOk);

  async function clickPt(page, i) {
    await page.evaluate(idx => document.querySelectorAll('#points .pt')[idx].click(), i);
  }
  // host page plays strong (depth 4/3), guest page weak (depth 1): game must end
  async function fullMatch(label) {
    let actions = 0, removals = 0, idle = 0;
    while (actions < 800) {
      const h = await info(host), g = await info(guest);
      if (h.panel && g.panel) break;
      const nums = t => (t.match(/\d+/g) || []).join('-');
      if (JSON.stringify(h.board) !== JSON.stringify(g.board) || nums(h.hudScore) !== nums(g.hudScore)) {
        if (++idle > 40) { console.log(label, 'DESYNC', h.hudScore, g.hudScore); return false; }
        await sleep(200); continue;
      }
      const moverIsHost = /Your turn/.test(h.hudTurn);
      const moverIsGuest = /Your turn/.test(g.hudTurn);
      if (!moverIsHost && !moverIsGuest) {
        if (++idle > 40) { console.log(label, 'NO MOVER'); await show(label); return false; }
        await sleep(200); continue;
      }
      idle = 0;
      const page = moverIsHost ? host : guest;
      const mine = moverIsHost ? h : g;
      const turnColor = /●/.test(mine.hudTurn) ? 1 : 2;
      const s = {
        b: h.board.slice(),
        hand: [0, h.hand1, h.hand2],
        on: [0, h.board.filter(x => x === 1).length, h.board.filter(x => x === 2).length],
      };
      if (mine.removable.length) {
        // pick removal with best evaluate after taking
        let bestR = mine.removable[0], bestV = -Infinity;
        for (const r of mine.removable) {
          const k = cloneS(s); k.b[r] = 0; k.on[3 - turnColor]--;
          const v = evaluate(k, turnColor) * (moverIsHost ? 1 : -1);
          if (v > bestV) { bestV = v; bestR = r; }
        }
        await clickPt(page, bestR);
        removals++; actions++;
        await sleep(300);
        continue;
      }
      const k = moverIsHost ? bestPlay(s, turnColor, phaseOf(s, turnColor) === 'place' ? 3 : 4) : worstPlay(s, turnColor);
      if (!k) { console.log(label, 'NO MOVE for', turnColor); await show(label); return false; }
      if (k.mv[0] >= 0) { await clickPt(page, k.mv[0]); await sleep(120); }
      await clickPt(page, k.mv[1]);
      actions++;
      await sleep(300);
      if (actions % 40 === 0) console.log(label, 'actions', actions, 'score', (await info(host)).hudScore);
    }
    // panel may lag 1.1s (reduced -> 0.3s)
    for (let i = 0; i < 30; i++) {
      const h = await info(host), g = await info(guest);
      if (h.panel && g.panel) break;
      await sleep(300);
    }
    const h = await info(host), g = await info(guest);
    const mirror = (h.ovName === 'You win!' && g.ovName === 'Rival wins')
      || (g.ovName === 'You win!' && h.ovName === 'Rival wins');
    const ok = h.panel && g.panel && mirror
      && JSON.stringify(h.board) === JSON.stringify(g.board)
      && (h.hudScore.match(/\d+/g)||[]).join() === (g.hudScore.match(/\d+/g)||[]).join() && (h.ovText.match(/\d+/g)||[]).join() === (g.ovText.match(/\d+/g)||[]).join() && h.ovText.split('\n')[2] === g.ovText.split('\n')[2];
    console.log(label, 'over actions', actions, 'removals', removals, 'score', h.hudScore,
      'hostPanel', h.ovName, 'guestPanel', g.ovName, 'ok', ok);
    await show(label + ' over');
    return ok;
  }
  let ok1 = joinOk && await fullMatch('m1');
  console.log('match1 ok', ok1);

  let ok2 = false;
  if (ok1) {
    await guest.click('#ov-primary');
    await sleep(800);
    await host.click('#ov-primary');
    let started = false;
    for (let i = 0; i < 60 && !started; i++) {
      const h = await info(host), g = await info(guest);
      started = !h.panel && !g.panel && g.board.every(x => x === 0) && h.board.every(x => x === 0)
        && g.hand1 === 9 && g.hand2 === 9
        && /Your turn/.test(g.hudTurn) && /●/.test(g.hudTurn) && g.targets === 24
        && /Rival to move/.test(h.hudTurn);
      if (!started) await sleep(250);
    }
    await show('rematch');
    console.log('rematch started guest light first:', started);
    if (started) {
      ok2 = await fullMatch('m2');
      console.log('match2 ok', ok2);
    }
  }
  console.log('--- ERROR LOGS (' + logs.length + ') ---');
  logs.slice(0, 15).forEach(l => console.log(l));
  await browser.close(); server.close();
  process.exit(logs.length || !ok1 || !ok2 ? 2 : 0);
})().catch(e => { console.error('SCRIPT FAIL', e.message); logs.slice(0, 15).forEach(l => console.log(l)); process.exit(1); });
