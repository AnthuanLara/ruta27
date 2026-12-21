/* Ruta 27 — tu sistema para cumplir los objetivos del 2027.
   Todo se guarda en tu dispositivo (localStorage + IndexedDB para fotos). */
(() => {
'use strict';

/* ───────────── Utilidades ───────────── */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => new Date(s + 'T12:00:00');
const today = () => fmt(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return fmt(d); };
const diffDays = (a, b) => Math.round((parse(a) - parse(b)) / 864e5);
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; };
const nf = n => Math.round(n).toLocaleString('es-EC');
const uid = () => Math.random().toString(36).slice(2, 9);
const clamp01 = n => Math.max(0, Math.min(1, n));
const DOW = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const DOWL = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
const longDate = s => parse(s).toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = s => parse(s).toLocaleDateString('es-EC', { day: 'numeric', month: 'short' });
const liters = ml => String(+(ml / 1000).toFixed(2));
const VERSION = '2.4';
const GRACE = 2;            // días de gracia por semana
const COUNT_AT = 70;        // % mínimo para que un día cuente en la racha

/* ───────────── Estado ───────────── */
const KEY = 'ruta27.v1';
const DEFAULTS = () => ({
  v: 1, setup: false,
  profile: { name: '', height: 170, startWeight: 100, goalWeight: 75, startDate: '2027-01-04' },
  goals: { kcal: 2400, protein: 150, water: 3000, steps: 10000, sleepH: 7.5, readMin: 20, trainDays: [1, 2, 3, 4, 5], bed: '22:30', wake: '06:00' },
  days: {}, measures: [], templates: [],
  habits: [],
  rewards: [], claimed: {}, ui: { tab: 'today' }
});
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const o = JSON.parse(raw), D = DEFAULTS();
      return { ...D, ...o, profile: { ...D.profile, ...o.profile }, goals: { ...D.goals, ...o.goals }, ui: { ...D.ui, ...o.ui } };
    }
  } catch (e) { /* datos dañados: empezamos limpio */ }
  return DEFAULTS();
}
let S = load();
let saveT;
function flush() { clearTimeout(saveT); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('No pude guardar. ¿Poco espacio?', true); } }
function save() { clearTimeout(saveT); saveT = setTimeout(flush, 60); }
window.addEventListener('pagehide', flush);

const EMPTY = () => ({ water: 0, steps: 0, sleepH: null, bed: null, wake: null, read: 0, meals: [], habits: {}, workouts: [], pain: 0, weight: null, note: '' });
const rd = d => Object.assign(EMPTY(), S.days[d] || {});
const wr = d => (S.days[d] = Object.assign(EMPTY(), S.days[d] || {}));

let cur = today();
let lastToday = today();

/* ───────────── Puntaje, racha, nivel ───────────── */
function dayParts(d) {
  const x = rd(d), g = S.goals, dow = parse(d).getDay();
  const kcal = x.meals.reduce((a, m) => a + num(m.kcal), 0);
  const prot = x.meals.reduce((a, m) => a + num(m.p), 0);
  let food = 0;
  if (x.meals.length) {
    const lo = g.kcal * 0.7, hi = g.kcal * 1.1;
    const calF = kcal >= lo && kcal <= hi ? 1 : kcal < lo ? kcal / lo : Math.max(0, 1 - (kcal - hi) / (g.kcal * 0.4));
    food = 0.6 * clamp01(prot / g.protein) + 0.4 * calF;
  }
  const hs = S.habits;
  const parts = [
    { k: 'water', w: 15, p: clamp01(x.water / g.water) },
    { k: 'steps', w: 15, p: clamp01(x.steps / g.steps) },
    { k: 'food', w: 20, p: food },
    { k: 'sleep', w: 10, p: x.sleepH ? clamp01(x.sleepH / g.sleepH) : 0 },
    { k: 'read', w: 10, p: clamp01(x.read / g.readMin) }
  ];
  if (hs.length) parts.push({ k: 'habits', w: 10, p: hs.filter(h => x.habits[h.id]).length / hs.length });
  if (g.trainDays.includes(dow) || x.workouts.length) parts.push({ k: 'train', w: 20, p: x.workouts.length ? 1 : 0 });
  return { parts, kcal, prot };
}
function score(d) {
  if (!S.days[d]) return 0;
  const { parts } = dayParts(d);
  const tw = parts.reduce((a, p) => a + p.w, 0);
  return Math.round(parts.reduce((a, p) => a + p.w * p.p, 0) / tw * 100);
}
const weekStart = d => { const dw = (parse(d).getDay() + 6) % 7; return addDays(d, -dw); };

function streak() {
  const keys = Object.keys(S.days).filter(k => score(k) > 0).sort();
  const t = today();
  if (!keys.length) return { cur: 0, best: 0, graceLeft: GRACE, bridged: false };
  const used = {};
  let c = 0, best = 0;
  for (let d = keys[0]; d <= t; d = addDays(d, 1)) {
    if (score(d) >= COUNT_AT) { c++; best = Math.max(best, c); }
    else if (d === t) { /* hoy aún está en juego */ }
    else {
      const wk = weekStart(d);
      used[wk] = used[wk] || 0;
      if (used[wk] < GRACE) used[wk]++; else c = 0;
    }
  }
  return { cur: c, best, graceLeft: GRACE - (used[weekStart(t)] || 0) };
}
function totalXP() {
  return Object.keys(S.days).reduce((a, d) => { const s = score(d); return a + s + (s >= COUNT_AT ? 25 : 0); }, 0);
}
const TITLES = ['Novato', 'Constante', 'Disciplinado', 'Imparable', 'Élite', 'Leyenda'];
function levelInfo() {
  const xp = totalXP(), level = Math.floor(Math.sqrt(xp / 100)) + 1;
  const base = (level - 1) ** 2 * 100, next = level ** 2 * 100;
  return { xp, level, base, next, pct: (xp - base) / (next - base), title: TITLES[Math.min(5, Math.floor((level - 1) / 3))] };
}
function weekStats(endDay = today()) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(endDay, i - 6));
  const sc = days.map(score);
  return { days, sc, counted: sc.filter(s => s >= COUNT_AT).length, avg: Math.round(sc.reduce((a, b) => a + b, 0) / 7) };
}

/* ───────────── Peso ───────────── */
function weightSeries() {
  const arr = Object.keys(S.days).filter(d => S.days[d].weight).sort().map(d => ({ d, y: S.days[d].weight }));
  return arr;
}
function weightNow() { const s = weightSeries(); return s.length ? s[s.length - 1].y : S.profile.startWeight; }
function weightLost() { return Math.max(0, S.profile.startWeight - weightNow()); }

/* ───────────── Alimentos ───────────── */
// Valores aproximados por cada 100 g: [nombre, kcal, proteína g]
const FOODS = [
  ['Pechuga de pollo cocida', 165, 31], ['Muslo de pollo sin piel cocido', 179, 25], ['Lomo de cerdo cocido', 143, 26],
  ['Huevo entero (1 ≈ 50 g)', 143, 12.6], ['Claras de huevo', 52, 11], ['Arroz blanco cocido', 130, 2.7],
  ['Papa cocida', 87, 1.9], ['Yuca cocida', 160, 1.4], ['Plátano verde cocido', 122, 1.3], ['Plátano maduro', 89, 1.1],
  ['Avena cruda', 389, 17], ['Pan blanco', 265, 9], ['Fideo cocido', 158, 5.8], ['Lenteja cocida', 116, 9],
  ['Fréjol cocido', 127, 8.7], ['Queso fresco', 264, 17], ['Leche descremada', 34, 3.4], ['Yogur natural sin azúcar', 61, 3.5],
  ['Banano', 89, 1.1], ['Manzana', 52, 0.3], ['Aguacate', 160, 2], ['Aceite (1 cda ≈ 14 g)', 884, 0],
  ['Brócoli cocido', 35, 2.4], ['Zanahoria cocida', 35, 0.8]
];
const AVOID = ['hígado', 'higado', 'riñón', 'riñon', 'molleja', 'mondongo', 'guatita', 'camar', 'cangrejo', 'langosta', 'concha', 'mejill', 'sardina', 'anchoa', 'atún', 'atun', 'caballa', 'chorizo', 'salchicha', 'mortadela', 'jamón', 'jamon', 'tocino', 'salami', 'borrego', 'chivo', 'cerveza', 'gaseosa', 'coca-cola', 'coca cola', 'pepsi', 'sprite', 'fanta', 'jugo', 'vino', 'whisky', 'trago', 'alcohol', 'energizante', 'papas fritas', 'frito', 'apanado', 'hamburguesa', 'pizza', 'pastel', 'galleta', 'caramelo', 'helado', 'chatarra'];
const flagged = name => { const n = String(name).toLowerCase(); return AVOID.some(w => n.includes(w)); };
const SLOTS = ['Desayuno', 'Almuerzo', 'Cena', 'Snack'];
const slotNow = () => { const h = new Date().getHours(); return h < 11 ? 'Desayuno' : h < 16 ? 'Almuerzo' : h < 20 ? 'Snack' : 'Cena'; };

/* ───────────── Entrenos ───────────── */
const WTYPES = [['gym', 'Gym', '🏋️'], ['cali', 'Calistenia', '🤸'], ['cardio', 'Caminata / cardio', '🚶'], ['other', 'Otro', '⚡']];
const wt = k => WTYPES.find(t => t[0] === k) || WTYPES[3];
const EXLIB = ['Press banca', 'Press inclinado con mancuernas', 'Aperturas en polea', 'Press militar', 'Elevaciones laterales', 'Fondos en paralelas', 'Jalón al pecho', 'Remo con barra', 'Remo en polea', 'Dominadas', 'Curl de bíceps', 'Extensión de tríceps', 'Prensa de piernas', 'Peso muerto rumano', 'Hip thrust', 'Curl femoral', 'Elevación de talones', 'Plancha', 'Flexiones', 'Flexiones diamante', 'Remo invertido', 'Pike push-up', 'Zancadas', 'Sentadilla', 'Hollow hold', 'Elevación de piernas', 'Fondos en banco', 'Burpees'];
function allWorkouts() {
  const out = [];
  Object.keys(S.days).forEach(d => (S.days[d].workouts || []).forEach(w => out.push({ ...w, d })));
  return out.sort((a, b) => b.d.localeCompare(a.d));
}
function lastPerf(name) {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  for (const w of allWorkouts()) {
    const e = w.exercises.find(x => x.name.trim().toLowerCase() === n);
    if (e && e.sets.length) return e.sets;
  }
  return null;
}
const volume = w => w.exercises.reduce((a, e) => a + e.sets.reduce((b, s) => b + num(s.w) * num(s.r), 0), 0);

/* ───────────── Fotos (IndexedDB) ───────────── */
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open('ruta27', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function photoAll() {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction('photos').objectStore('photos').getAll();
    q.onsuccess = () => res(q.result.sort((a, b) => b.d.localeCompare(a.d) || b.id.localeCompare(a.id)));
    q.onerror = () => rej(q.error);
  });
}
async function photoPut(o) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('photos', 'readwrite'); t.objectStore('photos').put(o); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function photoDel(id) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('photos', 'readwrite'); t.objectStore('photos').delete(id); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
function resizeImage(file, max = 900) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', .82));
    };
    img.onerror = rej; img.src = url;
  });
}

/* ───────────── Componentes de UI ───────────── */
let toastT;
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastT); toastT = setTimeout(() => (t.className = 'toast'), 2200);
}
function ring(p, size = 120, sw = 12, color = 'var(--lime)', inner = '') {
  const r = (size - sw) / 2, c = 2 * Math.PI * r, off = c * (1 - clamp01(p)), m = size / 2;
  return `<div class="ring" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle cx="${m}" cy="${m}" r="${r}" fill="none" stroke="var(--line)" stroke-width="${sw}"/>
    <circle cx="${m}" cy="${m}" r="${r}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}" style="--c:${c}" transform="rotate(-90 ${m} ${m})"/>
    </svg><div class="ring-in">${inner}</div></div>`;
}
const bar = (p, color = 'var(--lime)') => `<div class="bar"><i style="width:${Math.round(clamp01(p) * 100)}%;background:${color}"></i></div>`;

function lineChart(pts, { goal = null, unit = '', color = 'var(--lime)' } = {}) {
  if (pts.length < 2) return `<div class="empty">Registra al menos 2 pesos para ver tu curva.</div>`;
  const W = 320, H = 150, L = 34, R = 10, T = 12, B = 22;
  const xs = pts.map(p => parse(p.d).getTime()), ys = pts.map(p => p.y).concat(goal != null ? [goal] : []);
  let mn = Math.min(...ys), mx = Math.max(...ys); const padY = Math.max(1, (mx - mn) * .12); mn -= padY; mx += padY;
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const X = t => L + (x1 === x0 ? .5 : (t - x0) / (x1 - x0)) * (W - L - R), Y = v => T + (1 - (v - mn) / (mx - mn)) * (H - T - B);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  const grid = [mn + padY, (mn + mx) / 2, mx - padY].map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 5}" y="${Y(v) + 3}" text-anchor="end">${v.toFixed(0)}</text>`).join('');
  const gl = goal != null ? `<line x1="${L}" x2="${W - R}" y1="${Y(goal)}" y2="${Y(goal)}" stroke="var(--orange)" stroke-dasharray="4 4" stroke-width="1.5"/><text x="${W - R}" y="${Y(goal) - 4}" text-anchor="end" style="fill:var(--orange)">meta ${goal}${unit}</text>` : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">${grid}${gl}<path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${X(xs[xs.length - 1])}" cy="${Y(last.y)}" r="4.5" fill="${color}"/>
    <text x="${L}" y="${H - 5}">${shortDate(pts[0].d)}</text><text x="${W - R}" y="${H - 5}" text-anchor="end">${shortDate(last.d)}</text></svg>`;
}
function barChart(items, { max, goal, color = 'var(--lime)', fmtV = v => v } = {}) {
  const W = 320, H = 120, B = 18, T = 8, n = items.length, bw = (W - 8) / n;
  const m = max || Math.max(1, ...items.map(i => i.v), goal || 0);
  const bars = items.map((it, i) => {
    const h = Math.max(it.v > 0 ? 3 : 0, (it.v / m) * (H - B - T)), x = 4 + i * bw;
    return `<rect x="${x + bw * .18}" y="${H - B - h}" width="${bw * .64}" height="${h}" rx="4" fill="${it.hit ? color : 'var(--line)'}" opacity="${it.v ? 1 : .4}"/>
      <text x="${x + bw / 2}" y="${H - 5}" text-anchor="middle">${it.label}</text>`;
  }).join('');
  const gl = goal ? `<line x1="0" x2="${W}" y1="${H - B - (goal / m) * (H - B - T)}" y2="${H - B - (goal / m) * (H - B - T)}" stroke="var(--orange)" stroke-dasharray="4 4" stroke-width="1"/>` : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">${gl}${bars}</svg>`;
}

/* ───────────── Sheets (ventanas inferiores) ───────────── */
function openSheet(title, html, lock = false) {
  closeSheet(true);
  const el = document.createElement('div'); el.className = 'sheet-wrap';
  el.innerHTML = `<div class="sheet" role="dialog" aria-label="${esc(title)}"><div class="sheet-h"><b>${esc(title)}</b>${lock ? '' : '<button class="x" data-a="close" aria-label="Cerrar">✕</button>'}</div><div class="sheet-b">${html}</div></div>`;
  if (!lock) el.addEventListener('click', e => { if (e.target === el) closeSheet(); });
  document.body.appendChild(el); document.body.classList.add('noscroll');
  return el;
}
function closeSheet(now) {
  const ws = $$('.sheet-wrap'); document.body.classList.remove('noscroll');
  if (now === true) { ws.forEach(e => e.remove()); return; }
  ws.forEach(e => { e.classList.add('out'); setTimeout(() => e.remove(), 230); });
}
function setSheetBody(html) { const b = $('.sheet-b'); if (!b) return; const st = b.scrollTop; b.innerHTML = html; b.scrollTop = st; }

/* ───────────── Vista: HOY ───────────── */
function greeting() { const h = new Date().getHours(); return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'; }
function coachLine(d, sc, st) {
  const t = today(), start = S.profile.startDate;
  if (t < start) { const n = diffDays(start, t); return `Faltan <b>${n} día${n === 1 ? '' : 's'}</b> para el ${shortDate(start)}. Úsalo para probar la app y que ese día arranques en piloto automático.`; }
  const y = addDays(t, -1);
  if (d === t) {
    if (sc >= COUNT_AT) return 'Día ganado. Cada día así te acerca al 2027 que quieres. No aflojes ahora.';
    if (S.days[y] && score(y) < COUNT_AT && sc < 20) return 'Ayer quedó atrás. Un mal día no arruina la semana: hoy suma, empezando por lo fácil.';
    if (sc >= 40) return 'Vas bien. Cierra lo que falta y el día es tuyo.';
    if (sc > 0) return 'Ya arrancaste, eso es lo difícil. Sigue sumando.';
    return 'Empieza por lo fácil: un vaso de agua. Ahora. Lo demás viene solo.';
  }
  return sc >= COUNT_AT ? 'Ese día lo ganaste.' : 'Puedes completar los datos de ese día si quieres.';
}

function viewToday() {
  const d = cur, x = rd(d), g = S.goals, sc = score(d), st = streak(), lv = levelInfo(), P = dayParts(d), isToday = d === today();
  const ws = weekStats();
  const dow = parse(d).getDay(), trainDay = g.trainDays.includes(dow);
  const habitStreak = id => { let n = 0, dd = today(); if (rd(dd).habits[id]) n++; dd = addDays(dd, -1); while (rd(dd).habits[id] && n < 900) { n++; dd = addDays(dd, -1); } return n; };
  const dn = d === today() ? 'Hoy' : d === addDays(today(), -1) ? 'Ayer' : shortDate(d);
  return `
  <div class="top">
    <div class="hello"><small>${esc(greeting())},</small><h1>${esc(S.profile.name)} <em>💪</em></h1></div>
    <div class="datenav"><button data-a="day" data-v="-1" aria-label="Día anterior">‹</button><span>${esc(dn)}</span><button data-a="day" data-v="1" aria-label="Día siguiente" ${d >= today() ? 'disabled style="opacity:.3"' : ''}>›</button></div>
  </div>

  <div class="card hero">
    <div class="row" style="gap:18px">
      ${ring(sc / 100, 124, 13, sc >= COUNT_AT ? 'var(--lime)' : 'var(--orange)', `<b data-count="${sc}">${sc}%</b><small class="mut">del día</small>`)}
      <div style="flex:1;min-width:0">
        <div class="stat"><b style="font-size:26px">🔥 ${st.cur} <span style="font-size:14px;font-weight:700" class="mut">${st.cur === 1 ? 'día' : 'días'}</span></b><small class="mut">racha · récord ${st.best}</small></div>
        <div class="row wrap mt2" style="gap:6px"><span class="pill ${st.graceLeft ? 'lime' : 'warn'}">🛡️ Gracia ${st.graceLeft}/${GRACE}</span><span class="pill">${ws.counted}/7 esta semana</span></div>
      </div>
    </div>
    <div class="row sp mt"><span style="font-size:13px;font-weight:700">Nivel ${lv.level} · ${lv.title}</span><small class="mut">${nf(lv.xp)} / ${nf(lv.next)} XP</small></div>
    ${bar(lv.pct)}
    <p class="coach">${coachLine(d, sc, st)}</p>
  </div>

  <div class="grid2">
    <div class="card">
      <h3><span class="l">💧 Agua</span></h3>
      <div class="big">${liters(x.water)}<small>/ ${liters(g.water)} L</small></div>
      ${bar(x.water / g.water, 'var(--blue)')}
      <div class="chips"><button class="chip" data-a="water" data-v="250">+250</button><button class="chip" data-a="water" data-v="500">+500</button><button class="chip" data-a="water" data-v="-250" aria-label="Quitar 250">−</button></div>
    </div>
    <div class="card">
      <h3><span class="l">👟 Pasos</span></h3>
      <div class="big">${nf(x.steps)}<small>/ ${nf(g.steps)}</small></div>
      ${bar(x.steps / g.steps, 'var(--orange)')}
      <div class="chips"><button class="chip" data-a="steps-edit">Editar</button><button class="chip" data-a="steps-paste">📋 Pegar</button></div>
    </div>
  </div>

  <div class="card">
    <h3><span class="l">🍽️ Comida</span><button data-a="tab" data-v="food" style="color:var(--lime);font-size:12px;text-transform:none">Ver todo</button></h3>
    <div class="row sp"><span><b style="font-size:20px">${nf(P.kcal)}</b> <small class="mut">/ ${nf(g.kcal)} kcal</small></span><span><b style="font-size:20px">${nf(P.prot)}</b> <small class="mut">/ ${nf(g.protein)} g proteína</small></span></div>
    ${bar(P.kcal / g.kcal, 'var(--purple)')}${bar(P.prot / g.protein, 'var(--lime)')}
    <button class="btn alt sm" data-a="meal-add" style="width:100%">+ Añadir comida</button>
  </div>

  <div class="card">
    <h3><span class="l">${trainDay || x.workouts.length ? '🏋️ Entreno' : '🌿 Día libre'}</span><span class="pill ${x.workouts.length ? 'lime' : ''}">${x.workouts.length ? '✓ Hecho' : trainDay ? 'Toca hoy' : 'Descanso activo'}</span></h3>
    ${x.workouts.map(w => `<div class="item" data-a="workout-edit" data-id="${w.id}"><div class="ic">${wt(w.type)[2]}</div><div class="tx"><b>${esc(w.title)}</b><small class="mut">${w.exercises.length} ejercicios${w.min ? ' · ' + esc(w.min) + ' min' : ''}</small></div><div class="rt mut">›</div></div>`).join('')}
    <button class="btn ${x.workouts.length ? 'alt' : ''} sm" data-a="workout-new" style="width:100%;margin-top:${x.workouts.length ? 10 : 0}px">${x.workouts.length ? '+ Otro entreno' : 'Registrar entreno'}</button>
  </div>

  <div class="grid2">
    <div class="card">
      <h3><span class="l">😴 Sueño</span></h3>
      <div class="big">${x.sleepH ? x.sleepH.toFixed(1) : '—'}<small>/ ${g.sleepH} h</small></div>
      ${bar(x.sleepH ? x.sleepH / g.sleepH : 0, 'var(--purple)')}
      <button class="chip" data-a="sleep-edit">${x.sleepH ? `${x.bed} → ${x.wake}` : 'Registrar'}</button>
    </div>
    <div class="card">
      <h3><span class="l">📖 Lectura</span></h3>
      <div class="big">${x.read}<small>/ ${g.readMin} min</small></div>
      ${bar(x.read / g.readMin, 'var(--yellow)')}
      <div class="chips"><button class="chip" data-a="read" data-v="10">+10</button><button class="chip" data-a="read" data-v="20">+20</button><button class="chip" data-a="read" data-v="-10" aria-label="Quitar 10">−</button></div>
    </div>
  </div>

  <div class="card">
    <h3><span class="l">✅ Hábitos de hoy</span><button data-a="tab" data-v="more" style="color:var(--lime);font-size:12px;text-transform:none">Editar</button></h3>
    ${S.habits.length ? S.habits.map(h => { const n = habitStreak(h.id); return `<div class="item" data-a="habit" data-id="${h.id}"><div class="tick ${x.habits[h.id] ? 'on' : ''}">✓</div><div class="tx"><b>${h.emoji} ${esc(h.name)}</b><small class="mut">${n ? `🔥 ${n} ${n === 1 ? 'día' : 'días'} seguidos` : 'Empieza hoy'}</small></div></div>`; }).join('') : '<div class="empty">Aún no tienes hábitos. Añádelos en “Más”.</div>'}
  </div>

  <div class="grid2">
    <div class="card">
      <h3><span class="l">🦵 Rodillas</span></h3>
      <div class="big">${x.pain}<small>/ 10</small></div>
      <input type="range" min="0" max="10" step="1" value="${x.pain}" data-range="pain" aria-label="Molestia en articulaciones del 0 al 10">
      <small class="mut">Molestia / ardor</small>
    </div>
    <div class="card">
      <h3><span class="l">⚖️ Peso</span></h3>
      <div class="big">${x.weight ? x.weight : '—'}<small>kg</small></div>
      <small class="mut" style="display:block;margin:6px 0 8px">Último: ${weightNow()} kg</small>
      <button class="chip" data-a="weight-edit">Registrar</button>
    </div>
  </div>
  ${x.pain >= 4 ? `<div class="warnbox mt">⚠️ Molestia de ${x.pain}/10. Baja la carga y el impacto hoy (nada de saltos ni sentadillas pesadas). Si vuelve el ardor o persiste, cuéntaselo a tu papá.</div>` : ''}
  `;
}

/* ───────────── Vista: ENTRENO ───────────── */
function viewWorkout() {
  const t = today(), ws = weekStart(t);
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const done = days.filter(d => rd(d).workouts.length).length;
  const goalN = S.goals.trainDays.length;
  const hist = allWorkouts().slice(0, 12);
  return `
  <div class="top"><div class="hello"><small>Esta semana</small><h1>Entreno <em>${done}/${goalN}</em></h1></div></div>
  <div class="card"><div class="week">${days.map(d => {
    const dw = parse(d).getDay(), on = rd(d).workouts.length, tr = S.goals.trainDays.includes(dw);
    return `<div>${DOWL[dw]}<i class="${on ? 'on' : ''} ${d === t ? 'today' : ''} ${!tr && !on ? 'off' : ''}">${on ? '✓' : tr ? '·' : ''}</i></div>`;
  }).join('')}</div>${bar(done / goalN)}</div>

  <button class="btn" data-a="workout-new">+ Registrar entreno de hoy</button>

  <div class="sec">Mis plantillas <button data-a="tpl-new">+ Nueva</button></div>
  <div class="card">${S.templates.length ? S.templates.map(tp => `<div class="item"><div class="ic">${wt(tp.type)[2]}</div><div class="tx" data-a="tpl-edit" data-id="${tp.id}"><b>${esc(tp.title)}</b><small class="mut">${tp.exercises.length} ejercicios · tocar para editar</small></div><button class="btn sm" data-a="tpl-start" data-id="${tp.id}">Empezar</button></div>`).join('') :
    `<div class="empty">Cuando tengas la rutina que te dé tu entrenador, guárdala aquí como plantilla (ej. “Día 1 — Pecho y tríceps”) y la empiezas con un toque.</div>`}</div>

  <div class="sec">Historial</div>
  <div class="card">${hist.length ? hist.map(w => `<div class="item" data-a="workout-edit" data-id="${w.id}" data-d="${w.d}"><div class="ic">${wt(w.type)[2]}</div><div class="tx"><b>${esc(w.title)}</b><small class="mut">${shortDate(w.d)} · ${w.exercises.length} ejercicios${volume(w) ? ' · ' + nf(volume(w)) + ' kg de volumen' : ''}</small></div><div class="rt mut">›</div></div>`).join('') : `<div class="empty">Aún no hay entrenos. El primero cuenta el 4 de enero 💪</div>`}</div>`;
}

/* ───────────── Vista: COMIDA ───────────── */
function viewFood() {
  const d = cur, x = rd(d), g = S.goals, P = dayParts(d);
  const left = g.kcal - P.kcal;
  const by = s => x.meals.filter(m => (m.slot || 'Snack') === s);
  return `
  <div class="top"><div class="hello"><small>${esc(d === today() ? 'Hoy' : longDate(d))}</small><h1>Comida</h1></div>
    <div class="datenav"><button data-a="day" data-v="-1">‹</button><span>${d === today() ? 'Hoy' : shortDate(d)}</span><button data-a="day" data-v="1" ${d >= today() ? 'disabled style="opacity:.3"' : ''}>›</button></div></div>
  <div class="card hero"><div class="row" style="gap:16px">
    ${ring(P.kcal / g.kcal, 110, 12, P.kcal > g.kcal * 1.1 ? 'var(--red)' : 'var(--purple)', `<b style="font-size:21px">${nf(P.kcal)}</b><small class="mut">de ${nf(g.kcal)} kcal</small>`)}
    <div style="flex:1"><div class="stat"><b>${left >= 0 ? nf(left) : nf(-left)}</b><small class="mut">${left >= 0 ? 'kcal disponibles' : 'kcal por encima'}</small></div>
    <div class="mt2"><div class="row sp"><small class="mut">Proteína</small><small><b>${nf(P.prot)}</b> / ${nf(g.protein)} g</small></div>${bar(P.prot / g.protein)}</div></div>
  </div></div>
  <button class="btn" data-a="meal-add">+ Añadir comida</button>
  ${SLOTS.map(s => { const ms = by(s); return `<div class="sec" style="font-size:15px">${s}<small class="mut">${nf(ms.reduce((a, m) => a + num(m.kcal), 0))} kcal</small></div>
    <div class="card">${ms.length ? ms.map(m => `<div class="item" data-a="meal-edit" data-id="${m.id}"><div class="ic">${flagged(m.name) ? '⚠️' : '🍽️'}</div><div class="tx"><b>${esc(m.name)}</b><small class="mut">${nf(num(m.p))} g proteína</small></div><div class="rt">${nf(num(m.kcal))}<br><small class="mut">kcal</small></div></div>`).join('') : `<div class="empty" style="padding:6px">Nada registrado</div>`}</div>`; }).join('')}
  <div class="infobox">Las metas de calorías y proteína son una guía inicial. Valídalas con tu papá y ajústalas en Más → Metas. Los valores de alimentos son aproximados.</div>`;
}

/* ───────────── Vista: PROGRESO ───────────── */
function viewProgress() {
  const ser = weightSeries(), now = weightNow(), p = S.profile;
  const lost = weightLost(), total = p.startWeight - p.goalWeight, pct = total > 0 ? clamp01(lost / total) : 0;
  const days14 = Array.from({ length: 14 }, (_, i) => addDays(today(), i - 13));
  const ws = weekStats();
  const wd = ws.days.map(d => rd(d));
  const avg = k => { const a = wd.filter(x => num(x[k]) > 0); return a.length ? a.reduce((s, x) => s + num(x[k]), 0) / a.length : 0; };
  const m = S.measures, mFirst = m[0], mLast = m[m.length - 1];
  const MF = [['cintura', 'Cintura'], ['cadera', 'Cadera'], ['pecho', 'Pecho'], ['brazo', 'Brazo'], ['muslo', 'Muslo']];
  const imc = now / ((p.height / 100) ** 2);
  const wpts = ser.slice();
  if (ser.length && p.startDate < ser[0].d) wpts.unshift({ d: p.startDate, y: p.startWeight });
  return `
  <div class="top"><div class="hello"><small>Tu camino</small><h1>Progreso</h1></div></div>
  <div class="card hero">
    <div class="row sp"><div class="stat"><b>${now} kg</b><small class="mut">peso actual</small></div><div class="stat" style="text-align:center"><b style="color:var(--lime)">−${lost.toFixed(1)}</b><small class="mut">kg bajados</small></div><div class="stat" style="text-align:right"><b>${p.goalWeight} kg</b><small class="mut">meta</small></div></div>
    ${bar(pct)}<div class="row sp"><small class="mut">Inicio ${p.startWeight} kg</small><small class="mut">${Math.round(pct * 100)}% del camino · IMC ${imc.toFixed(1)}</small></div>
  </div>
  <div class="card"><h3><span class="l">⚖️ Peso</span><button data-a="weight-edit" style="color:var(--lime);font-size:12px;text-transform:none">+ Registrar</button></h3>${lineChart(wpts, { goal: p.goalWeight, unit: ' kg' })}</div>

  <div class="card"><h3><span class="l">📅 Últimos 7 días</span><span class="pill lime">${ws.counted}/7 días ganados</span></h3>
    <div class="grid2" style="gap:14px 12px">
      <div class="stat"><b>${ws.avg}%</b><small class="mut">puntaje promedio</small></div>
      <div class="stat"><b>${nf(avg('steps'))}</b><small class="mut">pasos / día</small></div>
      <div class="stat"><b>${liters(avg('water'))} L</b><small class="mut">agua / día</small></div>
      <div class="stat"><b>${avg('sleepH') ? avg('sleepH').toFixed(1) : '—'} h</b><small class="mut">sueño / día</small></div>
      <div class="stat"><b>${wd.filter(x => x.workouts.length).length}</b><small class="mut">entrenos</small></div>
      <div class="stat"><b>${nf(avg('read'))} min</b><small class="mut">lectura / día</small></div>
    </div></div>

  <div class="card"><h3><span class="l">📊 Puntaje diario (14 días)</span></h3>${barChart(days14.map(d => ({ label: DOWL[parse(d).getDay()], v: score(d), hit: score(d) >= COUNT_AT })), { max: 100, goal: COUNT_AT })}</div>
  <div class="card"><h3><span class="l">👟 Pasos (14 días)</span></h3>${barChart(days14.map(d => ({ label: DOWL[parse(d).getDay()], v: rd(d).steps, hit: rd(d).steps >= S.goals.steps })), { goal: S.goals.steps, color: 'var(--orange)' })}</div>

  <div class="card"><h3><span class="l">📏 Medidas (cm)</span><button data-a="measure-add" style="color:var(--lime);font-size:12px;text-transform:none">+ Registrar</button></h3>
    ${mLast ? MF.map(([k, l]) => { const a = mFirst[k], b = mLast[k]; if (!b) return ''; const df = a && mFirst !== mLast ? b - a : null; return `<div class="kv"><span>${l}</span><b>${b} cm ${df !== null ? `<small style="color:${df <= 0 ? 'var(--lime)' : 'var(--orange)'}">${df > 0 ? '+' : ''}${df.toFixed(1)}</small>` : ''}</b></div>`; }).join('') + `<small class="mut" style="display:block;margin-top:8px">Última medición: ${shortDate(mLast.d)}</small>` : `<div class="empty">Mide cintura, pecho, brazo, muslo y cadera. Cada 2 semanas es suficiente.</div>`}</div>

  <div class="card"><h3><span class="l">📸 Fotos de progreso</span><button data-a="photo-add" style="color:var(--lime);font-size:12px;text-transform:none">+ Añadir</button></h3><div id="photos"><div class="empty">Cargando…</div></div><small class="mut" style="display:block;margin-top:8px">Se guardan solo en este dispositivo.</small></div>`;
}
async function loadPhotos() {
  const box = $('#photos'); if (!box) return;
  try {
    const ps = await photoAll();
    box.innerHTML = ps.length ? `<div class="photos">${ps.map(p => `<button data-a="photo-open" data-id="${p.id}"><img src="${p.data}" alt=""><span>${shortDate(p.d)} · ${esc(p.view)}</span></button>`).join('')}</div>` :
      `<div class="empty">Toma una foto de frente, de perfil y de espalda el 4 de enero. En unos meses vas a agradecerlo.</div>`;
  } catch (e) { box.innerHTML = `<div class="empty">No pude abrir las fotos en este navegador.</div>`; }
}

/* ───────────── Vista: MÁS ───────────── */
function rewardState(r) {
  let c = 0;
  if (r.kind === 'streak') c = streak().best; else if (r.kind === 'level') c = levelInfo().level;
  else if (r.kind === 'kg') c = weightLost(); else if (r.kind === 'workouts') c = allWorkouts().length;
  return { c, done: c >= r.target };
}
const RKIND = { streak: ['Racha de', 'días'], level: ['Llegar al nivel', ''], kg: ['Bajar', 'kg'], workouts: ['Completar', 'entrenos'] };
function viewMore() {
  const g = S.goals;
  return `
  <div class="top"><div class="hello"><small>Configuración</small><h1>Más</h1></div></div>

  <div class="sec" style="margin-top:4px">🎁 Mis recompensas <button data-a="reward-add">+ Nueva</button></div>
  <div class="card">${S.rewards.length ? S.rewards.map(r => { const st = rewardState(r), cl = S.claimed[r.id]; return `<div class="item"><div class="ic">${cl ? '✅' : st.done ? '🎁' : '🔒'}</div><div class="tx"><b>${esc(r.name)}</b><small class="mut">${RKIND[r.kind][0]} ${r.target} ${RKIND[r.kind][1]} · ${cl ? 'reclamada ' + shortDate(cl) : Math.min(+st.c.toFixed(1), r.target) + '/' + r.target}</small>${cl ? '' : bar(st.c / r.target)}</div>${!cl && st.done ? `<button class="btn sm" data-a="reward-claim" data-id="${r.id}">Reclamar</button>` : `<button class="chip" data-a="reward-del" data-id="${r.id}" aria-label="Eliminar">✕</button>`}</div>`; }).join('') :
    `<div class="empty">Define con qué te vas a premiar al cumplir metas. Tú decides qué y cuándo.</div>`}</div>

  <div class="sec">⚙️ Ajustes</div>
  <div class="card">
    <div class="item" data-a="goals"><div class="ic">🎯</div><div class="tx"><b>Mis metas</b><small class="mut">${nf(g.kcal)} kcal · ${g.protein} g prot · ${liters(g.water)} L · ${nf(g.steps)} pasos</small></div><div class="rt mut">›</div></div>
    <div class="item" data-a="habits-edit"><div class="ic">✅</div><div class="tx"><b>Mis hábitos</b><small class="mut">${S.habits.length} hábitos de “días sin”</small></div><div class="rt mut">›</div></div>
    <div class="item" data-a="profile-edit"><div class="ic">👤</div><div class="tx"><b>Mi perfil</b><small class="mut">${esc(S.profile.name)} · ${S.profile.height} cm · ${S.profile.startWeight} → ${S.profile.goalWeight} kg</small></div><div class="rt mut">›</div></div>
    <div class="item" data-a="update"><div class="ic">🔄</div><div class="tx"><b>Buscar actualización</b><small class="mut">Versión ${VERSION} · recarga la app sin perder tus datos</small></div><div class="rt mut">›</div></div>
    ${document.documentElement.classList.contains('gap') ? `<div class="item" data-a="low-toggle"><div class="ic">📐</div><div class="tx"><b>Barra pegada al borde</b><small class="mut">${S.ui.low === true ? 'Activada' : 'Desactivada'} · toca para cambiar</small></div><div class="rt mut">›</div></div>` : ''}
    <div class="item" data-a="backup"><div class="ic">💾</div><div class="tx"><b>Copia de seguridad</b><small class="mut">Exportar o restaurar tus datos</small></div><div class="rt mut">›</div></div>
  </div>

  <div class="sec">🗺️ Lo que viene</div>
  <div class="card">
    <div class="item"><div class="ic">🇬🇧</div><div class="tx"><b>Inglés hasta B2</b><small class="mut">Etapa 2 · enero · por niveles, sin saltarte nada</small></div></div>
    <div class="item"><div class="ic">📚</div><div class="tx"><b>Lectura y mente crítica</b><small class="mut">Etapa 3 · entrevista de intereses</small></div></div>
    <div class="item"><div class="ic">🧠</div><div class="tx"><b>Confianza y comunicación</b><small class="mut">Etapa 3 · retos pequeños y progresivos</small></div></div>
    <div class="item"><div class="ic">☁️</div><div class="tx"><b>Sincronizar iPhone, iPad y Mac</b><small class="mut">Pendiente · y pasos automáticos desde el Apple Watch</small></div></div>
  </div>
  <div class="infobox" id="diag" style="font-size:11px"></div>
  <div class="infobox">Esta app es una guía de organización, no consejo médico. Cambios de dieta, carga de ejercicio o dudas con tu ácido úrico, hernia o rodillas: consúltalos con tu papá o tu médico.</div>`;
}

/* ───────────── Render principal ───────────── */
const TABS = [
  ['today', 'Hoy', '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', viewToday],
  ['workout', 'Entreno', '<path d="M6 6v12M18 6v12M3 9v6M21 9v6M6 12h12"/>', viewWorkout],
  ['food', 'Comida', '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 2-3 5-3 8h3v10"/>', viewFood],
  ['progress', 'Progreso', '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>', viewProgress],
  ['more', 'Más', '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>', viewMore]
];
let renderedTab = null, touch = null;
const lastScores = {};

function renderTabs(active) {
  const nav = $('#tabs'), idx = Math.max(0, TABS.findIndex(t => t[0] === active));
  if (!nav.dataset.ready) {
    nav.innerHTML = `<div class="tabs-in"><span class="ind"></span>${TABS.map(t => `<button data-a="tab" data-v="${t[0]}" aria-label="${t[1]}"><svg viewBox="0 0 24 24">${t[2]}</svg>${t[1]}</button>`).join('')}</div>`;
    nav.dataset.ready = '1';
  }
  $$('button', nav).forEach((b, i) => b.classList.toggle('on', i === idx));
  $('.ind', nav).style.transform = `translateX(${idx * 100}%)`;
}
// Guarda cómo estaban las barras y anillos para que al actualizar se animen suavemente.
function snapshotAnim() {
  return { bars: $$('#app .bar i').map(e => e.style.width), rings: $$('#app .ring circle:nth-child(2)').map(e => e.getAttribute('stroke-dashoffset')) };
}
function tween(snap) {
  const bars = $$('#app .bar i'), rings = $$('#app .ring circle:nth-child(2)');
  if (bars.length === snap.bars.length) bars.forEach((b, i) => {
    const to = b.style.width, from = snap.bars[i];
    if (from && from !== to) { b.style.transition = 'none'; b.style.width = from; void b.offsetWidth; b.style.transition = ''; requestAnimationFrame(() => (b.style.width = to)); }
  });
  if (rings.length === snap.rings.length) rings.forEach((c, i) => {
    const to = c.getAttribute('stroke-dashoffset'), from = snap.rings[i];
    if (from && from !== to) { c.style.transition = 'none'; c.setAttribute('stroke-dashoffset', from); void c.getBoundingClientRect(); c.style.transition = ''; requestAnimationFrame(() => c.setAttribute('stroke-dashoffset', to)); }
  });
}
function countUp(root) {
  $$('[data-count]', root).forEach(el => {
    const to = +el.dataset.count, t0 = performance.now(), dur = 800;
    const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(to * e) + '%'; if (k < 1) requestAnimationFrame(step); };
    el.textContent = '0%'; requestAnimationFrame(step);
  });
}
function applyTouch() {
  if (!touch || touch.a === 'tab') { touch = null; return; }
  const t = touch; touch = null;
  const sel = `[data-a="${t.a}"]` + (t.id ? `[data-id="${t.id}"]` : '') + (t.v !== undefined ? `[data-v="${t.v}"]` : '');
  const el = $(sel, $('#app')); if (!el) return;
  const host = el.closest('.card,.item') || el;
  const tgt = $('.tick', el) || $('.big, .tick', host) || host;
  tgt.classList.remove('pop'); void tgt.offsetWidth; tgt.classList.add('pop');
}
function celebrate() {
  toast('🔥 ¡Día ganado! +25 XP');
  const box = document.createElement('div'); box.className = 'confetti';
  const cols = ['#9be22b', '#ffd23f', '#4da3ff', '#ff8a3d', '#a678ff'];
  for (let i = 0; i < 44; i++) {
    const p = document.createElement('i'), a = Math.random() * Math.PI * 2, d = 110 + Math.random() * 230;
    p.style.cssText = `--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d - 130}px;--r:${Math.random() * 720 - 360}deg;background:${cols[i % 5]};animation-delay:${Math.random() * 90}ms`;
    box.appendChild(p);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 1700);
}
function checkCelebrate() {
  const t = today(); if (cur !== t) return;
  const sc = score(t), prev = lastScores[t]; lastScores[t] = sc;
  if (prev !== undefined && prev < COUNT_AT && sc >= COUNT_AT) celebrate();
}
function render(enter = false) {
  const tab = TABS.find(t => t[0] === S.ui.tab) || TABS[0];
  const app = $('#app'), y = app.scrollTop;
  const snap = !enter && renderedTab === tab[0] ? snapshotAnim() : null;
  app.innerHTML = `<div class="page${enter ? ' enter' : ''}">${tab[3]()}</div>`;
  renderedTab = tab[0];
  renderTabs(tab[0]);
  app.scrollTop = enter ? 0 : y;
  if (enter) { [...app.firstElementChild.children].forEach((c, i) => c.style.setProperty('--i', Math.min(i, 12))); countUp(app); }
  else if (snap) tween(snap);
  applyTouch();
  checkCelebrate();
  if (tab[0] === 'progress') loadPhotos();
  if (tab[0] === 'more') diag();
}
function diag() {
  const el = $('#diag'); if (!el) return;
  const m = css => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:0;top:0;width:1px;visibility:hidden;height:' + css; document.body.appendChild(d); const h = d.offsetHeight; d.remove(); return h; };
  const pr = document.createElement('div'); pr.style.cssText = 'position:absolute;visibility:hidden;padding-bottom:env(safe-area-inset-bottom);padding-top:env(safe-area-inset-top)';
  document.body.appendChild(pr); const cs = getComputedStyle(pr), inB = cs.paddingBottom, inT = cs.paddingTop; pr.remove();
  const tb = $('#tabs').getBoundingClientRect(), vv = window.visualViewport;
  const sa = !!navigator.standalone, dm = matchMedia('(display-mode: standalone)').matches;
  el.innerHTML = `Versión ${VERSION}<br>pantalla ${screen.width}×${screen.height} · ventana ${innerWidth}×${innerHeight}<br>margen sup ${inT} / inf ${inB} · barra a ${Math.round(innerHeight - tb.bottom)}px del borde<br>standalone: ${sa} · display-mode: ${dm} · visualViewport ${vv ? Math.round(vv.height) + ' (x' + vv.scale + ')' : '—'}<br>vh ${m('100vh')} · dvh ${m('100dvh')} · svh ${m('100svh')} · lvh ${m('100lvh')} · fill ${m('-webkit-fill-available')}<br>dpr ${devicePixelRatio}`;
}
// iOS a veces coloca los elementos fijos en una ventana "dinámica" más baja que la pantalla real (dvh < lvh).
// Si lo detectamos, anclamos la barra al borde real (100lvh). Con un seguro: si no ves la barra, se revierte sola.
function applyGap() {
  const gap = screen.height - innerHeight, root = document.documentElement;
  const sa = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const cond = !!sa && gap > 24 && gap < 140 && innerHeight > innerWidth;
  root.classList.toggle('gap', cond);
  if (!cond || S.ui.low === false) { root.classList.remove('low'); return; }
  root.classList.add('low');
  if (S.ui.low === undefined) askLow();
}
function askLow() {
  if ($('#lowask')) return;
  const b = document.createElement('div'); b.id = 'lowask'; b.className = 'lowask';
  b.innerHTML = `<b>¿Ves la barra de navegación pegada abajo, en el borde?</b><div class="row" style="gap:8px;margin:10px 0 6px"><button class="btn sm" data-a="low-yes">Sí, déjala así</button><button class="btn alt sm" data-a="low-no">No / se ve mal</button></div><small class="mut">Si no respondes, vuelve sola a como estaba en <span id="lowt">12</span> s</small>`;
  document.body.appendChild(b);
  let n = 12; const iv = setInterval(() => {
    if (!$('#lowask')) { clearInterval(iv); return; }
    n--; const t = $('#lowt'); if (t) t.textContent = n;
    if (n <= 0) { clearInterval(iv); A['low-no'](); }
  }, 1000);
}
function setTab(t) { S.ui.tab = t; save(); render(true); }

/* ───────────── Acciones ───────────── */
const A = {
  close: () => closeSheet(),
  tab: (d) => setTab(d.v),
  day: (d) => { const n = addDays(cur, +d.v); if (n <= today()) { cur = n; render(); } },
  water: (d) => { const x = wr(cur); x.water = Math.max(0, x.water + +d.v); save(); render(); if (+d.v > 0 && x.water >= S.goals.water && x.water - +d.v < S.goals.water) toast('💧 ¡Meta de agua cumplida!'); },
  read: (d) => { const x = wr(cur); x.read = Math.max(0, x.read + +d.v); save(); render(); },
  habit: (d) => { const x = wr(cur); x.habits[d.id] = !x.habits[d.id]; save(); render(); },
  'steps-edit': () => openSheet('Pasos de hoy', `<form data-form="steps"><label class="f">Pasos</label><input name="v" inputmode="numeric" value="${rd(cur).steps || ''}" placeholder="Ej. 10500" autofocus><div class="infobox">Copia el número desde StepsApp o desde el reloj. Pronto lo traeremos automático desde Apple Health.</div><button class="btn mt">Guardar</button></form>`),
  'steps-paste': async () => {
    try { const t = await navigator.clipboard.readText(); const n = parseInt(String(t).replace(/[^\d]/g, ''), 10); if (n > 0 && n < 100000) { wr(cur).steps = n; save(); render(); toast(`👟 ${nf(n)} pasos guardados`); } else toast('Copia primero el número de pasos', true); }
    catch (e) { toast('No pude leer el portapapeles. Usa “Editar”.', true); }
  },
  'sleep-edit': () => { const x = rd(cur); openSheet('Sueño', `<form data-form="sleep"><div class="two"><div><label class="f">Me acosté</label><input type="time" name="bed" value="${x.bed || S.goals.bed}"></div><div><label class="f">Me levanté</label><input type="time" name="wake" value="${x.wake || S.goals.wake}"></div></div><div class="infobox">Tu meta: dormir a las ${S.goals.bed} y levantarte a las ${S.goals.wake}.</div><button class="btn mt">Guardar</button></form>`); },
  'weight-edit': () => { const x = rd(cur); openSheet('Peso', `<form data-form="weight"><label class="f">Peso (kg) · ${esc(longDate(cur))}</label><input name="v" inputmode="decimal" value="${x.weight || ''}" placeholder="Ej. 104.6" autofocus><div class="infobox">Pésate siempre en las mismas condiciones: en ayunas, después de ir al baño, sin ropa pesada.</div><button class="btn mt">Guardar</button>${x.weight ? '<button type="button" class="btn danger mt2" data-a="weight-del">Borrar peso de este día</button>' : ''}</form>`); },
  'weight-del': () => { wr(cur).weight = null; save(); closeSheet(); render(); },
  'measure-add': () => { const l = S.measures[S.measures.length - 1] || {}; openSheet('Medidas (cm)', `<form data-form="measure"><div class="two">${[['cintura', 'Cintura (ombligo)'], ['cadera', 'Cadera'], ['pecho', 'Pecho'], ['brazo', 'Brazo'], ['muslo', 'Muslo']].map(([k, n]) => `<div><label class="f">${n}</label><input name="${k}" inputmode="decimal" placeholder="${l[k] || ''}"></div>`).join('')}</div><button class="btn mt">Guardar</button></form>`); },
  'meal-add': () => openMeal(null),
  'meal-edit': (d) => openMeal(d.id),
  'meal-del': (d) => { const x = wr(cur); x.meals = x.meals.filter(m => m.id !== d.id); save(); closeSheet(); render(); },
  'workout-new': () => openWorkout(cur, null),
  'workout-edit': (d) => openWorkout(d.d || cur, d.id),
  'wk-type': (d) => { syncW(); W.type = d.v; setSheetBody(workoutForm()); },
  'wk-addex': () => { syncW(); const i = $('#newex'); const n = (i?.value || '').trim(); if (!n) { toast('Escribe el nombre del ejercicio', true); return; } W.exercises.push({ name: n, sets: [{ w: '', r: '' }, { w: '', r: '' }, { w: '', r: '' }] }); setSheetBody(workoutForm()); },
  'wk-delex': (d) => { syncW(); W.exercises.splice(+d.i, 1); setSheetBody(workoutForm()); },
  'wk-addset': (d) => { syncW(); const s = W.exercises[+d.i].sets, l = s[s.length - 1] || { w: '', r: '' }; s.push({ w: l.w, r: l.r }); setSheetBody(workoutForm()); },
  'wk-delset': (d) => { syncW(); W.exercises[+d.i].sets.splice(+d.s, 1); setSheetBody(workoutForm()); },
  'wk-del': () => { if (!confirm('¿Borrar este entreno?')) return; const x = wr(W._d); x.workouts = x.workouts.filter(w => w.id !== W.id); save(); closeSheet(); render(); },
  'wk-tpl': () => { syncW(); const ex = W.exercises.filter(e => e.name.trim()).map(e => e.name.trim()); if (!ex.length) { toast('Añade ejercicios primero', true); return; } S.templates.push({ id: uid(), title: W.title || wt(W.type)[1], type: W.type, exercises: ex }); save(); toast('📋 Plantilla guardada'); },
  'tpl-new': () => openTpl(null),
  'tpl-edit': (d) => openTpl(d.id),
  'tpl-start': (d) => { const t = S.templates.find(x => x.id === d.id); if (t) openWorkout(cur, null, t); },
  'tpl-del': (d) => { if (!confirm('¿Borrar esta plantilla?')) return; S.templates = S.templates.filter(t => t.id !== d.id); save(); closeSheet(); render(); },
  goals: () => { const g = S.goals; openSheet('Mis metas', `<form data-form="goals">
    <div class="two"><div><label class="f">Calorías / día</label><input name="kcal" inputmode="numeric" value="${g.kcal}"></div><div><label class="f">Proteína (g)</label><input name="protein" inputmode="numeric" value="${g.protein}"></div></div>
    <div class="two"><div><label class="f">Agua (ml)</label><input name="water" inputmode="numeric" value="${g.water}"></div><div><label class="f">Pasos</label><input name="steps" inputmode="numeric" value="${g.steps}"></div></div>
    <div class="two"><div><label class="f">Sueño (horas)</label><input name="sleepH" inputmode="decimal" value="${g.sleepH}"></div><div><label class="f">Lectura (min)</label><input name="readMin" inputmode="numeric" value="${g.readMin}"></div></div>
    <div class="two"><div><label class="f">Hora de dormir</label><input type="time" name="bed" value="${g.bed}"></div><div><label class="f">Hora de levantarse</label><input type="time" name="wake" value="${g.wake}"></div></div>
    <label class="f">Días de entreno</label><div class="chips">${[1, 2, 3, 4, 5, 6, 0].map(i => `<label class="chip ${g.trainDays.includes(i) ? 'on' : ''}" style="cursor:pointer"><input type="checkbox" name="td" value="${i}" ${g.trainDays.includes(i) ? 'checked' : ''} style="display:none" onchange="this.parentNode.classList.toggle('on',this.checked)">${DOW[i]}</label>`).join('')}</div>
    <div class="warnbox">Estos valores son una guía inicial (agua: tu lista decía 4–5 L; empieza donde te sientas bien y confírmalo con tu papá). Ajusta con calma.</div>
    <button class="btn mt">Guardar metas</button></form>`); },
  'profile-edit': () => { const p = S.profile; openSheet('Mi perfil', `<form data-form="profile">
    <label class="f">Nombre</label><input name="name" value="${esc(p.name)}">
    <div class="two"><div><label class="f">Estatura (cm)</label><input name="height" inputmode="numeric" value="${p.height}"></div><div><label class="f">Peso inicial (kg)</label><input name="startWeight" inputmode="decimal" value="${p.startWeight}"></div></div>
    <div class="two"><div><label class="f">Peso meta (kg)</label><input name="goalWeight" inputmode="decimal" value="${p.goalWeight}"></div><div><label class="f">Fecha de inicio</label><input type="date" name="startDate" value="${p.startDate}"></div></div>
    <button class="btn mt">Guardar</button></form>`); },
  'habits-edit': () => openHabits(),
  'hb-add': () => { const f = $('#hbnew'); const n = f.value.trim(); if (!n) return; S.habits.push({ id: uid(), name: n, emoji: '✅' }); save(); openHabits(); render(); },
  'hb-del': (d) => { if (!confirm('¿Quitar este hábito? Se conserva el historial.')) return; S.habits = S.habits.filter(h => h.id !== d.id); save(); openHabits(); render(); },
  'reward-add': () => openSheet('Nueva recompensa', `<form data-form="reward"><label class="f">¿Qué te vas a regalar?</label><input name="name" placeholder="Ej. Ropa nueva" required>
    <div class="chips scroll mt2">${['Ropa nueva', 'Zapatillas', 'Una salida', 'Un gadget', 'Un libro'].map(n => `<button type="button" class="chip" data-a="reward-chip" data-v="${n}">${n}</button>`).join('')}</div>
    <label class="f">Se desbloquea cuando…</label><select name="kind"><option value="streak">Logre una racha de N días</option><option value="level">Llegue al nivel N</option><option value="kg">Baje N kg</option><option value="workouts">Complete N entrenos</option></select>
    <label class="f">Valor de N</label><input name="target" inputmode="numeric" placeholder="Ej. 14" required>
    <button class="btn mt">Crear recompensa</button></form>`),
  'reward-chip': (d) => { const i = $('form[data-form=reward] input[name=name]'); if (i) i.value = d.v; },
  'reward-claim': (d) => { S.claimed[d.id] = today(); save(); render(); toast('🎁 ¡Disfruta tu recompensa, te la ganaste!'); },
  'reward-del': (d) => { if (!confirm('¿Eliminar esta recompensa?')) return; S.rewards = S.rewards.filter(r => r.id !== d.id); save(); render(); },
  'photo-add': () => openSheet('Nueva foto', `<form data-form="photo"><label class="f">Vista</label><div class="chips">${['Frente', 'Perfil', 'Espalda'].map((v, i) => `<label class="chip ${i ? '' : 'on'}" style="cursor:pointer"><input type="radio" name="view" value="${v}" ${i ? '' : 'checked'} style="display:none" onchange="document.querySelectorAll('[name=view]').forEach(r=>r.parentNode.classList.toggle('on',r.checked))">${v}</label>`).join('')}</div>
    <label class="f">Foto</label><input type="file" name="file" accept="image/*" required><button class="btn mt">Guardar foto</button></form>`),
  'photo-open': async (d) => { const ps = await photoAll(), p = ps.find(x => x.id === d.id); if (!p) return; openSheet(`${p.view} · ${shortDate(p.d)}`, `<img src="${p.data}" style="width:100%;border-radius:16px" alt=""><button class="btn danger mt" data-a="photo-del" data-id="${p.id}">Borrar foto</button>`); },
  'photo-del': async (d) => { if (!confirm('¿Borrar esta foto?')) return; await photoDel(d.id); closeSheet(); render(); },
  update: async () => {
    toast('🔄 Buscando actualización…');
    try { const regs = await navigator.serviceWorker?.getRegistrations?.() || []; await Promise.all(regs.map(r => r.unregister())); } catch (e) {}
    try { const ks = await caches.keys(); await Promise.all(ks.map(k => caches.delete(k))); } catch (e) {}
    flush(); setTimeout(() => location.reload(), 500);
  },
  'low-yes': () => { S.ui.low = true; save(); $('#lowask')?.remove(); toast('✅ Barra fijada al borde'); render(); },
  'low-no': () => { S.ui.low = false; save(); $('#lowask')?.remove(); applyGap(); render(); },
  'low-toggle': () => { S.ui.low = S.ui.low === true ? false : undefined; save(); applyGap(); render(); },
  backup: () => openSheet('Copia de seguridad', `<div class="infobox">Guarda un archivo con todos tus datos (menos las fotos). Útil para cambiar de teléfono o por seguridad. Hazlo una vez a la semana.</div>
    <button class="btn mt" data-a="export">⬇️ Exportar mis datos</button>
    <label class="f">Restaurar desde un archivo</label><input type="file" id="imp" accept="application/json,.json"><button class="btn alt mt2" data-a="import">⬆️ Restaurar</button>
    <button class="btn danger mt" data-a="reset">Borrar todos mis datos</button>`),
  export: async () => {
    const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' }), name = `ruta27-${today()}.json`;
    try { const f = new File([blob], name, { type: 'application/json' }); if (navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f], title: 'Copia Ruta 27' }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); toast('Copia descargada');
  },
  import: () => {
    const f = $('#imp')?.files[0]; if (!f) { toast('Elige un archivo primero', true); return; }
    f.text().then(t => { const o = JSON.parse(t); if (!o || !o.days || !o.goals) throw 0; if (!confirm('Esto reemplaza tus datos actuales. ¿Continuar?')) return; S = { ...DEFAULTS(), ...o }; flush(); closeSheet(); render(); toast('✅ Datos restaurados'); }).catch(() => toast('Ese archivo no es válido', true));
  },
  reset: () => { if (!confirm('¿Seguro? Se borrará todo lo que registraste.') || !confirm('Última confirmación: no se puede deshacer.')) return; localStorage.removeItem(KEY); S = DEFAULTS(); closeSheet(); render(); }
};

/* ───────────── Formularios ───────────── */
const F = {
  steps: (f) => { const n = Math.round(num(f.v.value)); wr(cur).steps = n; save(); closeSheet(); render(); },
  sleep: (f) => { const b = f.bed.value, w = f.wake.value; if (!b || !w) return; const [bh, bm] = b.split(':').map(Number), [wh, wm] = w.split(':').map(Number); let h = ((wh * 60 + wm) - (bh * 60 + bm)) / 60; if (h <= 0) h += 24; const x = wr(cur); x.bed = b; x.wake = w; x.sleepH = Math.round(h * 10) / 10; save(); closeSheet(); render(); toast(`😴 ${x.sleepH} h registradas`); },
  weight: (f) => { const n = num(f.v.value); if (n < 30 || n > 300) { toast('Revisa el peso', true); return; } wr(cur).weight = Math.round(n * 10) / 10; save(); closeSheet(); render(); toast('⚖️ Peso guardado'); },
  measure: (f) => { const o = { d: today() }; ['cintura', 'cadera', 'pecho', 'brazo', 'muslo'].forEach(k => { const n = num(f[k].value); if (n > 0) o[k] = n; }); if (Object.keys(o).length < 2) { toast('Escribe al menos una medida', true); return; } S.measures.push(o); save(); closeSheet(); render(); toast('📏 Medidas guardadas'); },
  meal: (f) => {
    const name = f.mname.value.trim(); if (!name) { toast('Ponle un nombre', true); return; }
    const x = wr(cur), data = { name, kcal: num(f.mkcal.value), p: num(f.mprot.value), slot: f.mslot.value };
    if (M.id) Object.assign(x.meals.find(m => m.id === M.id), data); else x.meals.push({ id: uid(), ...data });
    save(); closeSheet(); render(); toast('🍽️ Comida guardada');
  },
  goals: (f, form) => { const g = S.goals; g.kcal = num(f.kcal.value) || g.kcal; g.protein = num(f.protein.value) || g.protein; g.water = num(f.water.value) || g.water; g.steps = num(f.steps.value) || g.steps; g.sleepH = num(f.sleepH.value) || g.sleepH; g.readMin = num(f.readMin.value) || g.readMin; g.bed = f.bed.value || g.bed; g.wake = f.wake.value || g.wake; g.trainDays = $$('input[name=td]:checked', form).map(i => +i.value); save(); closeSheet(); render(); toast('🎯 Metas actualizadas'); },
  profile: (f) => { const p = S.profile; p.name = f.name.value.trim() || p.name; p.height = num(f.height.value) || p.height; p.startWeight = num(f.startWeight.value) || p.startWeight; p.goalWeight = num(f.goalWeight.value) || p.goalWeight; p.startDate = f.startDate.value || p.startDate; save(); closeSheet(); render(); },
  reward: (f) => { const n = num(f.target.value); if (!f.name.value.trim() || n <= 0) return; S.rewards.push({ id: uid(), name: f.name.value.trim(), kind: f.kind.value, target: n }); save(); closeSheet(); render(); toast('🎁 Recompensa creada'); },
  photo: async (f) => { const file = f.file.files[0]; if (!file) return; try { const data = await resizeImage(file); await photoPut({ id: uid(), d: today(), view: f.view.value || 'Frente', data }); closeSheet(); render(); toast('📸 Foto guardada'); } catch (e) { toast('No pude guardar la foto', true); } },
  workout: (f) => { syncW(); saveWorkout(); },
  tpl: (f) => {
    const title = f.ttitle.value.trim(), ex = f.texs.value.split('\n').map(s => s.trim()).filter(Boolean);
    if (!title || !ex.length) { toast('Pon un nombre y al menos un ejercicio', true); return; }
    const type = f.ttype.value;
    if (T.id) Object.assign(S.templates.find(t => t.id === T.id), { title, type, exercises: ex }); else S.templates.push({ id: uid(), title, type, exercises: ex });
    save(); closeSheet(); render(); toast('📋 Plantilla guardada');
  }
};

/* ───────────── Comida: editor ───────────── */
let M = { id: null };
function openMeal(id) {
  M = { id };
  const m = id ? rd(cur).meals.find(x => x.id === id) : null;
  const recents = []; const seen = new Set();
  Object.keys(S.days).sort().reverse().forEach(d => (S.days[d].meals || []).forEach(x => { if (!seen.has(x.name) && recents.length < 8) { seen.add(x.name); recents.push(x); } }));
  openSheet(m ? 'Editar comida' : 'Añadir comida', `<form data-form="meal">
    <div class="chips scroll">${SLOTS.map(s => `<label class="chip ${(m?.slot || slotNow()) === s ? 'on' : ''}" style="cursor:pointer"><input type="radio" name="mslot" value="${s}" ${(m?.slot || slotNow()) === s ? 'checked' : ''} style="display:none" onchange="document.querySelectorAll('[name=mslot]').forEach(r=>r.parentNode.classList.toggle('on',r.checked))">${s}</label>`).join('')}</div>
    <label class="f">¿Qué comiste?</label><input name="mname" value="${esc(m?.name || '')}" placeholder="Ej. Pollo con arroz" autocomplete="off">
    <div id="flag"></div>
    ${recents.length && !m ? `<div class="chips scroll mt2">${recents.map((r, i) => `<button type="button" class="chip" data-a="meal-recent" data-i="${i}">↻ ${esc(r.name.slice(0, 22))}</button>`).join('')}</div>` : ''}
    <div class="infobox" style="margin-top:12px"><b style="color:var(--text)">Calculadora rápida</b> (valores aproximados)
      <div class="two mt2"><select id="food"><option value="">Elige alimento…</option>${FOODS.map((f, i) => `<option value="${i}">${esc(f[0])}</option>`).join('')}</select><input id="grams" inputmode="numeric" placeholder="gramos"></div></div>
    <div class="two"><div><label class="f">Calorías</label><input name="mkcal" inputmode="numeric" value="${m ? m.kcal : ''}" placeholder="kcal"></div><div><label class="f">Proteína (g)</label><input name="mprot" inputmode="decimal" value="${m ? m.p : ''}" placeholder="g"></div></div>
    <button class="btn mt">Guardar</button>${m ? `<button type="button" class="btn danger mt2" data-a="meal-del" data-id="${m.id}">Borrar</button>` : ''}</form>`);
  window.__recents = recents;
  updFlag();
}
function updFlag() { const i = $('input[name=mname]'), b = $('#flag'); if (!i || !b) return; b.innerHTML = flagged(i.value) ? `<div class="warnbox">⚠️ Esto está en tu lista de alimentos a evitar por el ácido úrico. Tú decides, pero anótalo con honestidad.</div>` : ''; }
function calc() {
  const fi = $('#food')?.value, g = num($('#grams')?.value);
  if (fi === '' || fi === undefined || !g) return;
  const f = FOODS[+fi], k = g / 100;
  $('input[name=mkcal]').value = Math.round(f[1] * k); $('input[name=mprot]').value = (f[2] * k).toFixed(1).replace(/\.0$/, '');
  const n = $('input[name=mname]'); if (!n.value.trim()) { n.value = `${f[0].replace(/ \(.*\)/, '')} ${g} g`; updFlag(); }
}
A['meal-recent'] = (d) => { const r = window.__recents[+d.i]; if (!r) return; $('input[name=mname]').value = r.name; $('input[name=mkcal]').value = r.kcal; $('input[name=mprot]').value = r.p; updFlag(); };

/* ───────────── Entrenos: editor ───────────── */
let W = null;
function openWorkout(d, id, tpl) {
  const ex = id ? (S.days[d]?.workouts || []).find(w => w.id === id) : null;
  if (ex) W = JSON.parse(JSON.stringify(ex));
  else if (tpl) W = { id: uid(), type: tpl.type, title: tpl.title, min: '', note: '', exercises: tpl.exercises.map(n => ({ name: n, sets: [{ w: '', r: '' }, { w: '', r: '' }, { w: '', r: '' }] })) };
  else W = { id: uid(), type: 'gym', title: '', min: '', note: '', exercises: [] };
  W._d = d; W._new = !ex;
  openSheet(ex ? 'Editar entreno' : 'Registrar entreno', workoutForm());
}
function workoutForm() {
  return `<form data-form="workout">
    <div class="chips scroll">${WTYPES.map(t => `<button type="button" class="chip ${W.type === t[0] ? 'on' : ''}" data-a="wk-type" data-v="${t[0]}">${t[2]} ${t[1]}</button>`).join('')}</div>
    <label class="f">Nombre del entreno</label><input name="wtitle" value="${esc(W.title)}" placeholder="Ej. Día 1 — Pecho y tríceps">
    ${W.exercises.map((e, i) => { const lp = lastPerf(e.name); return `<div class="exb">
      <div class="row sp"><b style="font-size:15px">${esc(e.name)}</b><button type="button" class="chip" data-a="wk-delex" data-i="${i}" aria-label="Quitar ejercicio">Quitar</button></div>
      ${lp ? `<small class="mut">Última vez: ${lp.map(s => `${s.w || 0}×${s.r || 0}`).join(' · ')}</small>` : ''}
      <div class="setrow" style="margin-top:10px"><span></span><span>${W.type === 'cali' ? 'extra kg' : 'kg'}</span><span>reps</span><span></span></div>
      ${e.sets.map((s, j) => { const ph = lp ? (lp[j] || lp[lp.length - 1]) : null; return `<div class="setrow"><span>${j + 1}</span><input inputmode="decimal" data-ex="${i}" data-s="${j}" data-f="w" value="${esc(s.w)}" placeholder="${ph ? ph.w || 0 : 0}"><input inputmode="numeric" data-ex="${i}" data-s="${j}" data-f="r" value="${esc(s.r)}" placeholder="${ph ? ph.r || 0 : 0}"><button type="button" data-a="wk-delset" data-i="${i}" data-s="${j}" aria-label="Quitar serie">✕</button></div>`; }).join('')}
      <button type="button" class="chip mt2" data-a="wk-addset" data-i="${i}">+ Serie</button></div>`; }).join('')}
    <div class="row mt" style="gap:8px"><input id="newex" list="exlib" placeholder="Añadir ejercicio…" autocomplete="off"><button type="button" class="btn sm" data-a="wk-addex">+</button></div>
    <datalist id="exlib">${EXLIB.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="two"><div><label class="f">Duración (min)</label><input name="wmin" inputmode="numeric" value="${esc(W.min)}" placeholder="60"></div><div><label class="f">Nota</label><input name="wnote" value="${esc(W.note || '')}" placeholder="Cómo te sentiste"></div></div>
    <div class="infobox">Si sientes dolor o ardor en rodillas o articulaciones, baja el peso o cambia el ejercicio. En abdomen, sin esfuerzos que te hagan “pujar” por la hernia, y ante la duda pregunta a tu papá.</div>
    <button class="btn mt">Guardar entreno</button>
    <div class="row mt2" style="gap:8px"><button type="button" class="btn alt sm" style="flex:1" data-a="wk-tpl">📋 Guardar como plantilla</button>${W._new ? '' : '<button type="button" class="btn danger sm" data-a="wk-del">Borrar</button>'}</div>
  </form>`;
}
function syncW() {
  const f = $('form[data-form=workout]'); if (!f || !W) return;
  W.title = f.wtitle.value; W.min = f.wmin.value; W.note = f.wnote.value;
  $$('[data-ex]', f).forEach(inp => { W.exercises[+inp.dataset.ex].sets[+inp.dataset.s][inp.dataset.f] = inp.value; });
}
function saveWorkout() {
  const ex = W.exercises.map(e => ({ name: e.name.trim(), sets: e.sets.filter(s => num(s.r) > 0 || num(s.w) > 0).map(s => ({ w: num(s.w), r: num(s.r) })) })).filter(e => e.name);
  const pending = $('#newex')?.value.trim();
  if (pending) { toast('Tienes un ejercicio sin añadir: pulsa “+”', true); return; }
  if (!ex.length && !W.title.trim()) { toast('Añade al menos un ejercicio o un nombre', true); return; }
  const w = { id: W.id, type: W.type, title: W.title.trim() || wt(W.type)[1], min: W.min, note: W.note, exercises: ex };
  const x = wr(W._d);
  const i = x.workouts.findIndex(q => q.id === w.id);
  if (i >= 0) x.workouts[i] = w; else x.workouts.push(w);
  save(); closeSheet(); render();
  toast(i >= 0 ? '✅ Entreno actualizado' : '💪 ¡Entreno registrado! +XP');
}

let T = { id: null };
function openTpl(id) {
  T = { id }; const t = id ? S.templates.find(x => x.id === id) : null;
  openSheet(t ? 'Editar plantilla' : 'Nueva plantilla', `<form data-form="tpl">
    <label class="f">Nombre</label><input name="ttitle" value="${esc(t?.title || '')}" placeholder="Ej. Día 1 — Pecho y tríceps">
    <label class="f">Tipo</label><select name="ttype">${WTYPES.map(w => `<option value="${w[0]}" ${t?.type === w[0] ? 'selected' : ''}>${w[2]} ${w[1]}</option>`).join('')}</select>
    <label class="f">Ejercicios (uno por línea)</label><textarea name="texs" rows="7" placeholder="Press banca&#10;Press inclinado con mancuernas&#10;Fondos en paralelas">${esc((t?.exercises || []).join('\n'))}</textarea>
    <button class="btn mt">Guardar plantilla</button>${t ? `<button type="button" class="btn danger mt2" data-a="tpl-del" data-id="${t.id}">Borrar plantilla</button>` : ''}</form>`);
}
function openHabits() {
  openSheet('Mis hábitos', `<div class="infobox">Marcas ✓ cada día que lo cumples. Si un día no lo logras, la racha de ese hábito vuelve a 0, pero tu progreso general sigue: un tropiezo no es el final.</div>
    <div class="mt">${S.habits.map(h => `<div class="item"><div class="ic">${h.emoji}</div><div class="tx"><b>${esc(h.name)}</b></div><button class="chip" data-a="hb-del" data-id="${h.id}">Quitar</button></div>`).join('')}</div>
    <label class="f">Nuevo hábito</label><div class="row" style="gap:8px"><input id="hbnew" placeholder="Ej. Sin azúcar hoy"><button class="btn sm" data-a="hb-add">+</button></div>`);
}

/* ───────────── Primera vez: tus datos se quedan en tu dispositivo ───────────── */
const HABIT_IDEAS = [['📵', 'Sin redes en la cama'], ['🍔', 'Sin comida chatarra'], ['🌙', 'A dormir a tiempo'], ['🚫', 'Sin contenido +18'], ['🍬', 'Sin azúcar'], ['🍺', 'Sin alcohol']];
function openOnboarding() {
  openSheet('¡Bienvenido a Ruta 27!', `<form data-form="onboard">
    <div class="infobox" style="margin-top:0">Estos datos se guardan <b style="color:var(--text)">solo en este dispositivo</b>. Nadie más los ve.</div>
    <label class="f">¿Cómo te llamas?</label><input name="name" placeholder="Tu nombre" required autocomplete="off">
    <div class="three"><div><label class="f">Estatura cm</label><input name="height" inputmode="numeric" placeholder="170" required></div><div><label class="f">Peso hoy kg</label><input name="startWeight" inputmode="decimal" placeholder="100" required></div><div><label class="f">Meta kg</label><input name="goalWeight" inputmode="decimal" placeholder="75" required></div></div>
    <label class="f">Fecha de inicio</label><input type="date" name="startDate" value="${S.profile.startDate}">
    <label class="f">Hábitos de “días sin” (los editas luego)</label>
    <div class="chips">${HABIT_IDEAS.map(([e, n], i) => `<label class="chip ${i < 4 ? 'on' : ''}" style="cursor:pointer"><input type="checkbox" name="hb" value="${i}" ${i < 4 ? 'checked' : ''} style="display:none" onchange="this.parentNode.classList.toggle('on',this.checked)">${e} ${n}</label>`).join('')}</div>
    <button class="btn mt">Empezar mi ruta 🚀</button></form>`, true);
}
F.onboard = (f, form) => {
  const p = S.profile, h = num(f.height.value), w = num(f.startWeight.value), gw = num(f.goalWeight.value);
  if (!f.name.value.trim() || h < 100 || h > 250 || w < 30 || w > 300 || gw < 30 || gw > 300) { toast('Revisa tus datos', true); return; }
  p.name = f.name.value.trim(); p.height = h; p.startWeight = w; p.goalWeight = gw; p.startDate = f.startDate.value || p.startDate;
  S.habits = $$('input[name=hb]:checked', form).map(i => ({ id: uid(), emoji: HABIT_IDEAS[+i.value][0], name: HABIT_IDEAS[+i.value][1] }));
  S.setup = true; flush(); closeSheet(); render(); toast(`¡Vamos, ${p.name}! 💪`);
};

/* ───────────── Eventos globales ───────────── */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'); if (!el) return;
  const fn = A[el.dataset.a]; if (!fn) return;
  e.preventDefault(); touch = { a: el.dataset.a, v: el.dataset.v, id: el.dataset.id }; fn(el.dataset, el);
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, fn = F[f.dataset.form];
  if (fn) fn(f.elements, f);
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.matches('[data-range=pain]')) { const x = wr(cur); x.pain = +t.value; const b = t.closest('.card').querySelector('.big'); b.innerHTML = `${t.value}<small>/ 10</small>`; save(); }
  if (t.name === 'mname') updFlag();
  if (t.id === 'grams' || t.id === 'food') calc();
});
document.addEventListener('change', e => { if (e.target.matches('[data-range=pain]')) render(); if (e.target.id === 'food') calc(); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'newex') { e.preventDefault(); A['wk-addex'](); }
  if (e.target.id === 'hbnew') { e.preventDefault(); A['hb-add'](); }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && today() !== lastToday) { if (cur === lastToday) cur = today(); lastToday = today(); render(); }
});

/* ───────────── Inicio ───────────── */
const hashTab = location.hash.replace('#', '');
if (TABS.some(t => t[0] === hashTab)) S.ui.tab = hashTab;
applyGap(); addEventListener('resize', applyGap);
render(true);
if (!S.setup) openOnboarding();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
window.__ruta = { get S() { return S; }, render, setTab, score, streak, levelInfo };
})();
