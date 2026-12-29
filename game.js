(() => {
'use strict';

const T = 40, COLS = 24, ROWS = 16, W = COLS * T, H = ROWS * T;
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const dk = document.createElement('canvas');
dk.width = W; dk.height = H;
const dctx = dk.getContext('2d');
const SAVE_KEY = 'shadowEscape.save';
const SET_KEY = 'shadowEscape.settings';
const $ = id => document.getElementById(id);

// Legend: # wall, . floor, p player start, D red-key door, S safe, G generator,
// X exit, F furniture, k red key, b battery, n torn note
const LEVEL1 = [
  '########################',
  '#p....#...........#..k.#',
  '#.....#...........#....#',
  '#..F..#...........#....#',
  '#......................#',
  '#.....#...........#....#',
  '#.....#.....n.....#....#',
  '#.b...#...........#....#',
  '########D###############',
  '#......................#',
  '#S.....................#',
  '#......................#',
  '#...b...G..............#',
  '#......................#',
  '#..........X...........#',
  '########################'
];
const LEVEL2 = [
  '########################',
  '#p....#...........#..c.#',
  '#.....#...........#....#',
  '#..F..#...........#....#',
  '#......................#',
  '#.....#...........#....#',
  '#.....#...........#....#',
  '#.b...#...........#....#',
  '################E#######',
  '#......................#',
  '#......................#',
  '#......................#',
  '#...b..................#',
  '#......................#',
  '#..........U...........#',
  '########################'
];
const LEVELS = [
  { n: 1, name: 'Abandoned Mansion', map: LEVEL1, wp: [[2, 2], [15, 2], [15, 6], [7, 6], [11, 4]], mon: [14.5, 2.5], speed: 1, detect: 1 },
  { n: 2, name: 'Dark Basement', map: LEVEL2, wp: [[12, 2], [15, 6], [7, 6], [11, 4], [20, 4], [12, 6]], mon: [12.5, 5.5], speed: 1.2, detect: 1.3 }
];
let nextLvl = 1, curLvl = 1;
const NOTE_TEXT = 'Torn note: "The safe code is 4271. Don\'t let it hear you."';
const MSG = { key: 'You found a red key.', battery: 'You found a battery.', note: NOTE_TEXT, bkey: 'You found a blue key.' };
const NAMES = { key: 'Red key', battery: 'Battery', note: NOTE_TEXT, bkey: 'Blue key' };

let settings = JSON.parse(localStorage.getItem(SET_KEY) || '{"sound":true,"volume":0.5}');
let S = null, keys = {}, running = false, paused = false, last = 0, audio = null;
let settingsReturn = 'menu';

// ---------- Setup / save ----------
function build(save, lvl = 1) {
  const lv = LEVELS[((save && save.level) || lvl) - 1] || LEVELS[0];
  const map = [], items = save ? save.items.slice() : [];
  let spawn = { x: 1.5 * T, y: 1.5 * T };
  for (let r = 0; r < ROWS; r++) {
    const src = save ? save.map[r] : (lv.map[r] || '');
    const row = src.padEnd(COLS, '#').slice(0, COLS).split('');
    for (let c = 0; c < COLS; c++) {
      const ch = row[c];
      if (!save) {
        if (ch === 'p') { spawn = { x: (c + 0.5) * T, y: (r + 0.5) * T }; row[c] = '.'; }
        else if ('kbnc'.includes(ch)) {
          items.push({ x: c, y: r, type: { k: 'key', b: 'battery', n: 'note', c: 'bkey' }[ch] });
          row[c] = '.';
        }
      }
    }
    map.push(row);
  }
  return {
    map, items,
    player: save ? save.player : { x: spawn.x, y: spawn.y, face: { x: 0, y: 1 }, step: 0 },
    inv: save ? save.inv : [],
    battery: save ? save.battery : 100,
    flash: save ? save.flash : true,
    health: save ? save.health : 100,
    power: save ? save.power : false,
    safeOpen: save ? save.safeOpen : false,
    mon: save ? { ...save.mon, lost: 0 } : { x: lv.mon[0] * T, y: lv.mon[1] * T, state: 'patrol', idx: 0, lost: 0 },
    cd: 0, shake: 0, msgT: 0, time: 0, over: false, level: lv.n, lv: lv
  };
}

function saveGame() {
  if (!S) return;
  const data = {
    level: S.level, map: S.map.map(r => r.join('')), items: S.items,
    player: { x: S.player.x, y: S.player.y, face: S.player.face, step: 0 },
    inv: S.inv, battery: S.battery, flash: S.flash, health: S.health,
    power: S.power, safeOpen: S.safeOpen,
    mon: { x: S.mon.x, y: S.mon.y, state: 'patrol', idx: S.mon.idx }
  };
  localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  return true;
}

function loadSave() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { return null; }
}

// ---------- Helpers ----------
function solidChar(c) { return '#DSGXFEU'.includes(c); }
function tileAt(px, py) {
  const tx = Math.floor(px / T), ty = Math.floor(py / T);
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return '#';
  return S.map[ty][tx];
}
function blocked(x, y, h) {
  return [[x - h, y - h], [x + h, y - h], [x - h, y + h], [x + h, y + h]].some(([a, b]) => solidChar(tileAt(a, b)));
}
function moveEnt(e, dx, dy, h) {
  let moved = false;
  if (dx && !blocked(e.x + dx, e.y, h)) { e.x += dx; moved = true; }
  if (dy && !blocked(e.x, e.y + dy, h)) { e.y += dy; moved = true; }
  return moved;
}
function say(text) { $('msg').textContent = text; S.msgT = 3; }

// ---------- Audio (procedural, no external files) ----------
function initAudio() {
  if (audio) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  const ac = new AC();
  const master = ac.createGain();
  master.connect(ac.destination);
  const drone = ac.createOscillator();
  drone.type = 'sawtooth'; drone.frequency.value = 48;
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 160;
  const g = ac.createGain(); g.gain.value = 0.12;
  const lfo = ac.createOscillator(); lfo.frequency.value = 0.15;
  const lfoGain = ac.createGain(); lfoGain.gain.value = 40;
  lfo.connect(lfoGain); lfoGain.connect(lp.frequency);
  drone.connect(lp); lp.connect(g); g.connect(master);
  drone.start(); lfo.start();
  audio = { ac, master };
  applyVolume();
}
function applyVolume() {
  if (audio) audio.master.gain.value = settings.sound ? settings.volume : 0;
}
function sfx(type) {
  if (!audio || !settings.sound) return;
  const { ac, master } = audio, now = ac.currentTime;
  if (type === 'screech') {
    const buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800, now); bp.frequency.exponentialRampToValueAtTime(300, now + 1.2);
    const g = ac.createGain(); g.gain.setValueAtTime(0.5, now); g.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
    src.connect(bp); bp.connect(g); g.connect(master); src.start(now); src.stop(now + 1.2);
  } else if (type === 'blip') {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.setValueAtTime(660, now); o.frequency.exponentialRampToValueAtTime(1320, now + 0.15);
    g.gain.setValueAtTime(0.2, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    o.connect(g); g.connect(master); o.start(now); o.stop(now + 0.2);
  } else if (type === 'hit') {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.setValueAtTime(90, now); o.frequency.exponentialRampToValueAtTime(30, now + 0.4);
    g.gain.setValueAtTime(0.6, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    o.connect(g); g.connect(master); o.start(now); o.stop(now + 0.4);
  }
}

// ---------- Game logic ----------
function updMon(dt) {
  const m = S.mon, p = S.player;
  const dx = p.x - m.x, dy = p.y - m.y, d = Math.hypot(dx, dy);
  const range = (S.flash ? 6 * T : 3.5 * T) * S.lv.detect;
  if (m.state === 'patrol' && d < range) {
    m.state = 'chase'; m.lost = 0; sfx('screech'); say('Something is watching you...');
  }
  let tx, ty, spd;
  if (m.state === 'chase') {
    if (d > 10 * T) { m.lost += dt; if (m.lost > 4) m.state = 'patrol'; }
    else m.lost = 0;
    tx = p.x; ty = p.y; spd = 82 * S.lv.speed;
  } else {
    const wp = S.lv.wp[m.idx];
    tx = wp[0] * T + T / 2; ty = wp[1] * T + T / 2; spd = 40 * S.lv.speed;
    if (Math.hypot(tx - m.x, ty - m.y) < 6) m.idx = (m.idx + 1) % S.lv.wp.length;
  }
  const ang = Math.atan2(ty - m.y, tx - m.x), step = spd * dt;
  let moved = moveEnt(m, Math.cos(ang) * step, Math.sin(ang) * step, 13);
  if (!moved) {
    if (m.state === 'patrol') m.idx = (m.idx + 1) % S.lv.wp.length;
    else moveEnt(m, -Math.sin(ang) * step, Math.cos(ang) * step, 13);
  }
}

function pickup() {
  const p = S.player;
  const tx = Math.floor(p.x / T), ty = Math.floor(p.y / T);
  const i = S.items.findIndex(it => it.x === tx && it.y === ty);
  if (i < 0) return;
  const it = S.items[i];
  S.items.splice(i, 1);
  S.inv.push(it.type);
  sfx('blip');
  say(MSG[it.type]);
}

function count(type) { return S.inv.filter(t => t === type).length; }
function removeOne(type) { const i = S.inv.indexOf(type); if (i >= 0) S.inv.splice(i, 1); }

function interact() {
  if (!running || paused || S.over) return;
  const p = S.player;
  const cx = Math.floor(p.x / T), cy = Math.floor(p.y / T);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const x = cx + dx, y = cy + dy;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
    const c = S.map[y][x];
    if ('DSGXEU'.includes(c)) return useTile(x, y, c);
  }
  say('Nothing to interact with here.');
}

function useTile(x, y, c) {
  if (c === 'D') {
    if (count('key') > 0) {
      removeOne('key'); S.map[y][x] = '.'; sfx('blip');
      say('The red door unlocks with a heavy click.');
    } else say('Locked. You need a red key.');
  } else if (c === 'S') {
    if (S.safeOpen) return say('The safe is empty now.');
    S.codeOpen = true;
    $('codeBox').classList.remove('hidden');
    $('codeIn').value = ''; $('codeIn').focus();
  } else if (c === 'G') {
    if (S.power) return say('The generator hums steadily.');
    if (count('battery') >= 2) {
      removeOne('battery'); removeOne('battery'); S.power = true; sfx('blip');
      say('The generator roars. Lights flicker on across the mansion.');
    } else say('The generator is dead. It needs two batteries.');
  } else if (c === 'E') {
    if (count('bkey') > 0) {
      removeOne('bkey'); S.map[y][x] = '.'; sfx('blip');
      say('The blue door groans open.');
    } else say('Sealed. You need a blue key.');
  } else if (c === 'U') {
    win();
  } else if (c === 'X') {
    if (!S.power) say('The exit panel is dead. Restore power first.');
    else win();
  }
}

function updHUD() {
  $('hpFill').style.width = S.health + '%';
  $('batFill').style.width = S.battery + '%';
  $('flashState').textContent = S.flash ? 'ON' : 'OFF';
  $('msg').style.opacity = S.msgT > 0 ? 1 : 0;
  if (!$('inv').classList.contains('hidden')) {
    const counts = {};
    S.inv.forEach(t => counts[t] = (counts[t] || 0) + 1);
    $('invList').innerHTML = Object.keys(counts).map(t =>
      `<li>${NAMES[t]}${counts[t] > 1 ? ' x' + counts[t] : ''}</li>`).join('') || '<li>Empty</li>';
  }
}

function update(dt) {
  const p = S.player;
  S.time += dt;
  let dx = 0, dy = 0;
  if (keys.KeyA || keys.ArrowLeft) dx--;
  if (keys.KeyD || keys.ArrowRight) dx++;
  if (keys.KeyW || keys.ArrowUp) dy--;
  if (keys.KeyS || keys.ArrowDown) dy++;
  if (dx || dy) {
    const n = Math.hypot(dx, dy); dx /= n; dy /= n;
    p.face = { x: dx, y: dy };
  }
  const moved = moveEnt(p, dx * 120 * dt, dy * 120 * dt, 10);
  if (moved) p.step += dt * 9;
  if (S.flash) {
    S.battery = Math.max(0, S.battery - 2.5 * dt);
    if (S.battery === 0) { S.flash = false; say('Your flashlight dies. Find a battery.'); }
  }
  pickup();
  updMon(dt);
  if (S.cd > 0) S.cd -= dt;
  if (S.shake > 0) S.shake -= dt;
  if (Math.hypot(p.x - S.mon.x, p.y - S.mon.y) < 22 && S.cd <= 0) {
    S.health -= 34; S.cd = 0.9; S.shake = 0.3; sfx('hit');
    say('It touches you!');
    if (S.health <= 0) return die();
  }
  if (S.msgT > 0) S.msgT -= dt;
  updHUD();
}

function die() {
  S.over = true; running = false;
  $('hud').classList.add('hidden');
  showOnly('gameover');
}

function win() {
  S.over = true; running = false;
  localStorage.removeItem(SAVE_KEY);
  $('hud').classList.add('hidden');
  if (S.level < LEVELS.length) {
    nextLvl = S.level + 1;
    $('victoryTitle').textContent = 'LEVEL ' + S.level + ' COMPLETE';
    $('victoryText').textContent = 'Something stirs in the dark below...';
    $('btnAgain').textContent = 'Descend to Level ' + nextLvl;
  } else {
    nextLvl = 1;
    $('victoryTitle').textContent = 'YOU ESCAPED';
    $('victoryText').textContent = 'The shadow lets go... for now. More levels are coming.';
    $('btnAgain').textContent = 'Play Again';
  }
  showOnly('victory');
}

// ---------- Rendering ----------
function px(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); }

function drawMap() {
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x = c * T, y = r * T, ch = S.map[r][c];
    const floorC = (c * 7 + r * 13) % 5 === 0 ? '#0c1628' : '#0a1222';
    if (ch === '#') {
      px(x, y, T, T, '#04060c');
      px(x, y + 2, T, 3, '#101a2e');
      px(x + ((r % 2) ? 10 : 20), y + 20, 2, 18, '#0b1222');
      px(x, y + 20, T, 2, '#0b1222');
      continue;
    }
    px(x, y, T, T, floorC);
    if ((c * 31 + r * 17) % 11 === 0) px(x + 8, y + 12, 2, 2, '#14213a');
    if (ch === 'D') {
      px(x + 4, y + 2, 32, 36, '#3b2414'); px(x + 8, y + 6, 24, 28, '#2a180c');
      px(x + 24, y + 20, 4, 4, '#a22');
    } else if (ch === 'F') {
      px(x + 6, y + 14, 28, 8, '#2b1d12'); px(x + 8, y + 22, 3, 12, '#1d140b'); px(x + 29, y + 22, 3, 12, '#1d140b');
    } else if (ch === 'S') {
      px(x + 6, y + 6, 28, 28, '#2c3442'); px(x + 10, y + 10, 20, 20, '#1b2230');
      ctx.fillStyle = '#8a96a8'; ctx.beginPath(); ctx.arc(x + 20, y + 20, 5, 0, Math.PI * 2); ctx.fill();
    } else if (ch === 'G') {
      px(x + 4, y + 6, 32, 28, '#1d2a3f'); px(x + 8, y + 10, 24, 12, '#0b1322');
      px(x + 10, y + 26, 6, 4, S.power ? '#3c8' : '#833'); px(x + 24, y + 26, 6, 4, S.power ? '#3c8' : '#833');
    } else if (ch === 'X') {
      px(x + 6, y + 2, 28, 36, S.power ? '#0e3a26' : '#0c1a14');
      px(x + 10, y + 6, 20, 30, S.power ? '#1f6b47' : '#10261c');
      px(x + 14, y + 16, 12, 4, S.power ? '#9fffc8' : '#2a4a3a');
    } else if (ch === 'E') {
      px(x + 4, y + 2, 32, 36, '#1a3560'); px(x + 8, y + 6, 24, 28, '#0f2140'); px(x + 24, y + 20, 4, 4, '#3af');
    } else if (ch === 'U') {
      px(x + 4, y + 4, 32, 32, '#1a1a22');
      for (let i = 0; i < 4; i++) px(x + 8 + i * 6, y + 8 + i * 6, 24 - i * 12, 4, '#333a48');
      px(x + 14, y + 26, 12, 6, '#0a0a10');
    }
  }
}

function drawItems() {
  const bob = Math.sin(S.time * 3) * 2;
  for (const it of S.items) {
    const x = it.x * T, y = it.y * T + bob;
    if (it.type === 'key') {
      px(x + 8, y + 18, 8, 8, '#b22'); px(x + 16, y + 20, 14, 4, '#a33'); px(x + 26, y + 24, 3, 4, '#a33');
    } else if (it.type === 'battery') {
      px(x + 12, y + 14, 16, 12, '#2c4'); px(x + 16, y + 11, 8, 3, '#8fa');
    } else if (it.type === 'bkey') {
      px(x + 8, y + 18, 8, 8, '#2a6cd6'); px(x + 16, y + 20, 14, 4, '#3a8cf6'); px(x + 26, y + 24, 3, 4, '#3a8cf6');
    } else if (it.type === 'note') {
      px(x + 11, y + 10, 18, 22, '#cfc7a8'); px(x + 14, y + 16, 12, 2, '#6a6250'); px(x + 14, y + 22, 10, 2, '#6a6250');
    }
  }
}

function drawPlayer() {
  const p = S.player, u = 3;
  const bx = Math.round(p.x) - 12, by = Math.round(p.y) - 18;
  const f = Math.floor(p.step) % 2;
  px(bx + 2 * u, by, 4 * u, u, '#151a22');
  px(bx + 2 * u, by + u, 4 * u, 3 * u, '#d8c9b0');
  px(bx + u, by + 4 * u, 6 * u, 5 * u, '#1b2c4a');
  px(bx, by + 4 * u, u, 4 * u, '#14223a');
  px(bx + 7 * u, by + 4 * u, u, 4 * u, '#14223a');
  px(bx + u + (f ? 0 : u), by + 9 * u, 2 * u, 3 * u, '#0d0f14');
  px(bx + 4 * u - (f ? 0 : u), by + 9 * u, 2 * u, 3 * u, '#0d0f14');
  px(bx + 3 * u, by + 2 * u, u, u, '#000');
  px(bx + 5 * u, by + 2 * u, u, u, '#000');
}

function drawMonster() {
  const m = S.mon, t = S.time;
  const wob = Math.sin(t * 6) * 2;
  ctx.save();
  ctx.translate(m.x, m.y + wob);
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 24);
  g.addColorStop(0, '#000'); g.addColorStop(0.7, '#0a0218'); g.addColorStop(1, 'rgba(20,4,40,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(0, 0, 20, 26, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#0a0214'; ctx.lineWidth = 3;
  for (let i = 0; i < 5; i++) {
    ctx.beginPath(); ctx.moveTo(-14 + i * 7, 18);
    ctx.quadraticCurveTo(-18 + i * 7 + Math.sin(t * 4 + i) * 5, 34, -12 + i * 7, 40 + Math.sin(t * 3 + i) * 3);
    ctx.stroke();
  }
  const glow = m.state === 'chase' ? 1 : 0.5 + Math.sin(t * 5) * 0.2;
  ctx.shadowColor = '#f00'; ctx.shadowBlur = 10 * glow;
  ctx.fillStyle = `rgba(255,40,40,${glow})`;
  ctx.fillRect(-9, -8, 5, 4); ctx.fillRect(4, -8, 5, 4);
  ctx.restore();
}

function drawDark() {
  const p = S.player;
  dctx.globalCompositeOperation = 'source-over';
  dctx.clearRect(0, 0, W, H);
  dctx.fillStyle = 'rgba(0, 2, 10, 0.97)';
  dctx.fillRect(0, 0, W, H);
  dctx.globalCompositeOperation = 'destination-out';
  let r = S.flash ? 230 : 70;
  if (S.flash && S.battery < 15) r *= 0.8 + Math.random() * 0.2;
  const g = dctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, r);
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.65, 'rgba(0,0,0,0.85)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  dctx.fillStyle = g;
  dctx.fillRect(0, 0, W, H);
  dctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(dk, 0, 0);
  if (S.flash) {
    const warm = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    warm.addColorStop(0, 'rgba(150,170,220,0.10)'); warm.addColorStop(1, 'rgba(150,170,220,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = warm; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  }
  // Monster eyes glimpsed in the dark when very close
  const m = S.mon, d = Math.hypot(p.x - m.x, p.y - m.y);
  if (d < 2.5 * T && d > 40) {
    ctx.fillStyle = 'rgba(255,30,30,0.35)';
    ctx.fillRect(m.x - 9, m.y - 8 + Math.sin(S.time * 6) * 2, 5, 4);
    ctx.fillRect(m.x + 4, m.y - 8 + Math.sin(S.time * 6) * 2, 5, 4);
  }
}

function render() {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (!S) return;
  ctx.save();
  if (S.shake > 0) ctx.translate((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
  drawMap();
  drawItems();
  drawMonster();
  drawPlayer();
  drawDark();
  ctx.restore();
}

// ---------- Screens & loop ----------
function showOnly(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  if (id) $(id).classList.remove('hidden');
}

function startGame(state) {
  S = state; curLvl = state.level;
  running = true; paused = false;
  showOnly(null);
  $('hud').classList.remove('hidden');
  $('inv').classList.add('hidden');
  $('msg').textContent = '';
}

function togglePause() {
  if (!running || S.over) return;
  paused = !paused;
  if (paused) showOnly('pause'); else { showOnly(null); }
}

function frame(t) {
  const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
  last = t;
  if (running && !paused && S && !S.over && !S.codeOpen) update(dt);
  render();
  requestAnimationFrame(frame);
}

// ---------- Input ----------
addEventListener('keydown', e => {
  if (S && S.codeOpen) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys[e.code] = true;
  if (e.repeat) return;
  if (e.code === 'Escape' || e.code === 'KeyP') return togglePause();
  if (!running || paused || !S || S.over) return;
  if (e.code === 'KeyE') interact();
  else if (e.code === 'KeyF') {
    if (S.flash) { S.flash = false; say('Flashlight off.'); }
    else if (S.battery > 0) { S.flash = true; say('Flashlight on.'); }
    else say('The flashlight is dead. Find a battery.');
  } else if (e.code === 'KeyR') {
    if (count('battery') > 0) {
      removeOne('battery'); S.battery = Math.min(100, S.battery + 60); S.flash = true;
      say('You swap in a fresh battery.');
    } else say('You have no batteries.');
  } else if (e.code === 'KeyI') {
    $('inv').classList.toggle('hidden');
  }
});
addEventListener('keyup', e => { keys[e.code] = false; });
function submitCode() {
  const ok = $('codeIn').value.trim() === '4271';
  $('codeBox').classList.add('hidden'); S.codeOpen = false; keys = {};
  if (ok) { S.safeOpen = true; S.inv.push('battery'); sfx('blip'); say('The safe opens. There is a battery inside.'); }
  else say('Wrong code. The dial clicks back.');
}
$('codeOk').onclick = submitCode;
$('codeIn').addEventListener('keydown', e => { if (e.key === 'Enter') submitCode(); if (e.key === 'Escape') { S.codeOpen = false; $('codeBox').classList.add('hidden'); } e.stopPropagation(); });

// ---------- Buttons ----------
function refreshMenu() { $('btnContinue').disabled = !localStorage.getItem(SAVE_KEY); }

$('btnStart').onclick = () => { initAudio(); startGame(build(null)); };
$('btnContinue').onclick = () => {
  const data = loadSave();
  if (!data) return refreshMenu();
  initAudio(); startGame(build(data));
};
$('btnSettings').onclick = () => { settingsReturn = 'menu'; showOnly('settings'); };
$('btnPauseSettings').onclick = () => { settingsReturn = 'pause'; showOnly('settings'); };
$('btnSetBack').onclick = () => { showOnly(settingsReturn); };
$('setSound').onchange = e => {
  settings.sound = e.target.checked;
  applyVolume(); localStorage.setItem(SET_KEY, JSON.stringify(settings));
};
$('setVol').oninput = e => {
  settings.volume = parseFloat(e.target.value);
  applyVolume(); localStorage.setItem(SET_KEY, JSON.stringify(settings));
};
$('btnResume').onclick = () => togglePause();
$('btnSave').onclick = () => { saveGame(); $('pauseMsg').textContent = 'Progress saved.'; };
$('btnQuit').onclick = () => {
  running = false; paused = false; S = null;
  $('hud').classList.add('hidden');
  refreshMenu(); showOnly('menu');
};
$('btnRetry').onclick = () => { initAudio(); startGame(build(null, curLvl)); };
$('btnGoMenu').onclick = () => { refreshMenu(); showOnly('menu'); };
$('btnAgain').onclick = () => { initAudio(); startGame(build(null, nextLvl)); };
$('btnVictoryMenu').onclick = () => { refreshMenu(); showOnly('menu'); };

// Apply saved settings to UI
$('setSound').checked = settings.sound;
$('setVol').value = settings.volume;
refreshMenu();
requestAnimationFrame(frame);
})();


// ---- Touch controls: translate taps and joystick drags into the same key events ----
(function () {
  if (!('ontouchstart' in window) && !(navigator.maxTouchPoints > 0)) return;
  document.body.classList.add('touch');
  const fire = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code: code, bubbles: true }));

  document.querySelectorAll('#acts .tb').forEach(b => {
    const code = b.dataset.k;
    b.addEventListener('pointerdown', e => { e.preventDefault(); fire('keydown', code); });
    const up = e => { e.preventDefault(); fire('keyup', code); };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('pointerleave', up);
  });

  const stick = document.getElementById('stick'), knob = document.getElementById('knob');
  const dirs = { KeyW: false, KeyA: false, KeyS: false, KeyD: false };
  let active = null, cx = 0, cy = 0, R = 60;

  function setDir(code, on) {
    if (dirs[code] === on) return;
    dirs[code] = on; fire(on ? 'keydown' : 'keyup', code);
  }
  function release() {
    Object.keys(dirs).forEach(c => setDir(c, false));
    knob.style.transform = '';
    active = null;
  }
  stick.addEventListener('pointerdown', e => {
    e.preventDefault();
    active = e.pointerId; stick.setPointerCapture(e.pointerId);
    const r = stick.getBoundingClientRect();
    cx = r.left + r.width / 2; cy = r.top + r.height / 2; R = r.width / 2;
    move(e);
  });
  function move(e) {
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const d = Math.hypot(dx, dy), max = R * 0.6;
    if (d > max) { dx = dx / d * max; dy = dy / d * max; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const t = 0.3 * max;
    setDir('KeyA', dx < -t); setDir('KeyD', dx > t);
    setDir('KeyW', dy < -t); setDir('KeyS', dy > t);
  }
  stick.addEventListener('pointermove', e => { if (e.pointerId === active) { e.preventDefault(); move(e); } });
  stick.addEventListener('pointerup', release);
  stick.addEventListener('pointercancel', release);
})();
