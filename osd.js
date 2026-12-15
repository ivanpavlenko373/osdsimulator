// OSD у стилі Walksnail (шрифт INAV) — порт src/core/Osd.cpp і src/app/OsdCanvas.cpp з Company Starlink Multios.
// Тут лише чисті функції; стан і малювання на канвас — OsdRenderer нижче.
(function (global) {
'use strict';

const G = { Home: 0x0A, Volt: 0x1F, ArrowUp: 0x17, BattFull: 0x63, Amp: 0x6A, Trip: 0x75, AltM: 0x76, M: 0x82,
            Km: 0x83, Kmh: 0x90, Mah: 0x99, FlyMin: 0x9F, DigitDot0: 0xA1, AhiTop: 0x14C };
const GND_SPD = '';
const g = c => String.fromCharCode(0xE000 + c);
const arrow = i => g(G.ArrowUp + (((i % 8) + 8) % 8));
const fin = Number.isFinite;

function num(v, decimals, cells) {
  if (!fin(v)) return '-'.repeat(cells);
  let s = v.toFixed(decimals);
  if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
  let out = '';
  for (let i = 0; i < s.length; ++i) {
    if (i + 1 < s.length && s[i + 1] === '.' && s[i] >= '0' && s[i] <= '9') {
      out += g(G.DigitDot0 + (s.charCodeAt(i) - 48));
      ++i;
    } else out += s[i];
  }
  return out.padStart(cells, ' ');
}

function distance(m) {
  if (!fin(m)) return '----' + g(G.Km);
  if (m < 1000) return num(Math.round(m), 0, 4) + g(G.M);
  const km = m / 1000;
  const dec = km < 99.995 ? 2 : km < 999.95 ? 1 : 0;
  return num(km, dec, 4) + g(G.Km);
}

function batteryIcon(cellV) {
  if (!fin(cellV)) return g(G.BattFull);
  const level = cellV >= 3.70 ? 0 : cellV >= 3.60 ? 1 : cellV >= 3.50 ? 2 : cellV >= 3.40 ? 3 : cellV >= 3.30 ? 4 : 5;
  return g(G.BattFull + level);
}

function normMode(name) {
  const n = String(name || '').toUpperCase().replace(/[ _]/g, '');
  const ok = n.length > 0 && !/[^\x00-\x7F]/.test(n);
  return { n, ok };
}
const ARDU = { STABILIZE: 'STAB', ACRO: 'ACRO', ALTHOLD: 'ALTH', AUTO: 'AUTO', GUIDED: 'GUID', LOITER: 'LOIT', RTL: 'RTL ',
  CIRCLE: 'CIRC', LAND: 'LAND', DRIFT: 'DRFT', SPORT: 'SPRT', FLIP: 'FLIP', AUTOTUNE: 'ATUN', POSHOLD: 'POSH', BRAKE: 'BRAK',
  THROW: 'THRW', AVOIDADSB: 'AVOI', GUIDEDNOGPS: 'GUIN', SMARTRTL: 'SRTL', FLOWHOLD: 'FHLD', FOLLOW: 'FOLL', ZIGZAG: 'ZIGZ',
  SYSTEMID: 'SYSI', AUTOROTATE: 'AUTR', AUTORTL: 'AUTO', TURTLE: 'TRTL', MANUAL: 'MANU', TRAINING: 'TRAN', FBWA: 'FBWA',
  FBWB: 'FBWB', CRUISE: 'CRUS', TAKEOFF: 'TKOF', QSTABILIZE: 'QSTB', QHOVER: 'QHOV', QLOITER: 'QLOT', QLAND: 'QLND', QRTL: 'QRTL',
  STEERING: 'STER', HOLD: 'HOLD', SIMPLE: 'SMPL' };
const INAV = { STABILIZE: 'ANGL', FBWA: 'ANGL', QSTABILIZE: 'ANGL', ALTHOLD: 'AH', FBWB: 'AH', QHOVER: 'AH', ALTCTL: 'AH',
  MANUAL: 'MANU', ACRO: 'ACRO', QACRO: 'ACRO', CRUISE: 'CRUZ', RTL: 'RTH', QRTL: 'RTH', SMARTRTL: 'RTH', AUTO: 'WP', MISSION: 'WP',
  LAND: 'LAND', QLAND: 'LAND', CIRCLE: 'CIRC', TAKEOFF: 'TKOF', GUIDED: 'GUID', AUTOTUNE: 'ATUN', QAUTOTUNE: 'ATUN' };
function arduMode(name) {
  const { n, ok } = normMode(name);
  if (!ok) return '----';
  if (ARDU[n]) return ARDU[n];
  return n.length > 4 ? n.slice(0, 4) : n.padEnd(4, ' ');
}
function inavMode(name) {
  const { n, ok } = normMode(name);
  if (!ok) return '----';
  if (n.includes('LOITER') || n.includes('POSHOLD') || n === 'POSCTL' || n.startsWith('HOLD')) return 'PHLD';
  if (INAV[n]) return INAV[n];
  return n.length > 4 ? n.slice(0, 4) : n;
}

function ascii(s) {
  let out = '';
  for (const ch of String(s || '')) {
    const c = ch.charCodeAt(0);
    if (c >= 32 && c <= 126) out += ch;
    else if (c === 0xB7) out += ' ';
    else if (c === 0x2014 || c === 0x2013) out += '-';
    else if (ch === '\n') out += ch;
  }
  if (!out) return '--';
  return out.replace(/_/g, ' ').toUpperCase();
}
function stripSeverity(s) {
  let t = String(s || '').trim();
  if (t.startsWith('[')) { const e = t.indexOf(']'); if (e > 0) t = t.slice(e + 1).trim(); }
  return t;
}

function ahiCell(dx, rollDeg, pitchDeg, aspect) {
  const t = Math.max(-10, Math.min(10, Math.tan(rollDeg * Math.PI / 180)));
  const fy = dx * aspect * t - pitchDeg * 0.25 + 0.49;
  const dy = Math.floor(fy);
  const sub = Math.max(0, Math.min(8, Math.floor((fy - dy) * 9)));
  return { dy, glyph: G.AhiTop + 8 - sub };
}

const COLORS = ['#FFFFFF', '#00FF00', '#FFAC00', '#FF0000'];
const White = 0, Ok = 1, Warn = 2, Err = 3;

// Елементи (порядок = меню Наземки)
const ITEMS = [
  { key: 'i_time', title: 'Час польоту', group: 'flight' },
  { key: 'i_mode', title: 'Режим польоту', group: 'flight' },
  { key: 'i_alt', title: 'Висота', group: 'flight', source: true },
  { key: 'i_gspd', title: 'Шляхова швидкість', group: 'flight', source: true },
  { key: 'i_trip', title: 'Пройдений шлях', group: 'flight', source: true },
  { key: 'i_home', title: 'Напрямок і відстань додому', group: 'flight', source: true },
  { key: 'i_msg', title: 'Повідомлення борту', group: 'flight' },
  { key: 'i_batpct', title: 'Заряд батареї, %', group: 'battery' },
  { key: 'i_cell', title: 'Напруга комірки', group: 'battery' },
  { key: 'i_bat', title: 'Напруга батареї', group: 'battery' },
  { key: 'i_curr', title: 'Струм', group: 'battery' },
  { key: 'i_mah', title: 'Витрачено, мА·год', group: 'battery' },
  { key: 'i_horizon', title: 'Штучний горизонт', group: 'horizon', overlay: true },
  { key: 'i_cross', title: 'Приціл у центрі', group: 'horizon', overlay: true },
  { key: 'sl_state', title: "Стан зв'язку тарілки", group: 'sl' },
  { key: 'sl_ping', title: 'Пінг до PoP', group: 'sl' },
  { key: 'sl_drop', title: 'Втрати пінгу, %', group: 'sl' },
  { key: 'sl_rate', title: 'Трафік вниз / вгору, Мбіт/с', group: 'sl' },
  { key: 'sl_obst', title: 'Перешкоди, %', group: 'sl' },
  { key: 'sl_power', title: 'Споживання, Вт', group: 'sl' },
  { key: 'sl_uptime', title: 'Час роботи тарілки', group: 'sl' },
  { key: 'sl_pos', title: 'Координати тарілки', group: 'sl' },
  { key: 'sl_speed', title: 'Швидкість за позицією', group: 'sl' },
];
const GROUPS = { flight: 'Політ', battery: 'Батарея', horizon: 'Горизонт і приціл', sl: 'Тарілка Starlink' };
const findItem = k => ITEMS.find(d => d.key === k);

// Розкладка профілю «Company» — з release/settings.json Наземки (OsdProfiles → Company, LayoutVersion 3)
const COMPANY_LAYOUT = {
  i_alt: [true, 0.925, 0.14998, 'mav'], i_bat: [true, 0.01818, 0.62572], i_batpct: [true, 0.925, 0.37494],
  i_cell: [true, 0.01818, 0.57573], i_cross: [true, 0.5, 0.5], i_curr: [true, 0.925, 0.60001], i_gspd: [true, 0.925, 0.24996, 'mav'],
  i_home: [true, 0.5, 0.75, 'mav'], i_horizon: [true, 0.5, 0.5], i_mah: [true, 0.925, 0.45], i_mode: [true, 0.075, 0.14998],
  i_msg: [true, 0.5, 0.7], i_time: [true, 0.5, 0.04999], i_trip: [true, 0.925, 0.29995, 'mav'],
  sl_drop: [false, 0.98125, 0.57497], sl_obst: [false, 0.98125, 0.625], sl_ping: [false, 0.98125, 0.20001], sl_pos: [false, 0.98125, 0.95],
  sl_power: [false, 0.98125, 0.8], sl_rate: [false, 0.98125, 0.575], sl_speed: [false, 0.01875, 0.625], sl_state: [false, 0.98125, 0.2],
  sl_uptime: [false, 0.98125, 0.85],
};
function defaultState(key) {
  const l = COMPANY_LAYOUT[key];
  return l ? { visible: l[0], x: l[1], y: l[2], source: l[3] || 'mav' } : { visible: false, x: 0.5, y: 0.5, source: 'mav' };
}
function newProfile(name) {
  const p = { name: name || 'Company', template: 'ardu', state: {}, raw: { FontPath: 'Fonts\\WS_INAV9_Ascent_1080p.png' } };
  for (const d of ITEMS) p.state[d.key] = defaultState(d.key);
  return p;
}
function profileToJson(p) {
  const raw = Object.assign({}, p.raw || {});
  raw.Name = p.name; raw.Template = p.template; raw.LayoutVersion = 3;
  const items = Object.assign({}, raw.Items || {});
  for (const d of ITEMS) {
    const s = p.state[d.key];
    items[d.key] = { Visible: !!s.visible, X: Math.round(s.x * 1e5) / 1e5, Y: Math.round(s.y * 1e5) / 1e5, Source: d.source ? s.source : null };
  }
  raw.Items = items;
  return raw;
}
// JSON профілю («OSD <назва>.json») або settings.json Наземки (OsdProfiles + OsdProfileActive) → профілі
function profilesFromJson(obj) {
  const list = [];
  const one = (src) => {
    if (!src || typeof src !== 'object' || !src.Items) return;
    const p = newProfile(String(src.Name || 'OSD').slice(0, 64));
    p.template = src.Template === 'inav' ? 'inav' : 'ardu';
    p.raw = Object.assign({}, src); delete p.raw.Items;
    const posOk = (src.LayoutVersion | 0) >= 3;
    for (const d of ITEMS) {
      const st = src.Items[d.key];
      if (!st) continue;
      p.state[d.key].visible = !!st.Visible;
      p.state[d.key].source = st.Source === 'sl' ? 'sl' : 'mav';
      if (posOk && typeof st.X === 'number' && typeof st.Y === 'number') {
        p.state[d.key].x = Math.max(0, Math.min(1, st.X));
        p.state[d.key].y = Math.max(0, Math.min(1, st.Y));
      }
    }
    list.push(p);
  };
  if (Array.isArray(obj.OsdProfiles)) { obj.OsdProfiles.forEach(one); return { list, active: obj.OsdProfileActive }; }
  one(obj);
  return { list, active: list[0] && list[0].name };
}

// ---- розкладка ----
function place(frac, total, size) {
  const pos = frac < 1 / 3 ? frac * total : frac > 2 / 3 ? frac * total - size : frac * total - size / 2;
  return Math.max(0, Math.min(pos, Math.max(0, total - size)));
}
function frac(pos, total, size) {
  if (total < 1) return 0.5;
  const c = (pos + size / 2) / total;
  return c < 1 / 3 ? pos / total : c > 2 / 3 ? (pos + size) / total : c;
}
function scaleFor(w, h) { return Math.max(0.3, Math.min(Math.min(w / 1280, h / 720), 3)); }
const BaseCellHeight = 36, CellAspect = 2 / 3, HorizonSize = 9;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function snapAxis(pos, size, total, cell, free) {
  const max = Math.max(0, total - size);
  pos = clamp(pos, 0, max);
  if (free) return { pos, guide: 0 };
  const center = pos + size / 2;
  if (Math.abs(center - total / 2) < cell) return { pos: clamp(total / 2 - size / 2, 0, max), guide: 2 };
  if (center < total / 3) {
    let s = Math.round(pos / cell) * cell;
    if (s < cell * 1.5) s = Math.min(cell, max);
    return { pos: clamp(s, 0, max), guide: s <= cell + 0.01 ? 1 : 0 };
  }
  if (center > total * 2 / 3) {
    let fe = Math.round((total - pos - size) / cell) * cell;
    if (fe < cell * 1.5) fe = Math.min(cell, max);
    return { pos: clamp(total - size - fe, 0, max), guide: fe <= cell + 0.01 ? 3 : 0 };
  }
  const c = total / 2 + Math.round((center - total / 2) / cell) * cell;
  return { pos: clamp(c - size / 2, 0, max), guide: 0 };
}
function collides(r, others) {
  const t = 0.5;
  const a = { x: r.x + t, y: r.y + t, w: Math.max(0, r.w - 2 * t), h: Math.max(0, r.h - 2 * t) };
  for (const o of others)
    if (a.x < o.x + o.w && o.x < a.x + a.w && a.y < o.y + o.h && o.y < a.y + a.h) return true;
  return false;
}
function findFree(r, others, w, h, cw, ch, radius) {
  const rx = radius > 0 ? radius : Math.ceil(w / cw), ry = radius > 0 ? radius : Math.ceil(h / ch);
  let best = null, bestD = Infinity;
  for (let dy = -ry; dy <= ry; ++dy) for (let dx = -rx; dx <= rx; ++dx) {
    if (!dx && !dy) continue;
    const d = dx * dx * 4 + dy * dy;
    if (d >= bestD) continue;
    const c = { x: clamp(r.x + dx * cw, 0, Math.max(0, w - r.w)), y: clamp(r.y + dy * ch, 0, Math.max(0, h - r.h)), w: r.w, h: r.h };
    if (!collides(c, others)) { best = c; bestD = d; }
  }
  return best;
}
function magnetX(left, top, size, others, cw, ch) {
  let best = cw * 0.6, res = NaN;
  for (const o of others) {
    const gap = Math.max(o.y - (top + size.h), top - (o.y + o.h));
    if (gap > ch * 2) continue;
    for (const cand of [o.x, o.x + o.w - size.w, o.x + o.w, o.x - size.w]) {
      const d = Math.abs(cand - left);
      if (d < best) { best = d; res = cand; }
    }
  }
  return res;
}
function magnetY(left, top, size, others, cw, ch) {
  let best = ch * 0.6, res = NaN;
  for (const o of others) {
    const gap = Math.max(o.x - (left + size.w), left - (o.x + o.w));
    if (gap > cw * 4) continue;
    for (const cand of [o.y, o.y + o.h - size.h, o.y + o.h, o.y - size.h]) {
      const d = Math.abs(cand - top);
      if (d < best) { best = d; res = cand; }
    }
  }
  return res;
}
function gridTicks(total, cell) {
  const l = [];
  if (total < 1 || cell < 1) return l;
  for (let v = 0; v < total / 3; v += cell) l.push(v);
  for (let v = total / 2; v <= total * 2 / 3; v += cell) l.push(v);
  for (let v = total / 2 - cell; v >= total / 3; v -= cell) l.push(v);
  for (let v = total; v > total * 2 / 3; v -= cell) l.push(v);
  return l;
}
function arrange(boxes, w, h, cw, ch, fixedKey, fixedRect) {
  const out = {};
  if (w < 1 || h < 1) return out;
  const placed = [];
  for (const b of boxes) if (b.key === fixedKey && fixedRect) { out[b.key] = { rect: fixedRect, displaced: false }; if (!b.overlay) placed.push(fixedRect); }
  for (const b of boxes) {
    if (b.key === fixedKey && fixedRect) continue;
    let r = { x: place(b.x, w, b.w), y: place(b.y, h, b.h), w: b.w, h: b.h };
    let moved = false;
    if (!b.overlay && collides(r, placed)) {
      const f = findFree(r, placed, w, h, cw, ch, 0);
      if (f) { r = f; moved = true; }
    }
    out[b.key] = { rect: r, displaced: moved };
    if (!b.overlay) placed.push(r);
  }
  return out;
}
function dragTarget(rawLeft, rawTop, size, overlay, others, w, h, cw, ch, free) {
  const maxX = Math.max(0, w - size.w), maxY = Math.max(0, h - size.h);
  rawLeft = clamp(rawLeft, 0, maxX); rawTop = clamp(rawTop, 0, maxY);
  const sx = snapAxis(rawLeft, size.w, w, cw, free), sy = snapAxis(rawTop, size.h, h, ch, free);
  let left = sx.pos, top = sy.pos, gx = sx.guide, gy = sy.guide;
  if (!free && !overlay) {
    const mx = magnetX(rawLeft, rawTop, size, others, cw, ch);
    if (fin(mx)) { left = clamp(mx, 0, maxX); gx = 0; }
    const my = magnetY(left, rawTop, size, others, cw, ch);
    if (fin(my)) { top = clamp(my, 0, maxY); gy = 0; }
  }
  let target = { x: left, y: top, w: size.w, h: size.h };
  if (!overlay && collides(target, others)) { target = findFree(target, others, w, h, cw, ch, 4); gx = gy = 0; }
  return { target, gx, gy };
}

// ---- геодезія ----
const R_EARTH = 6371000, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
function geoDistance(la1, lo1, la2, lo2) {
  const dLa = rad(la2 - la1), dLo = rad(lo2 - lo1);
  const a = Math.sin(dLa / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(dLo / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}
function geoBearing(la1, lo1, la2, lo2) {
  const y = Math.sin(rad(lo2 - lo1)) * Math.cos(rad(la2));
  const x = Math.cos(rad(la1)) * Math.sin(rad(la2)) - Math.sin(rad(la1)) * Math.cos(rad(la2)) * Math.cos(rad(lo2 - lo1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

// ---- кадр OSD (State::update без накопичення: усе потрібне приходить готовим із симуляції) ----
// inp: { alive, armed, flightS, modeText, altRel, groundSpeed(m/s), voltage, current, batteryPercent, consumedMah, roll, pitch,
//        lat, lon, homeLat, homeLon, heading, cells, tripM, message, messageAge(s), sl: {...} }
// ov: ручні значення { key: value } — підмінюють уже пораховане
function buildFrame(inp, profile, ov) {
  ov = ov || {};
  const f = { text: {}, color: {}, roll: NaN, pitch: NaN, messageFresh: false };
  const alive = inp.alive, nan = NaN;
  const has = k => ov[k] !== undefined && ov[k] !== null && ov[k] !== '';
  const ovn = (k, v) => has(k) ? parseFloat(ov[k]) : v;

  const flightS = Math.max(0, Math.floor(ovn('time', inp.flightS)));
  f.text.i_time = g(G.FlyMin) + String(Math.floor(flightS / 60)).padStart(3, ' ') + ':' + String(flightS % 60).padStart(2, '0');
  const modeText = has('mode') ? ov.mode : inp.modeText;
  f.text.i_mode = !alive ? '----' : profile.template === 'inav' ? inavMode(modeText) : arduMode(modeText);

  const altVal = ovn('alt', alive ? inp.altRel : nan);
  f.text.i_alt = (fin(altVal) ? num(Math.round(altVal), 0, 4) : '  --') + g(G.AltM);
  const gs = ovn('gspd', alive ? inp.groundSpeed * 3.6 : nan);
  f.text.i_gspd = GND_SPD + g(G.ArrowUp) + (fin(gs) ? num(Math.round(gs), 0, 3) : ' --') + g(G.Kmh);
  f.text.i_trip = g(G.Trip) + distance(ovn('trip', inp.tripM));
  const pct = ovn('batpct', alive ? inp.batteryPercent : nan);
  f.text.i_batpct = (fin(pct) ? num(Math.round(pct), 0, 3) : ' --') + '%';

  const volt = ovn('volt', alive ? inp.voltage : nan);
  const cells = inp.cells;
  let cell = cells > 0 && fin(volt) ? volt / cells : nan;
  cell = ovn('cell', cell);
  const bat = batteryIcon(cell);
  f.text.i_cell = bat + num(cell, 2, 3) + g(G.Volt);
  f.text.i_bat = bat + num(volt, 1, 3) + g(G.Volt);

  let home = g(G.Home) + ' ----' + g(G.Km);
  if (alive && fin(inp.lat) && fin(inp.homeLat)) {
    let dist = geoDistance(inp.lat, inp.lon, inp.homeLat, inp.homeLon);
    let rel = geoBearing(inp.lat, inp.lon, inp.homeLat, inp.homeLon) - (fin(inp.heading) ? inp.heading : 0);
    dist = ovn('homeDist', dist);
    rel = ovn('homeDir', rel);
    const idx = Math.round((((rel % 360) + 360) % 360) / 45);
    home = g(G.Home) + arrow(idx) + distance(dist);
  }
  f.text.i_home = home;
  f.text.i_curr = num(ovn('curr', alive ? inp.current : nan), 1, 4) + g(G.Amp);
  const mah = ovn('mah', alive ? inp.consumedMah : nan);
  f.text.i_mah = (fin(mah) ? num(Math.round(mah), 0, 4) : '  --') + g(G.Mah);

  f.roll = ovn('roll', alive ? inp.roll : nan);
  f.pitch = ovn('pitch', alive ? inp.pitch : nan);

  const msg = has('msg') ? ov.msg : inp.message;
  f.messageFresh = has('msg') ? true : (!!msg && inp.messageAge >= 0 && inp.messageAge < 10);
  f.text.i_msg = f.messageFresh ? ascii(stripSeverity(msg)).slice(0, 51) : 'MESSAGE';

  // Starlink
  const s = inp.sl || {};
  const set = (k, t, c) => { f.text[k] = t; if (c) f.color[k] = c; };
  const n = (v, d) => fin(v) ? v.toFixed(d) : '--';
  const slOn = has('sl_on') ? ov.sl_on !== '0' : s.connected;
  if (!slOn) {
    set('sl_state', 'SL OFF', Warn); set('sl_ping', 'SL PING --MS'); set('sl_drop', 'SL DROP --%'); set('sl_rate', 'SL --/--MB');
    set('sl_obst', 'SL OBST --%'); set('sl_power', 'SL PWR --W'); set('sl_uptime', 'SL UP --');
  } else {
    const ping = ovn('sl_ping', s.pingMs), drop = ovn('sl_drop', s.dropPct), obst = ovn('sl_obst', s.obstructionPct);
    const outage = has('sl_outage') ? ov.sl_outage : s.outage;
    if (outage) set('sl_state', 'SL ' + ascii(outage), Err);
    else set('sl_state', s.linked ? 'SL ONLINE' : 'SL NO LINK', s.linked ? Ok : Warn);
    set('sl_ping', `SL PING ${n(ping, 0)}MS`, !fin(ping) ? Err : ping < 60 ? 0 : ping < 150 ? Warn : Err);
    set('sl_drop', `SL DROP ${n(drop, 1)}%`, !fin(drop) || drop < 1 ? 0 : drop < 10 ? Warn : Err);
    set('sl_rate', `SL ${n(ovn('sl_down', s.downMbps), 1)}/${n(ovn('sl_up', s.upMbps), 1)}MB`);
    set('sl_obst', `SL OBST ${n(obst, 1)}%` + (s.nowObstructed ? ' NOW' : ''), s.nowObstructed ? Err : fin(obst) && obst > 1 ? Warn : 0);
    set('sl_power', `SL PWR ${n(ovn('sl_power', s.powerW), 0)}W`);
    const up = ovn('sl_uptime', s.uptimeS);
    if (fin(up)) { const u = Math.floor(up); set('sl_uptime', `SL UP ${Math.floor(u / 3600)}:${String(Math.floor(u % 3600 / 60)).padStart(2, '0')}:${String(u % 60).padStart(2, '0')}`); }
    else set('sl_uptime', 'SL UP --');
  }
  if (!fin(inp.lat)) { set('sl_pos', 'SL POS --'); set('sl_speed', 'SL SPD --KM/H'); }
  else {
    set('sl_pos', `SL ${inp.lat.toFixed(6)} ${inp.lon.toFixed(6)}`);
    set('sl_speed', `SL SPD ${n(ovn('gspd', inp.groundSpeed * 3.6), 0)}KM/H`);
  }
  return f;
}

// ---- малювання (OsdCanvas) ----
class OsdRenderer {
  constructor(img) {
    this.sheet = img;
    this.gh = img.height / 256;
    this.gw = Math.round(this.gh * 2 / 3);
    this.count = 256 * Math.floor(img.width / this.gw);
    this.tinted = [img];
    for (let c = 1; c < 4; ++c) {
      // аркуш одноколірний: кольоровий текст — білий гліф × колір (OsdCanvas::sheet)
      const cv = document.createElement('canvas');
      cv.width = img.width; cv.height = img.height;
      const x = cv.getContext('2d');
      x.drawImage(img, 0, 0);
      x.globalCompositeOperation = 'multiply';
      x.fillStyle = COLORS[c];
      x.fillRect(0, 0, cv.width, cv.height);
      x.globalCompositeOperation = 'destination-in';
      x.drawImage(img, 0, 0);
      this.tinted[c] = cv;
    }
    this.accent = '#CC660E';
  }
  cell(w, h) { const ch = Math.max(4, BaseCellHeight * scaleFor(w, h)); return { ch, cw: ch * CellAspect }; }
  drawGlyph(ctx, code, x, y, cw, ch, color) {
    if (code < 0 || code >= this.count) code = 63;
    ctx.drawImage(this.tinted[color || 0], Math.floor(code / 256) * this.gw, (code % 256) * this.gh, this.gw, this.gh, x, y, cw, ch);
  }
  drawGndSpd(ctx, x, y, cw, ch) {
    const s = ch / 36;
    ctx.save();
    ctx.font = `bold ${Math.max(4, Math.round(13.5 * s))}px Arial, Helvetica, sans-serif`;
    ctx.textBaseline = 'alphabetic';
    const px = Math.max(4, Math.round(13.5 * s));
    const asc = px * 0.905;     // ascent шрифту (QFontMetricsF::ascent), не гліфа
    ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1, 1.6 * s); ctx.strokeStyle = '#000'; ctx.fillStyle = '#74C884';
    for (const [t, top] of [['Gnd', 0.20], ['Spd', 0.50]]) {
      const tw = ctx.measureText(t).width;
      const tx = x + cw * 0.54 - tw / 2, ty = y + ch * top + asc * 0.9;
      ctx.strokeText(t, tx, ty); ctx.fillText(t, tx, ty);
    }
    ctx.restore();
  }
  drawText(ctx, text, x, y, cw, ch, color) {
    const lines = text.split('\n');
    lines.forEach((line, row) => {
      for (let i = 0; i < line.length; ++i) {
        const c = line.charCodeAt(i);
        if (c === 32) continue;
        const cx = x + i * cw, cy = y + row * ch;
        if (c === 0xE800) this.drawGndSpd(ctx, cx, cy, cw, ch);
        else if (c >= 0xE000 && c <= 0xE1FF) this.drawGlyph(ctx, c - 0xE000, cx, cy, cw, ch, color);
        else this.drawGlyph(ctx, c < 128 ? line[i].toUpperCase().charCodeAt(0) : 63, cx, cy, cw, ch, color);
      }
    });
  }
  itemText(key, f, edit) {
    if (key === 'i_msg' && !f.messageFresh) return edit ? 'MESSAGE' : '';
    const t = f.text[key] || '';
    return !t && edit ? '--' : t;
  }
  boxes(f, profile, cw, ch, edit) {
    const out = [];
    for (const d of ITEMS) {
      const st = profile.state[d.key];
      if (!st || !st.visible) continue;
      let w, h;
      if (d.key === 'i_horizon') { w = HorizonSize * cw; h = HorizonSize * ch; }
      else if (d.key === 'i_cross') { w = cw * 2; h = ch; }
      else {
        const t = this.itemText(d.key, f, edit);
        if (!t) continue;
        const lines = t.split('\n');
        w = Math.max(1, ...lines.map(l => l.length)) * cw; h = lines.length * ch;
      }
      out.push({ key: d.key, w, h, x: st.x, y: st.y, overlay: !!d.overlay });
    }
    return out;
  }
  layout(f, profile, w, h, edit, drag) {
    const { cw, ch } = this.cell(w, h);
    return arrange(this.boxes(f, profile, cw, ch, edit), w, h, cw, ch, drag && drag.key, drag && drag.rect);
  }
  draw(ctx, f, profile, w, h, opts) {
    opts = opts || {};
    const edit = !!opts.edit;
    const { cw, ch } = this.cell(w, h);
    const placed = opts.placed || this.layout(f, profile, w, h, edit, opts.drag);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    if (edit) {
      const xs = gridTicks(w, cw), ys = gridTicks(h, ch);
      for (const y of ys) for (const x of xs) {
        ctx.fillStyle = 'rgba(0,0,0,0.44)'; ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
        ctx.fillStyle = 'rgba(255,255,255,0.56)'; ctx.fillRect(x - 1, y - 1, 2, 2);
      }
      ctx.strokeStyle = 'rgba(204,102,14,0.38)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
      const line = (gd, cell, total) => gd === 1 ? cell : gd === 2 ? total / 2 : gd === 3 ? total - cell : -1;
      ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = this.accent; ctx.lineWidth = 1.5;
      const gx = line(opts.gx, cw, w), gy = line(opts.gy, ch, h);
      ctx.beginPath();
      if (gx >= 0) { ctx.moveTo(gx, 0); ctx.lineTo(gx, h); }
      if (gy >= 0) { ctx.moveTo(0, gy); ctx.lineTo(w, gy); }
      ctx.stroke(); ctx.restore();
    }
    for (const overlayPass of [true, false]) for (const d of ITEMS) {
      if (!!d.overlay !== overlayPass) continue;
      const p = placed[d.key];
      if (!p) continue;
      const b = p.rect;
      if (edit) {
        ctx.fillStyle = 'rgba(16,20,28,0.33)'; ctx.strokeStyle = d.key === opts.selected ? '#FFB060' : this.accent; ctx.lineWidth = d.key === opts.selected ? 2 : 1;
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(b.x - 0.5, b.y - 0.5, b.w + 1, b.h + 1, 2) : ctx.rect(b.x - 0.5, b.y - 0.5, b.w + 1, b.h + 1);
        ctx.fill(); ctx.stroke();
      }
      if (d.key === 'i_horizon') {
        if (!fin(f.roll) || !fin(f.pitch)) continue;
        const half = (HorizonSize / 2) | 0;
        for (let dx = -half; dx <= half; ++dx) {
          const c = ahiCell(dx, f.roll, f.pitch, CellAspect);
          if (c.dy < -half || c.dy > half) continue;
          this.drawGlyph(ctx, c.glyph, b.x + (half + dx) * cw, b.y + (half - c.dy) * ch, cw, ch, 0);
        }
      } else if (d.key === 'i_cross') {
        const s = ch / 36, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        const L = [[cx - 12 * s, cy, cx - 4 * s, cy], [cx + 4 * s, cy, cx + 12 * s, cy], [cx, cy - 10 * s, cx, cy - 5 * s], [cx, cy + 5 * s, cx, cy + 10 * s]];
        ctx.save(); ctx.lineCap = 'butt';
        for (const [col, lw] of [['rgba(0,0,0,0.33)', 3.5 * s], ['#EEEEEE', 2 * s]]) {
          ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
          for (const l of L) { ctx.moveTo(l[0], l[1]); ctx.lineTo(l[2], l[3]); }
          ctx.stroke();
        }
        ctx.restore();
      } else {
        this.drawText(ctx, this.itemText(d.key, f, edit), b.x, b.y, cw, ch, f.color[d.key] || 0);
      }
    }
    return placed;
  }
}

global.OSD = { G, num, distance, batteryIcon, arduMode, inavMode, ascii, ITEMS, GROUPS, findItem, defaultState, newProfile,
  profileToJson, profilesFromJson, place, frac, scaleFor, dragTarget, buildFrame, OsdRenderer, geoDistance, geoBearing,
  CellAspect, BaseCellHeight };
})(window);
