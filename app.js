// Copyright (c) 2026 Seth Maisiri. MIT License.
(() => {
'use strict';
const $ = id => document.getElementById(id);
const DEG = Math.PI / 180;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
const canvas = $('c'), ctx = canvas.getContext('2d'), stage = $('stage');

const MODES = {
  cqb:    { name: 'Close quarters',   life: 1.5, n: 3, delay: 0.15, help: 'Pop-ups appear 6 to 16 m out and drop after 1.5 seconds. Click to shoot. Head 150, body 100.' },
  long:   { name: 'Long range',       life: 3.5, n: 1, delay: 0.35, help: 'One target at a time, 90 to 220 m out. Hold right mouse to scope in at 4x and click to shoot. The range shows over the target.' },
  track:  { name: 'Tracking',         life: 0,   n: 1, delay: 0,    help: 'Hold left mouse and keep the crosshair on the strafing target. Score builds for every second you stay on it.' },
  switch: { name: 'Target switching', life: 0,   n: 5, delay: 0.06, help: 'Five targets stay up until you hit them. Clear one and another appears somewhere new.' }
};
const DEF = { cm360: 30, dpi: 800, fov: 90, dur: 60, aim: 'capture', xh: 'cross', xhc: '#b8f23a', xhs: 14, snd: true };
const cfg = Object.assign({}, DEF, store.get('fl.cfg', {}));
let modeKey = store.get('fl.mode', 'cqb'); if (!MODES[modeKey]) modeKey = 'cqb';

const C = { skyTop: '#1b252b', haze: '#68705c', groundNear: '#434b39', groundDeep: '#181e14', ridge: '#39423a',
  body: '#e5632f', bodyHot: '#ff8a55', head: '#f2a35c', headHot: '#ffd08a', ink: 'rgba(0,0,0,.5)' };

let W = 1, H = 1, dpr = 1;
let state = 'idle';           // idle | ready | running | paused | done
let yaw = 0, pitch = 0, scoped = false, locked = false, wantLock = false, firing = false;
let mouseX = 0, mouseY = 0;
let targets = [], fx = [], stats = null, simT = 0, tLeft = 0, readyLeft = 0, nextSpawn = 0, hitFlash = 0, hitHead = false, tr = null;

function resize() {
  const r = stage.getBoundingClientRect();
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!locked) { mouseX = W / 2; mouseY = H / 2; }
}
new ResizeObserver(resize).observe(stage); resize();
if (document.fonts && document.fonts.load) { document.fonts.load('500 12px "IBM Plex Mono"').catch(() => {}); }

/* ---------- camera ---------- */
const curHfov = () => scoped ? 2 * Math.atan(Math.tan(cfg.fov * DEG / 2) / 4) : cfg.fov * DEG;
const focal = () => (W / 2) / Math.tan(curHfov() / 2);
function toCam(x, y, z) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const x1 = x * cy - z * sy, z1 = x * sy + z * cy;
  return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
}
function place(t) { t.x = t.d * Math.sin(t.az); t.z = t.d * Math.cos(t.az); }
function proj(t) {
  const c = toCam(t.x, t.y, t.z);
  if (c[2] < 0.3) return null;
  const s = focal() / c[2];
  return { sx: W / 2 + c[0] * s, sy: H / 2 - c[1] * s, s, depth: c[2] };
}
function aimPoint() { return (locked || scoped) ? [W / 2, H / 2] : [mouseX, mouseY]; }
function zoneAt(p, ax, ay) {
  const dx = ax - p.sx, dy = ay - p.sy, hr = 0.15 * p.s, hcy = -0.66 * p.s;
  if (dx * dx + (dy - hcy) * (dy - hcy) <= hr * hr) return 2;
  if (Math.abs(dx) <= 0.25 * p.s && dy >= -0.5 * p.s && dy <= 0.5 * p.s) return 1;
  return 0;
}

/* ---------- audio ---------- */
let ac = null;
function beep(freq, dur, type, vol) {
  if (!cfg.snd) return;
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
  } catch (e) {}
}

/* ---------- run logic ---------- */
function azMax() {
  const base = { cqb: 50, long: 55, switch: 70, track: 0 }[modeKey] * DEG;
  return locked ? base : Math.min(base, (cfg.fov / 2) * 0.78 * DEG);
}
function spawn() {
  const am = azMax(); let az = 0;
  for (let i = 0; i < 12; i++) { az = (Math.random() * 2 - 1) * am; if (targets.every(t => Math.abs(t.az - az) > 9 * DEG)) break; }
  let d, y;
  if (modeKey === 'cqb') { d = 6 + Math.random() * 10; y = -0.4 + Math.random() * 1.6; }
  else if (modeKey === 'long') { const lo = locked ? 90 : 35, hi = locked ? 220 : 90; d = lo + Math.random() * (hi - lo); y = -0.8 + Math.random() * 1.6; }
  else { d = 18 + Math.random() * 10; y = -0.3 + Math.random() * 1.3; }
  const t = { az, d, y, born: simT, life: MODES[modeKey].life, hot: false };
  place(t); targets.push(t);
}
function resetRun() {
  stats = { score: 0, shots: 0, hits: 0, heads: 0, escaped: 0, ttk: [], onTime: 0, elapsed: 0 };
  targets = []; fx = []; simT = 0; tLeft = cfg.dur; nextSpawn = 0; yaw = 0; pitch = 0; scoped = false; firing = false; hitFlash = 0;
  if (modeKey === 'track') {
    tr = { t: 0, p1: Math.random() * 6.28, p2: Math.random() * 6.28, p3: Math.random() * 6.28 };
    const t = { az: 0, d: 25, y: 0.3, born: 0, life: 0, hot: false }; place(t); targets.push(t);
  }
}
function shoot() {
  if (state !== 'running' || modeKey === 'track') return;
  stats.shots++;
  const [ax, ay] = aimPoint();
  let best = null, bz = 0, bp = null, bd = 1e9;
  for (const t of targets) {
    const p = proj(t); if (!p) continue;
    const z = zoneAt(p, ax, ay);
    if (z && p.depth < bd) { best = t; bz = z; bp = p; bd = p.depth; }
  }
  if (!best) { beep(140, 0.05, 'sawtooth', 0.03); return; }
  stats.hits++; if (bz === 2) stats.heads++;
  const pts = bz === 2 ? 150 : 100; stats.score += pts;
  stats.ttk.push((simT - best.born) * 1000);
  fx.push({ x: bp.sx, y: bp.sy - 0.9 * bp.s, age: 0, txt: '+' + pts, head: bz === 2 });
  hitFlash = 0.16; hitHead = bz === 2;
  beep(bz === 2 ? 1040 : 660, bz === 2 ? 0.09 : 0.06, 'square', 0.035);
  targets.splice(targets.indexOf(best), 1);
  nextSpawn = MODES[modeKey].delay;
}
function update(dt) {
  for (const f of fx) f.age += dt;
  fx = fx.filter(f => f.age < 0.7);
  if (hitFlash > 0) hitFlash -= dt;
  if (state === 'ready') { readyLeft -= dt; if (readyLeft <= 0) state = 'running'; return; }
  if (state !== 'running') return;
  simT += dt; tLeft -= dt; stats.elapsed += dt;
  const M = MODES[modeKey];
  if (modeKey === 'track') {
    const t = targets[0], A = locked ? 1 : 0.55; tr.t += dt;
    t.az = (18 * Math.sin(0.7 * tr.t + tr.p1) + 6 * Math.sin(1.9 * tr.t + tr.p2)) * DEG * A;
    t.y = 0.3 + 0.5 * Math.sin(1.3 * tr.t + tr.p3); t.d = 25; place(t);
    t.hot = false;
    if (firing) {
      const p = proj(t), [ax, ay] = aimPoint();
      const z = p ? zoneAt(p, ax, ay) : 0;
      if (z) { t.hot = true; stats.onTime += dt; stats.score += dt * (z === 2 ? 150 : 100); }
    }
  } else {
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      if (M.life && simT - t.born > M.life) { targets.splice(i, 1); stats.escaped++; nextSpawn = Math.max(nextSpawn, M.delay); }
    }
    nextSpawn -= dt;
    if (targets.length < M.n && nextSpawn <= 0) { spawn(); nextSpawn = M.delay; }
  }
  if (tLeft <= 0) finish();
}
function bestKey() { return 'fl.best.' + modeKey + '.' + cfg.dur; }
function finish() {
  state = 'done'; firing = false; scoped = false; stats.score = Math.round(stats.score);
  const prev = store.get(bestKey(), 0), isBest = stats.score > prev;
  if (isBest) store.set(bestKey(), stats.score);
  updateBests(); exitLock(); showOv('done', isBest);
}

/* ---------- pointer lock and flow ---------- */
async function lock() {
  try {
    let r = canvas.requestPointerLock({ unadjustedMovement: true }); if (r && r.then) await r;
  } catch (e) {
    try { const r2 = canvas.requestPointerLock(); if (r2 && r2.then) await r2; } catch (e2) { return false; }
  }
  return document.pointerLockElement === canvas;
}
function exitLock() { try { if (document.pointerLockElement) document.exitPointerLock(); } catch (e) {} }
async function startRun() {
  hideOv(); resetRun(); wantLock = cfg.aim === 'capture'; state = 'ready'; readyLeft = 1.2;
  if (wantLock) {
    const ok = await lock();
    if (!ok) { wantLock = false; say('Mouse capture is not available here, so the cursor aims. Targets stay closer and scoping is off.'); }
  }
}
async function resume() {
  if (wantLock) {
    const ok = await lock();
    if (!ok) { say('The browser needs a moment before it can capture the mouse again. Click Resume once more.'); return; }
  }
  hideOv(); state = 'ready'; readyLeft = 0.8;
}
function pause() {
  if (state !== 'running' && state !== 'ready') return;
  state = 'paused'; scoped = false; firing = false; showOv('paused');
}
function toIdle() { state = 'idle'; scoped = false; firing = false; wantLock = false; exitLock(); showOv('idle'); }
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!document.pointerLockElement && measuring) { measuring = false; dpLive('Cancelled.'); }
  if (!locked && wantLock && (state === 'running' || state === 'ready')) pause();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') pause(); });
window.addEventListener('blur', pause);

document.addEventListener('mousemove', e => {
  if (!locked || (state !== 'running' && state !== 'ready')) return;
  if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
  const k = scoped ? Math.tan(curHfov() / 2) / Math.tan(cfg.fov * DEG / 2) : 1;
  const rpc = (2 * Math.PI) / ((cfg.cm360 / 2.54) * cfg.dpi) * k;
  yaw = Math.max(-95 * DEG, Math.min(95 * DEG, yaw + e.movementX * rpc));
  pitch = Math.max(-80 * DEG, Math.min(80 * DEG, pitch - e.movementY * rpc));
});
function setMouse(e) { const r = canvas.getBoundingClientRect(); mouseX = (e.clientX - r.left) * (W / r.width); mouseY = (e.clientY - r.top) * (H / r.height); }
canvas.addEventListener('pointermove', e => { if (!locked) setMouse(e); });
canvas.addEventListener('pointerdown', e => {
  if (!locked) setMouse(e);
  if (e.button === 2) { if (modeKey === 'long' && locked && state === 'running') scoped = true; e.preventDefault(); return; }
  firing = true; shoot(); e.preventDefault();
});
window.addEventListener('pointerup', e => { if (e.button === 2) scoped = false; else firing = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());

/* ---------- overlay ---------- */
const ov = $('ov'), rows = $('ovRows');
function hideOv() { ov.hidden = true; }
function addRow(label, value, big) {
  const dt = document.createElement('dt'), dd = document.createElement('dd');
  dt.textContent = label; dd.textContent = value; if (big) dd.className = 'big';
  rows.append(dt, dd);
}
function showOv(kind, isBest) {
  ov.hidden = false; rows.hidden = true; rows.textContent = ''; $('ovBadge').hidden = true;
  $('end').hidden = kind !== 'paused';
  const M = MODES[modeKey];
  if (kind === 'idle') {
    $('ovTitle').textContent = M.name;
    let help = M.help;
    if (cfg.aim === 'cursor' && modeKey === 'long') help += ' In cursor mode targets are closer and scoping is off.';
    $('ovBody').textContent = help; $('ovEsc').hidden = false; $('go').textContent = 'Start run';
  } else if (kind === 'paused') {
    $('ovTitle').textContent = 'Paused'; $('ovBody').textContent = 'Your score is kept. Resume when you are ready.';
    $('ovEsc').hidden = true; $('go').textContent = 'Resume';
  } else {
    const s = stats; $('ovTitle').textContent = M.name + ' done'; $('ovBody').textContent = ''; $('ovEsc').hidden = true;
    rows.hidden = false;
    addRow('Score', String(s.score), true);
    if (modeKey === 'track') {
      addRow('Time on target', Math.round(100 * s.onTime / Math.max(0.1, s.elapsed)) + '%');
      addRow('Seconds on target', s.onTime.toFixed(1) + ' s');
    } else {
      addRow('Accuracy', s.shots ? Math.round(100 * s.hits / s.shots) + '%' : '0%');
      addRow('Targets down', String(s.hits));
      addRow('Headshots', s.hits ? Math.round(100 * s.heads / s.hits) + '%' : '0%');
      addRow('Avg. time to kill', s.ttk.length ? Math.round(s.ttk.reduce((a, b) => a + b, 0) / s.ttk.length) + ' ms' : '-');
      if (M.life) addRow('Got away', String(s.escaped));
    }
    $('ovBadge').hidden = !isBest; $('go').textContent = 'Run again';
  }
  $('go').focus({ preventScroll: true });
}
$('go').addEventListener('click', () => { if (state === 'paused') resume(); else startRun(); });
$('end').addEventListener('click', toIdle);

let noteTimer = 0;
function say(msg) { $('note').textContent = msg; clearTimeout(noteTimer); noteTimer = setTimeout(() => { $('note').textContent = ''; }, 7000); }

/* ---------- drill picker and settings ---------- */
function updateBests() {
  for (const k of Object.keys(MODES)) {
    const b = store.get('fl.best.' + k + '.' + cfg.dur, 0);
    $('best-' + k).textContent = b ? 'Best ' + b + ' (' + cfg.dur + ' s)' : 'No score yet';
  }
}
document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => {
  modeKey = b.dataset.mode; store.set('fl.mode', modeKey);
  document.querySelectorAll('.mode').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  toIdle();
}));
document.querySelectorAll('.mode').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.mode === modeKey)));

const F = { cm360: $('cm360'), dpi: $('dpi'), fov: $('fov'), dur: $('dur'), aim: $('aim'), xh: $('xh'), xhc: $('xhc'), xhs: $('xhs'), snd: $('snd') };
function syncFields() {
  F.cm360.value = cfg.cm360; F.dpi.value = cfg.dpi; F.fov.value = cfg.fov; F.dur.value = String(cfg.dur);
  F.aim.value = cfg.aim; F.xh.value = cfg.xh; F.xhc.value = cfg.xhc; F.xhs.value = cfg.xhs; F.snd.checked = !!cfg.snd;
  $('fovOut').textContent = cfg.fov + '°'; $('xhsOut').textContent = cfg.xhs + ' px';
}
function readFields() {
  const n = (el, lo, hi, d) => { const v = parseFloat(el.value); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  cfg.cm360 = n(F.cm360, 2, 250, cfg.cm360); cfg.dpi = n(F.dpi, 100, 32000, cfg.dpi); cfg.fov = n(F.fov, 60, 120, 90);
  cfg.dur = n(F.dur, 30, 90, 60); cfg.aim = F.aim.value; cfg.xh = F.xh.value; cfg.xhc = F.xhc.value; cfg.xhs = n(F.xhs, 6, 40, 14); cfg.snd = F.snd.checked;
  $('fovOut').textContent = cfg.fov + '°'; $('xhsOut').textContent = cfg.xhs + ' px';
  store.set('fl.cfg', cfg); updateBests();
  if (state === 'idle') showOv('idle');
}
Object.values(F).forEach(el => el.addEventListener('input', readFields));
syncFields(); updateBests(); showOv('idle');

/* ---------- DPI measuring ---------- */
const dp = { panel: $('dpiPanel'), dist: $('dpiDist'), live: $('dpiLive'), res: $('dpiRes'), use: $('dpiUse'), clear: $('dpiClear') };
const COMMON = [400, 500, 600, 800, 1000, 1200, 1600, 2000, 2400, 3200, 4000, 4800, 6400];
let measuring = false, mX = 0, mY = 0, mShown = 0, runs = [], suggested = 0;
function dpLive(msg) { dp.live.textContent = msg; }
async function measureStart() {
  if (state === 'running' || state === 'ready') { dpLive('Pause or end the current run first.'); return; }
  if (!(parseFloat(dp.dist.value) >= 3)) { dpLive('Enter a distance of at least 3 cm.'); return; }
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  mX = 0; mY = 0; let ok = false;
  try { const r = dp.panel.requestPointerLock({ unadjustedMovement: true }); if (r && r.then) await r; ok = document.pointerLockElement === dp.panel; }
  catch (e) { try { const r2 = dp.panel.requestPointerLock(); if (r2 && r2.then) await r2; ok = document.pointerLockElement === dp.panel; } catch (e2) { ok = false; } }
  if (!ok) { dpLive('Mouse capture is not available here, so the page cannot count movement. Check the DPI button on the mouse or its manual instead.'); return; }
  measuring = true; dpLive('Move the mouse the full distance along your ruler, then click or press Space. Esc cancels.');
}
function measureFinish() {
  const counts = Math.hypot(mX, mY), cm = parseFloat(dp.dist.value);
  measuring = false; try { document.exitPointerLock(); } catch (e) {}
  if (counts < 50) { dpLive('Almost no movement was counted. Try again.'); return; }
  runs.push(counts / (cm / 2.54));
  dpLive('Run ' + runs.length + ' recorded. Run it again for a better average, or use the result below.');
  renderRuns();
}
function renderRuns() {
  const avg = runs.reduce((a, b) => a + b, 0) / runs.length, lo = Math.min(...runs), hi = Math.max(...runs);
  let snap = COMMON[0]; for (const c of COMMON) if (Math.abs(c - avg) < Math.abs(snap - avg)) snap = c;
  suggested = Math.abs(snap - avg) / snap <= 0.06 ? snap : Math.round(avg);
  let t = 'Runs: ' + runs.map(r => Math.round(r)).join(', ') + '. Average ' + Math.round(avg) + ' DPI.';
  if (suggested === snap) t += ' That is close to the common setting of ' + snap + '.';
  if (runs.length > 1 && (hi - lo) / avg > 0.1) t += ' The runs differ by more than 10%, so move in a straighter line and keep the same distance.';
  dp.res.textContent = t; dp.use.textContent = 'Use ' + suggested + ' DPI'; dp.use.hidden = false; dp.clear.hidden = false;
}
document.addEventListener('mousemove', e => {
  if (!measuring || document.pointerLockElement !== dp.panel) return;
  mX += e.movementX; mY += e.movementY;
  const now = performance.now();
  if (now - mShown > 80) { mShown = now; dpLive('Counted ' + Math.round(Math.hypot(mX, mY)) + '. Click or press Space at the end mark. Esc cancels.'); }
});
document.addEventListener('mousedown', e => { if (measuring) { e.preventDefault(); measureFinish(); } });
document.addEventListener('keydown', e => { if (measuring && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); measureFinish(); } });
$('dpiOpen').addEventListener('click', () => { dp.panel.hidden = false; dp.panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
$('dpiClose').addEventListener('click', () => { measuring = false; exitLock(); dp.panel.hidden = true; });
$('dpiStart').addEventListener('click', measureStart);
dp.use.addEventListener('click', () => { cfg.dpi = suggested; F.dpi.value = suggested; readFields(); dpLive('DPI field set to ' + suggested + '.'); });
dp.clear.addEventListener('click', () => { runs = []; suggested = 0; dp.res.textContent = ''; dp.use.hidden = true; dp.clear.hidden = true; dpLive(''); });

/* ---------- drawing ---------- */
const NEAR = 0.2;
function seg(p, x1, y1, z1, x2, y2, z2, f) {
  let a = toCam(x1, y1, z1), b = toCam(x2, y2, z2);
  if (a[2] < NEAR && b[2] < NEAR) return;
  if (a[2] < NEAR) { const t = (NEAR - a[2]) / (b[2] - a[2]); a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]; }
  else if (b[2] < NEAR) { const t = (NEAR - b[2]) / (a[2] - b[2]); b = [b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t, NEAR]; }
  p.moveTo(W / 2 + a[0] * f / a[2], H / 2 - a[1] * f / a[2]);
  p.lineTo(W / 2 + b[0] * f / b[2], H / 2 - b[1] * f / b[2]);
}
function ridgeEl(az) { return Math.max(0.3, 1.6 + 2.2 * Math.sin(az * 3 + 1) + 1.3 * Math.sin(az * 7.3 + 2) + 0.8 * Math.sin(az * 13 + 0.5)) * DEG; }
function drawWorld(f) {
  const cx = W / 2, cy = H / 2, hy = cy + f * Math.tan(pitch);
  let g = ctx.createLinearGradient(0, hy - H * 1.1, 0, hy);
  g.addColorStop(0, C.skyTop); g.addColorStop(1, C.haze);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, Math.min(H, Math.max(0, hy)));
  if (hy < H) {
    g = ctx.createLinearGradient(0, hy, 0, hy + H * 1.2);
    g.addColorStop(0, C.groundNear); g.addColorStop(1, C.groundDeep);
    const y0 = Math.max(0, hy); ctx.fillStyle = g; ctx.fillRect(0, y0, W, H - y0);
  }
  // distant ridge, fixed on the horizon so turning has a visible reference
  ctx.fillStyle = C.ridge;
  let top = [], bot = [];
  const flush = () => {
    if (top.length > 1) { ctx.beginPath(); ctx.moveTo(top[0][0], top[0][1]); for (const q of top) ctx.lineTo(q[0], q[1]); for (let i = bot.length - 1; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]); ctx.closePath(); ctx.fill(); }
    top = []; bot = [];
  };
  for (let a = -180; a <= 180; a += 2) {
    const az = a * DEG, e = ridgeEl(az);
    const c1 = toCam(1000 * Math.cos(e) * Math.sin(az), 1000 * Math.sin(e), 1000 * Math.cos(e) * Math.cos(az));
    const c2 = toCam(1000 * Math.sin(az), 0, 1000 * Math.cos(az));
    if (c1[2] < 1 || c2[2] < 1) { flush(); continue; }
    top.push([cx + c1[0] * f / c1[2], cy - c1[1] * f / c1[2]]); bot.push([cx + c2[0] * f / c2[2], cy - c2[1] * f / c2[2]]);
  }
  flush();
  // range floor grid
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(228,224,200,.11)';
  let p = new Path2D();
  for (let x = -400; x <= 400; x += 8) seg(p, x, -1.7, 1, x, -1.7, 500, f);
  for (const z of [4, 6, 8, 11, 15, 20, 27, 36, 48, 64, 85, 115, 155, 210, 280, 380]) seg(p, -500, -1.7, z, 500, -1.7, z, f);
  ctx.stroke(p);
}
function roundRectPath(x, y, w, h, r) { if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }
function drawTarget(t, p) {
  let k = Math.min(1, (simT - t.born) / 0.08), alpha = k;
  if (t.life) { const left = t.life - (simT - t.born); if (left < 0.3) alpha = Math.max(0.25, left / 0.3); }
  const s = p.s * (0.7 + 0.3 * k), x = p.sx, y = p.sy;
  ctx.globalAlpha = alpha;
  const g = toCam(t.x, -1.7, t.z), gy = H / 2 - g[1] * focal() / Math.max(g[2], NEAR);
  if (g[2] > NEAR && gy > y + 0.5 * s) { ctx.strokeStyle = '#242a20'; ctx.lineWidth = Math.max(1, 0.05 * s); ctx.beginPath(); ctx.moveTo(x, y + 0.5 * s); ctx.lineTo(x, gy); ctx.stroke(); }
  ctx.fillStyle = t.hot ? C.bodyHot : C.body; ctx.strokeStyle = C.ink; ctx.lineWidth = 1;
  ctx.beginPath(); roundRectPath(x - 0.25 * s, y - 0.5 * s, 0.5 * s, 1.0 * s, 0.07 * s); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.arc(x, y, 0.17 * s, 0, 6.2832); ctx.stroke();
  ctx.fillStyle = t.hot ? C.headHot : C.head; ctx.strokeStyle = C.ink;
  ctx.beginPath(); ctx.arc(x, y - 0.66 * s, 0.15 * s, 0, 6.2832); ctx.fill(); ctx.stroke();
  if (modeKey === 'long') {
    ctx.fillStyle = '#cdb878'; ctx.font = '500 ' + Math.max(10, Math.min(14, W / 70)) + 'px "IBM Plex Mono", monospace'; ctx.textAlign = 'center';
    ctx.fillText(Math.round(t.d) + ' m', x, y - 0.66 * s - 0.15 * s - 6);
  }
  ctx.globalAlpha = 1;
}
function drawCompass(f) {
  const yd = yaw / DEG, span = Math.atan(W / 2 / f) / DEG + 6, fs = Math.max(9, Math.min(12, W / 80));
  ctx.font = '500 ' + fs + 'px "IBM Plex Mono", monospace'; ctx.textAlign = 'center'; ctx.lineWidth = 1;
  ctx.fillStyle = 'rgba(8,11,6,.45)'; ctx.fillRect(0, 0, W, fs * 2.6);
  const base = fs * 2.2;
  ctx.strokeStyle = 'rgba(228,224,200,.55)'; ctx.fillStyle = 'rgba(228,224,200,.85)';
  ctx.beginPath();
  for (let b = Math.floor((yd - span) / 5) * 5; b <= Math.ceil((yd + span) / 5) * 5; b += 5) {
    const th = (b - yd) * DEG; if (Math.abs(th) >= Math.PI / 2) continue;
    const x = W / 2 + f * Math.tan(th); if (x < 10 || x > W - 10) continue;
    const bear = ((b % 360) + 360) % 360, major = bear % 15 === 0;
    ctx.moveTo(x, base); ctx.lineTo(x, base - (major ? fs * 0.7 : fs * 0.35));
    if (major) { const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[bear]; ctx.fillText(card || String(bear).padStart(3, '0'), x, base - fs * 0.9); }
  }
  ctx.stroke();
  ctx.fillStyle = '#e5632f'; ctx.beginPath(); ctx.moveTo(W / 2, base + 1); ctx.lineTo(W / 2 - 4, base + 7); ctx.lineTo(W / 2 + 4, base + 7); ctx.fill();
}
function drawScope() {
  const R = Math.min(W, H) * 0.46, cx = W / 2, cy = H / 2;
  ctx.fillStyle = 'rgba(0,0,0,.94)'; ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(cx, cy, R, 0, 6.2832, true); ctx.fill('evenodd');
  ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx - 6, cy); ctx.moveTo(cx + 6, cy); ctx.lineTo(cx + R, cy);
  ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy - 6); ctx.moveTo(cx, cy + 6); ctx.lineTo(cx, cy + R); ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,.85)';
  for (let i = 1; i <= 5; i++) for (const d of [-1, 1]) { const o = i * R * 0.13 * d; ctx.beginPath(); ctx.arc(cx + o, cy, 1.8, 0, 6.2832); ctx.arc(cx, cy + o, 1.8, 0, 6.2832); ctx.fill(); }
}
function drawXH(x, y) {
  const s = cfg.xhs, gap = Math.max(2, s * 0.28);
  const pass = (col, extra) => {
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2 + extra;
    if (cfg.xh === 'cross' || cfg.xh === 'crossdot') {
      ctx.beginPath();
      ctx.moveTo(x - gap - s, y); ctx.lineTo(x - gap, y); ctx.moveTo(x + gap, y); ctx.lineTo(x + gap + s, y);
      ctx.moveTo(x, y - gap - s); ctx.lineTo(x, y - gap); ctx.moveTo(x, y + gap); ctx.lineTo(x, y + gap + s); ctx.stroke();
    }
    if (cfg.xh === 'crossdot') { ctx.beginPath(); ctx.arc(x, y, 1.3 + extra / 2, 0, 6.2832); ctx.fill(); }
    if (cfg.xh === 'dot') { ctx.beginPath(); ctx.arc(x, y, Math.max(2, s * 0.16) + extra / 2, 0, 6.2832); ctx.fill(); }
    if (cfg.xh === 'circle') { ctx.beginPath(); ctx.arc(x, y, s * 0.7, 0, 6.2832); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, 1.5 + extra / 2, 0, 6.2832); ctx.fill(); }
  };
  pass('rgba(0,0,0,.7)', 2); pass(cfg.xhc, 0);
  if (hitFlash > 0) {
    const a = Math.min(1, hitFlash / 0.16), r1 = s * 0.9, r2 = s * 1.4;
    ctx.strokeStyle = hitHead ? 'rgba(255,90,60,' + a + ')' : 'rgba(255,255,255,' + a + ')'; ctx.lineWidth = 2; ctx.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { ctx.moveTo(x + sx * r1 * 0.7, y + sy * r1 * 0.7); ctx.lineTo(x + sx * r2 * 0.7, y + sy * r2 * 0.7); }
    ctx.stroke();
  }
}
function drawHud() {
  const fs = Math.max(11, Math.min(16, W / 56)), bh = fs * 2.3;
  ctx.fillStyle = 'rgba(8,11,6,.6)'; ctx.fillRect(0, H - bh, W, bh);
  ctx.font = '500 ' + fs + 'px "IBM Plex Mono", monospace'; ctx.fillStyle = '#e4e0cf'; ctx.textBaseline = 'middle';
  const ty = H - bh / 2, pad = Math.max(10, W / 60);
  ctx.textAlign = 'left'; ctx.fillText('SCORE ' + Math.round(stats.score), pad, ty);
  const left = Math.max(0, Math.ceil(tLeft)); ctx.textAlign = 'center'; ctx.fillText(Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'), W / 2, ty);
  ctx.textAlign = 'right';
  if (modeKey === 'track') ctx.fillText('ON TARGET ' + Math.round(100 * stats.onTime / Math.max(0.1, stats.elapsed)) + '%', W - pad, ty);
  else ctx.fillText('ACC ' + (stats.shots ? Math.round(100 * stats.hits / stats.shots) : 0) + '%', W - pad, ty);
  ctx.textBaseline = 'alphabetic';
}
function draw() {
  const f = focal(); ctx.clearRect(0, 0, W, H);
  drawWorld(f);
  const list = [];
  for (const t of targets) { const p = proj(t); if (p) list.push([t, p]); }
  list.sort((a, b) => b[1].depth - a[1].depth);
  for (const [t, p] of list) drawTarget(t, p);
  ctx.textAlign = 'center';
  for (const fxx of fx) {
    const a = 1 - fxx.age / 0.7; ctx.globalAlpha = a; ctx.fillStyle = fxx.head ? '#ffd08a' : '#e4e0cf';
    ctx.font = '700 ' + Math.max(13, Math.min(20, W / 48)) + 'px "Barlow Condensed", sans-serif';
    ctx.fillText(fxx.txt, fxx.x, fxx.y - fxx.age * 40); ctx.globalAlpha = 1;
  }
  if (scoped) drawScope(); else if (state === 'running' || state === 'ready') { const [ax, ay] = aimPoint(); drawXH(ax, ay); }
  if (!scoped) drawCompass(f);
  if (state !== 'idle' && state !== 'done' && stats) drawHud();
  if (state === 'ready') {
    ctx.fillStyle = 'rgba(228,224,207,.92)'; ctx.textAlign = 'center';
    ctx.font = '700 ' + Math.max(28, W / 16) + 'px "Barlow Condensed", sans-serif'; ctx.fillText('GET READY', W / 2, H * 0.36);
  }
  canvas.style.cursor = (state === 'running' || state === 'ready') ? 'none' : 'default';
}
let last = performance.now();
function frame(ts) { const dt = Math.min(0.05, (ts - last) / 1000); last = ts; update(dt); draw(); requestAnimationFrame(frame); }
requestAnimationFrame(frame);
})();
