(function () {
'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const fin = Number.isFinite;
const STORE = 'company-osd-sim-v1';

// ---------- стан ----------
let P = SIM.defaults();
let profiles = [OSD.newProfile('Company')], activeProfile = 'Company';
let ov = {};                 // key → { value, from, to }
let showOsd = true, editMode = false;
let media = { kind: 'none', w: 1920, h: 1080, img: null, name: '' };
let clock = { t: 0, playing: false, last: 0, rate: 1 };     // t — секунди відео (медіа)
let markIn = NaN, markOut = NaN;
let sim = null, frame = null, sampleNow = null, placed = {};
let recorder = null;
let drag = null, selectedKey = null, guides = { gx: 0, gy: 0 };

const view = $('#view'), ctx = view.getContext('2d');
const video = $('#video');
const tl = $('#timeline'), tctx = tl.getContext('2d');
const profile = () => profiles.find(p => p.name === activeProfile) || profiles[0];

function toast(t, ms) { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('show'), ms || 2200); }

function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ P, ov, showOsd, activeProfile, profiles: profiles.map(OSD.profileToJson), markIn, markOut }));
  } catch (e) { /* сховище недоступне — нічого */ }
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (s) applyProject(s, true);
  } catch (e) { /* пошкоджене — типове */ }
}
function applyProject(s, quiet) {
  P = Object.assign(SIM.defaults(), s.P || {});
  ov = s.ov || {};
  if (typeof s.showOsd === 'boolean') showOsd = s.showOsd;
  if (Array.isArray(s.profiles) && s.profiles.length) {
    const r = OSD.profilesFromJson({ OsdProfiles: s.profiles, OsdProfileActive: s.activeProfile });
    if (r.list.length) { profiles = r.list; activeProfile = r.active || r.list[0].name; }
  }
  markIn = fin(s.markIn) ? s.markIn : NaN; markOut = fin(s.markOut) ? s.markOut : NaN;
  if (!quiet) toast('Проєкт відкрито');
}

// ---------- медіа ----------
// Таймлайн — увесь політ (ARM + посадка + 15 с); відео на фоні крутиться по колу
function duration() {
  return Math.max(10, (+P.armAt || 0) + (sim && fin(sim.summary.landedAt) ? sim.summary.landedAt : P.flightMin * 60) + 15);
}
const videoLen = () => media.kind === 'video' && fin(video.duration) && video.duration > 0.1 ? video.duration : NaN;
// Позиція у відео для часу таймлайну t; force — виставити навіть без великого розходження (після перемотування)
function syncVideo(force) {
  const vd = videoLen();
  if (!fin(vd)) return;
  const want = clock.t % vd;
  let diff = Math.abs(video.currentTime - want);
  diff = Math.min(diff, vd - diff);          // перехід через кінець кола — не розходження
  const fast = clock.playing && clock.rate > 16;
  if (force || fast || diff > 0.3 || !clock.playing) {
    if (Math.abs(video.currentTime - want) > 0.02) video.currentTime = want;
  }
}
function setCanvasSize(w, h) {
  // великі фото зменшуємо до 4K по довшій стороні
  const k = Math.min(1, 3840 / Math.max(w, h));
  w = Math.round(w * k); h = Math.round(h * k);
  if (view.width !== w || view.height !== h) { view.width = w; view.height = h; }
  media.w = w; media.h = h;
}
function openMedia(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  if (file.type.startsWith('image/')) {
    const img = new Image();
    img.onload = () => {
      video.pause(); video.removeAttribute('src'); video.load();
      media = { kind: 'image', img, name: file.name, w: img.naturalWidth, h: img.naturalHeight };
      setCanvasSize(img.naturalWidth, img.naturalHeight);
      clock.t = Math.min(clock.t, duration());
      resim(); toast('Фото: ' + file.name);
    };
    img.onerror = () => toast('Не вдалося відкрити фото');
    img.src = url;
  } else {
    video.src = url;
    video.onloadedmetadata = () => {
      media = { kind: 'video', img: null, name: file.name, w: video.videoWidth, h: video.videoHeight };
      setCanvasSize(video.videoWidth || 1920, video.videoHeight || 1080);
      video.loop = true; play(false); seek(0);
      resim(); toast(`Відео: ${file.name} · ${video.videoWidth}×${video.videoHeight} · ${fmtT(video.duration)} · по колу до кінця польоту`, 3500);
    };
    video.onerror = () => toast('Браузер не відкрив це відео (кодек?). Спробуйте MP4 H.264 / WebM.', 4000);
  }
}
function noMedia() {
  video.pause(); video.removeAttribute('src'); video.load();
  media = { kind: 'none', w: 1920, h: 1080, img: null, name: '' };
  setCanvasSize(1920, 1080); resim();
}

// ---------- час ----------
function getT() { return clock.t; }
function seek(t) {
  t = Math.max(0, Math.min(duration(), t));
  clock.t = t;
  syncVideo(true);
}
function play(on) {
  clock.playing = on;
  if (media.kind === 'video') {
    video.loop = true;
    video.playbackRate = Math.min(16, clock.rate);
    if (on && clock.t >= duration() - 0.05) seek(0);
    if (on && clock.rate <= 16) video.play().catch(() => {}); else video.pause();
  }
  clock.last = performance.now();
  $('#btnPlay').textContent = on ? '❚❚' : '▶';
}
function fmtT(s) {
  if (!fin(s)) return '--:--';
  const neg = s < 0; s = Math.abs(s);
  const m = Math.floor(s / 60), sec = s - m * 60;
  return (neg ? '−' : '') + String(m).padStart(2, '0') + ':' + sec.toFixed(1).padStart(4, '0');
}

// ---------- симуляція ----------
let resimTimer = 0;
function resim() {
  sim = SIM.simulate(P, media.kind === 'video' ? video.duration : NaN);
  renderSummary(); drawTimelineBase(); save();
}
function resimSoon() { clearTimeout(resimTimer); resimTimer = setTimeout(resim, 120); }

function renderSummary() {
  const s = sim.summary, d = sim.d;
  const f1 = (v, n = 1) => fin(v) ? v.toFixed(n) : '—';
  const rows = [
    ['Тяга на двигун у висінні', f1(s.hoverThrustG, 0) + ' г'],
    ['Оберти у висінні', f1(s.hoverRpm, 0) + ' об/хв'],
    ['Газ у висінні (на старті)', f1(s.hoverThrottle, 0) + ' %'],
    ['Потужність / струм у висінні', f1(s.hoverPowerW, 0) + ' Вт / ' + f1(s.hoverCurrentA) + ' А'],
    ['Струм на крейсерській', f1(s.cruiseCurrentA) + ' А'],
    ['Ефективність силової', f1(s.gPerW, 2) + ' г/Вт'],
    ['Енергія АКБ', f1(s.energyWh, 0) + ' Вт·год'],
    ['Час висіння до 15 % залишку', f1(s.hoverMinutes) + ' хв'],
    ['Макс. струм / C-rate', f1(s.maxCurrentA) + ' А / ' + f1(s.cRate, 2) + 'C'],
    ['Макс. газ за політ', f1(s.maxThrottle, 0) + ' %'],
    ['Дальність маршруту туди', fin(s.outDist) ? (s.outDist / 1000).toFixed(2) + ' км' : '—'],
    ['Фактичний час польоту', fin(s.landedAt) ? fmtT(s.landedAt) : '—'],
  ];
  let html = '<div class="kv">' + rows.map(r => `<span>${r[0]}</span><span>${r[1]}</span>`).join('') + '</div>';
  if (s.cantHover) html += '<div class="err">⚠ Не вистачає напруги: двигуни не дають потрібної тяги (газ &gt; 100 %). Збільште KV, S або зменште вагу.</div>';
  else if (s.maxThrottle > 85) html += '<div class="warn">⚠ Газ доходить до ' + f1(s.maxThrottle, 0) + ' % — мало запасу на маневр.</div>';
  if (fin(s.depletedAt)) html += `<div class="err">⚠ АКБ сідає нижче ${SIM.CHEM[P.chem].cutoff.toFixed(2)} В/комірку на ${fmtT(s.depletedAt)} польоту — раніше, ніж закінчиться заданий час.</div>`;
  if (s.hoverThrottle < 25) html += '<div class="warn">Газ у висінні нижче 25 % — пропелер або KV завеликі для такої ваги.</div>';
  if (s.cellsOsd !== s.cellsReal) html += `<div class="warn">OSD рахує банки як ⌈U/4,25⌉ = ${s.cellsOsd}S (насправді ${s.cellsReal}S) — напруга комірки на OSD буде така сама, як у справжньому польоті.</div>`;
  $('#summary').innerHTML = html;
  const a = d.auto;
  $('#autoVals').textContent = `Авто: Rm ${a.Rm.toFixed(3)} Ом · I0 ${a.I0.toFixed(2)} А · CdA ${a.CdA.toFixed(3)} м² · Ct ${a.ct.toFixed(3)} · Cp ${a.cp.toFixed(3)} · опір комірки ${a.Rcell.toFixed(2)} мОм`;
}

// ---------- ручні значення ----------
const OV_FIELDS = [
  ['time', 'Час польоту, с', 'i_time', s => s.flightS.toFixed(0)],
  ['mode', 'Режим (назва ArduPilot)', 'i_mode', s => s.modeText, 'text'],
  ['alt', 'Висота, м', 'i_alt', s => s.altRel.toFixed(1)],
  ['gspd', 'Швидкість, км/год', 'i_gspd', s => (s.groundSpeed * 3.6).toFixed(1)],
  ['trip', 'Пройдено, м', 'i_trip', s => s.tripM.toFixed(0)],
  ['homeDist', 'До дому, м', 'i_home', s => OSD.geoDistance(s.lat, s.lon, s.homeLat, s.homeLon).toFixed(0)],
  ['homeDir', 'Стрілка додому, ° від носа', 'i_home', s => (((OSD.geoBearing(s.lat, s.lon, s.homeLat, s.homeLon) - s.heading) % 360 + 360) % 360).toFixed(0)],
  ['batpct', 'Заряд, %', 'i_batpct', s => s.batteryPercent.toFixed(1)],
  ['volt', 'Напруга АКБ, В', 'i_bat', s => s.voltage.toFixed(2)],
  ['cell', 'Напруга комірки, В', 'i_cell', s => (s.voltage / s.cells).toFixed(2)],
  ['curr', 'Струм, А', 'i_curr', s => s.current.toFixed(1)],
  ['mah', 'Витрачено, мА·год', 'i_mah', s => s.consumedMah.toFixed(0)],
  ['roll', 'Крен, °', 'i_horizon', s => s.roll.toFixed(1)],
  ['pitch', 'Тангаж, °', 'i_horizon', s => s.pitch.toFixed(1)],
  ['msg', 'Повідомлення', 'i_msg', s => s.messageAge >= 0 && s.messageAge < 10 ? s.message : '', 'text'],
  ['sl_ping', 'SL пінг, мс', 'sl_ping', s => s.sl.pingMs.toFixed(0)],
  ['sl_drop', 'SL втрати, %', 'sl_drop', s => s.sl.dropPct.toFixed(1)],
  ['sl_down', 'SL вниз, Мбіт/с', 'sl_rate', s => s.sl.downMbps.toFixed(1)],
  ['sl_up', 'SL вгору, Мбіт/с', 'sl_rate', s => s.sl.upMbps.toFixed(1)],
  ['sl_obst', 'SL перешкоди, %', 'sl_obst', s => s.sl.obstructionPct.toFixed(1)],
  ['sl_power', 'SL споживання, Вт', 'sl_power', s => s.sl.powerW.toFixed(0)],
  ['sl_uptime', 'SL час роботи, с', 'sl_uptime', s => s.sl.uptimeS.toFixed(0)],
  ['sl_outage', 'SL збій (текст)', 'sl_state', s => '', 'text'],
];
function buildOvTable() {
  const t = $('#ovtable');
  t.innerHTML = '<tr><td></td><td class="sim muted">симуляція</td><td class="muted">своє</td><td class="muted rng">від / до, с</td></tr>' + OV_FIELDS.map(([k, label]) =>
    `<tr data-k="${k}"><td class="l">${label}</td><td class="sim" data-sim="${k}"></td>
     <td><input type="text" data-ov="${k}" placeholder="—"></td>
     <td class="rng"><input type="text" data-from="${k}" placeholder="від"> <input type="text" data-to="${k}" placeholder="до"></td></tr>`).join('');
  for (const [k] of OV_FIELDS) {
    const o = ov[k] || {};
    t.querySelector(`[data-ov="${k}"]`).value = o.value ?? '';
    t.querySelector(`[data-from="${k}"]`).value = o.from ?? '';
    t.querySelector(`[data-to="${k}"]`).value = o.to ?? '';
  }
  t.addEventListener('input', e => {
    const el = e.target, k = el.dataset.ov || el.dataset.from || el.dataset.to;
    if (!k) return;
    const o = ov[k] || (ov[k] = {});
    if (el.dataset.ov) o.value = el.value;
    if (el.dataset.from) o.from = el.value;
    if (el.dataset.to) o.to = el.value;
    if (!o.value && !o.from && !o.to) delete ov[k];
    save();
  });
}
function activeOverrides(t) {
  const out = {};
  for (const k in ov) {
    const o = ov[k];
    if (o.value === undefined || o.value === '') continue;
    const from = parseFloat(o.from), to = parseFloat(o.to);
    if (fin(from) && t < from) continue;
    if (fin(to) && t > to) continue;
    out[k] = o.value;
  }
  return out;
}
function updateOvSim() {
  if (!sampleNow || !$('#pane-values').classList.contains('active')) return;
  const act = activeOverrides(getT());
  for (const [k, , , fn] of OV_FIELDS) {
    const c = document.querySelector(`[data-sim="${k}"]`);
    let v = '';
    try { v = fn(sampleNow); } catch (e) { v = '—'; }
    if (c.textContent !== v) c.textContent = v;
    c.parentElement.classList.toggle('active', act[k] !== undefined);
  }
}
function focusOverride(itemKey) {
  const f = OV_FIELDS.find(x => x[2] === itemKey);
  if (!f) return;
  switchTab('values');
  const row = document.querySelector(`tr[data-k="${f[0]}"]`);
  row.scrollIntoView({ block: 'center' });
  row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 900);
  const inp = row.querySelector('[data-ov]');
  if (!inp.value) inp.placeholder = row.querySelector('.sim').textContent || '—';
  inp.focus();
}

// ---------- параметри ----------
function bindParams() {
  $$('.modes').forEach(sel => sel.innerHTML = SIM.MODES.map(m => `<option>${m}</option>`).join(''));
  for (const el of $$('[data-p]')) {
    const k = el.dataset.p;
    if (el.type === 'checkbox') {
      el.checked = P[k] !== false;
      el.addEventListener('change', () => { P[k] = el.checked; resimSoon(); });
      continue;
    }
    el.value = P[k];
    el.addEventListener('input', () => {
      const v = el.type === 'number' || el.tagName === 'SELECT' && /^\d/.test(el.value) ? parseFloat(el.value) : el.value;
      if (el.type === 'number' && !fin(v)) return;
      P[k] = v;
      resimSoon();
    });
  }
  renderEvents();
}
function refreshParamInputs() { for (const el of $$('[data-p]')) { if (el.type === 'checkbox') el.checked = P[el.dataset.p] !== false; else el.value = P[el.dataset.p]; } renderEvents(); }
function renderEvents() {
  const box = $('#events');
  box.innerHTML = (P.events || []).map((e, i) => `<div class="ev"><input type="number" step="0.1" data-et="${i}" value="${e.t}"><input type="text" data-ex="${i}" value="${(e.text || '').replace(/"/g, '&quot;')}"><button data-ed="${i}" class="icon">✕</button></div>`).join('');
}
$('#events').addEventListener('input', e => {
  const i = +(e.target.dataset.et ?? e.target.dataset.ex);
  if (!fin(i)) return;
  if (e.target.dataset.et !== undefined) P.events[i].t = parseFloat(e.target.value);
  else P.events[i].text = e.target.value;
  resimSoon();
});
$('#events').addEventListener('click', e => { const i = e.target.dataset.ed; if (i !== undefined) { P.events.splice(+i, 1); renderEvents(); resimSoon(); } });
const setPhases = v => { Object.assign(P, v); refreshParamInputs(); resim(); };
$('#btnOnlyCruise').onclick = () => setPhases({ phClimb: false, phCruise: true, phLoiter: false, phRtl: false, phLand: false });
$('#btnFullProfile').onclick = () => setPhases({ phClimb: true, phCruise: true, phLoiter: true, phRtl: true, phLand: true });
$('#btnAddEvent').onclick = () => { P.events.push({ t: 10, text: 'PreArm: Check fence' }); renderEvents(); resimSoon(); };
$('#btnEventHere').onclick = () => { P.events.push({ t: +(getT() - P.armAt).toFixed(1), text: 'GPS Glitch' }); renderEvents(); resimSoon(); };

// ---------- OSD: профілі й елементи ----------
function renderProfiles() {
  $('#profileSel').innerHTML = profiles.map(p => `<option ${p.name === activeProfile ? 'selected' : ''}>${p.name.replace(/</g, '&lt;')}</option>`).join('');
  $('#pTemplate').value = profile().template;
  const pr = profile();
  let html = '';
  for (const gk of Object.keys(OSD.GROUPS)) {
    html += `<div class="grp"><h3>${OSD.GROUPS[gk]}</h3>`;
    for (const d of OSD.ITEMS.filter(i => i.group === gk)) {
      const st = pr.state[d.key];
      html += `<div class="row"><label><input type="checkbox" data-vis="${d.key}" ${st.visible ? 'checked' : ''}>${d.title}</label>` +
        (d.source ? `<select data-src="${d.key}"><option value="mav" ${st.source !== 'sl' ? 'selected' : ''}>MAVLink</option><option value="sl" ${st.source === 'sl' ? 'selected' : ''}>Starlink</option></select>` : '') + '</div>';
    }
    html += '</div>';
  }
  $('#items').innerHTML = html;
}
$('#items').addEventListener('change', e => {
  const pr = profile();
  if (e.target.dataset.vis) pr.state[e.target.dataset.vis].visible = e.target.checked;
  if (e.target.dataset.src) pr.state[e.target.dataset.src].source = e.target.value;
  save();
});
$('#profileSel').onchange = e => { activeProfile = e.target.value; renderProfiles(); save(); };
$('#pTemplate').onchange = e => { profile().template = e.target.value; save(); };
$('#pReset').onclick = () => { const pr = profile(); for (const d of OSD.ITEMS) pr.state[d.key] = OSD.defaultState(d.key); renderProfiles(); save(); toast('Типове розташування «Company»'); };
const uniqueName = n => { let u = n, i = 2; while (profiles.some(p => p.name === u)) u = `${n} (${i++})`; return u; };
$('#pNew').onclick = () => {
  const n = (prompt('Назва нового профілю (копія поточного):', '') || '').trim().slice(0, 64);
  if (!n) return;
  if (profiles.some(p => p.name === n)) return toast('Така назва вже є');
  const cp = OSD.profilesFromJson(OSD.profileToJson(profile())).list[0]; cp.name = n;
  profiles.push(cp); activeProfile = n; renderProfiles(); save();
};
$('#pRename').onclick = () => {
  const n = (prompt('Нова назва профілю:', activeProfile) || '').trim().slice(0, 64);
  if (!n || n === activeProfile) return;
  if (profiles.some(p => p.name === n)) return toast('Така назва вже є');
  profile().name = n; activeProfile = n; renderProfiles(); save();
};
$('#pDelete').onclick = () => {
  if (profiles.length < 2) return toast('Останній профіль не видаляється');
  if (!confirm(`Видалити профіль «${activeProfile}»?`)) return;
  profiles = profiles.filter(p => p.name !== activeProfile); activeProfile = profiles[0].name; renderProfiles(); save();
};
$('#pExport').onclick = () => download(new Blob([JSON.stringify(OSD.profileToJson(profile()), null, 2)], { type: 'application/json' }),
  `OSD ${profile().name.replace(/[\\/:*?"<>|]/g, '_')}.json`);
$('#pImport').onclick = () => $('#fileProfile').click();
$('#fileProfile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const r = OSD.profilesFromJson(JSON.parse((await f.text()).replace(/^﻿/, '')));
    if (!r.list.length) return toast('У файлі немає профілю OSD');
    let last = '';
    for (const p of r.list) { p.name = uniqueName(p.name); profiles.push(p); if (!last || p.name.startsWith(r.active || '\0')) last = p.name; }
    activeProfile = last; renderProfiles(); save(); toast(`Додано профілів: ${r.list.length}`);
  } catch (err) { toast('Це не файл профілю OSD'); }
};

// ---------- редагування мишею ----------
function setEdit(on) {
  editMode = on;
  $('#btnEdit').classList.toggle('on', on); $('#btnEdit2').classList.toggle('on', on);
  $('#hint').hidden = !on;
  $('#hint').textContent = 'Редагування OSD: перетягуйте елементи · Shift — без сітки й магніту';
  view.style.cursor = '';
  if (!on) { drag = null; selectedKey = null; save(); }
}
$('#btnEdit').onclick = () => setEdit(!editMode);
$('#btnEdit2').onclick = () => setEdit(!editMode);
function canvasPoint(e) {
  const r = view.getBoundingClientRect();
  return { x: (e.clientX - r.left) * view.width / r.width, y: (e.clientY - r.top) * view.height / r.height };
}
function hitTest(p) {
  let overlayHit = null;
  for (const d of OSD.ITEMS) {
    const pl = placed[d.key];
    if (!pl) continue;
    const r = pl.rect;
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) { if (!d.overlay) return d.key; overlayHit = d.key; }
  }
  return overlayHit;
}
view.addEventListener('pointerdown', e => {
  if (!showOsd) return;
  const p = canvasPoint(e), key = hitTest(p);
  if (!editMode) return;      // клік без редагування — подія click нижче
  if (!key) return;
  const r = placed[key].rect;
  drag = { key, rect: Object.assign({}, r), off: { x: p.x - r.x, y: p.y - r.y } };
  selectedKey = key;
  view.setPointerCapture(e.pointerId);
});
view.addEventListener('pointermove', e => {
  const p = canvasPoint(e);
  if (!drag) { view.style.cursor = showOsd && hitTest(p) ? (editMode ? 'move' : 'pointer') : ''; return; }
  const w = view.width, h = view.height;
  const ch = Math.max(4, OSD.BaseCellHeight * OSD.scaleFor(w, h)), cw = ch * OSD.CellAspect;
  const def = OSD.findItem(drag.key);
  const others = OSD.ITEMS.filter(d => d.key !== drag.key && !d.overlay && placed[d.key]).map(d => placed[d.key].rect);
  const r = OSD.dragTarget(p.x - drag.off.x, p.y - drag.off.y, { w: drag.rect.w, h: drag.rect.h }, !!def.overlay, others, w, h, cw, ch, e.shiftKey);
  if (!r.target) return;
  drag.rect = r.target; guides = { gx: r.gx, gy: r.gy };
  const st = profile().state[drag.key];
  st.x = OSD.frac(r.target.x, w, r.target.w); st.y = OSD.frac(r.target.y, h, r.target.h);
});
view.addEventListener('click', e => {
  if (editMode || !showOsd) return;
  const key = hitTest(canvasPoint(e));
  if (key) focusOverride(key);
});
const endDrag = () => { if (drag) { drag = null; guides = { gx: 0, gy: 0 }; save(); } };
view.addEventListener('pointerup', endDrag);
view.addEventListener('pointercancel', endDrag);

// ---------- малювання ----------
let renderer = null;
const fontImg = new Image();
fontImg.onload = () => { renderer = new OSD.OsdRenderer(fontImg); };
fontImg.src = window.OSD_FONT;

let synth = null;
// Штучний фон — вид з камери дрона за поточними даними симуляції (s — SIM.sample)
function drawSynth(c, w, h, s, t, width) {
  if (!synth) synth = new SynthBG();
  const mLon = 111320 * Math.cos(P.homeLat * Math.PI / 180);
  synth.render(c, w, h, {
    x: (s.lon - P.homeLon) * mLon, y: (s.lat - P.homeLat) * 111320, z: s.altRel,
    // легке тремтіння камери в польоті (вібрації рами)
    hdg: s.heading, pitch: s.pitch + (+P.camTilt || 0) + (s.armed && s.altRel > 1 ? 0.12 * Math.sin(t * 41) + 0.08 * Math.sin(t * 67 + 1) : 0),
    roll: s.roll + (s.armed && s.altRel > 1 ? 0.1 * Math.sin(t * 53 + 2) + 0.06 * Math.sin(t * 89) : 0), time: t,
  }, { fov: +P.camFov || 90, width });
}
function drawBackground(c, w, h, hiRes) {
  if (media.kind === 'video' && video.readyState >= 2) c.drawImage(video, 0, 0, w, h);
  else if (media.kind === 'image' && media.img) c.drawImage(media.img, 0, 0, w, h);
  else if (sampleNow) drawSynth(c, w, h, sampleNow, getT(), hiRes ? Math.min(w, 1920) : (+P.bgRes || 800));
  else { c.fillStyle = '#5A7A9A'; c.fillRect(0, 0, w, h); }
}
function computeFrame(t) {
  const ts = t - (+P.armAt || 0);
  sampleNow = SIM.sample(sim, ts, P);
  const prof = profile();
  // джерело «Starlink» — ті самі симульовані координати (тарілка на борту)
  frame = OSD.buildFrame(sampleNow, prof, activeOverrides(t));
  return frame;
}
function render() {
  const t = getT();
  const w = view.width, h = view.height;
  if (sim) computeFrame(t);
  drawBackground(ctx, w, h, false);
  if (renderer && frame && showOsd) {
    placed = renderer.draw(ctx, frame, profile(), w, h, { edit: editMode && !recorder, drag, gx: guides.gx, gy: guides.gy, selected: selectedKey });
  }
}

// ---------- таймлайн ----------
let tlBase = null;
function tlSize() {
  const r = tl.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  const W = Math.max(100, Math.round(r.width * dpr)), H = Math.round(44 * dpr);
  if (tl.width !== W || tl.height !== H) { tl.width = W; tl.height = H; }
  return { W, H, dpr };
}
const PHASE_COL = ['#1A1F27', '#1E3A2A', '#1D2F4A', '#3A2F1A', '#3A1E2A', '#2C2140', '#1A1F27', '#2A3A3A'];
function drawTimelineBase() {
  if (!sim) return;
  const { W, H, dpr } = tlSize();
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const D = duration(), arm = +P.armAt || 0;
  const tx = t => t / D * W;
  // фази
  let start = 0, ph = -1;
  const n = sim.n;
  for (let i = 0; i <= n; ++i) {
    const p = i < n ? sim.phase[i] : -2;
    if (p !== ph) {
      if (ph >= 0) { x.fillStyle = PHASE_COL[ph]; x.fillRect(tx(sim.t0 + start * sim.dt + arm), 0, tx((i - start) * sim.dt) + 1, H); }
      ph = p; start = i;
    }
  }
  // повідомлення
  x.fillStyle = '#fff';
  for (const m of sim.messages) { const px = tx(m.t + arm); x.fillRect(px - 1, 0, 2 * dpr, 8 * dpr); }
  // кола відео
  const vd = videoLen();
  if (fin(vd) && vd < D) {
    x.fillStyle = 'rgba(255,255,255,.18)';
    for (let s = vd; s < D; s += vd) x.fillRect(tx(s), 0, Math.max(1, dpr), H);
  }
  // ARM
  x.fillStyle = '#FF5252'; x.fillRect(tx(arm) - dpr, 0, 2 * dpr, H);
  x.font = `${10 * dpr}px sans-serif`; x.fillText('ARM', tx(arm) + 3 * dpr, H - 4 * dpr);
  // шкала
  x.fillStyle = 'rgba(255,255,255,.35)';
  const stepS = [5, 10, 30, 60, 120, 300, 600, 1200].find(s => D / s < 14) || 1800;
  for (let s = 0; s <= D; s += stepS) { x.fillRect(tx(s), 0, 1, 5 * dpr); x.fillText(fmtT(s).replace('.0', ''), tx(s) + 2 * dpr, 16 * dpr); }
  tlBase = c;
  $('#phaseLegend').innerHTML = [1, 2, 3, 4, 5, 7].map(i => `<span style="margin-right:10px"><i style="background:${PHASE_COL[i]};height:8px;width:12px"></i>${SIM.PHASES[i]}</span>`).join('');
}
function drawTimeline() {
  const { W, H, dpr } = tlSize();
  if (!tlBase || tlBase.width !== W) drawTimelineBase();
  tctx.clearRect(0, 0, W, H);
  if (tlBase) tctx.drawImage(tlBase, 0, 0);
  const D = duration(), tx = t => t / D * W;
  if (fin(markIn) || fin(markOut)) {
    const a = fin(markIn) ? markIn : 0, b = fin(markOut) ? markOut : D;
    tctx.fillStyle = 'rgba(204,102,14,.16)'; tctx.fillRect(tx(a), 0, tx(b) - tx(a), H);
    tctx.fillStyle = '#CC660E'; tctx.fillRect(tx(a) - dpr, 0, 2 * dpr, H); tctx.fillRect(tx(b) - dpr, 0, 2 * dpr, H);
  }
  const t = getT();
  tctx.fillStyle = '#fff'; tctx.fillRect(tx(t) - dpr, 0, 2 * dpr, H);
  tctx.beginPath(); tctx.moveTo(tx(t) - 5 * dpr, 0); tctx.lineTo(tx(t) + 5 * dpr, 0); tctx.lineTo(tx(t), 7 * dpr); tctx.fill();
}
function tlSeek(e) { const r = tl.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * duration()); }
let tlDown = false;
tl.addEventListener('pointerdown', e => { tlDown = true; tl.setPointerCapture(e.pointerId); tlSeek(e); });
tl.addEventListener('pointermove', e => { if (tlDown) tlSeek(e); });
tl.addEventListener('pointerup', () => { tlDown = false; });
window.addEventListener('resize', () => { tlBase = null; });

// ---------- цикл ----------
function loop(now) {
  if (clock.playing) {
    clock.t += (now - clock.last) / 1000 * clock.rate;
    if (clock.t >= duration()) { clock.t = duration(); if (!recorder) play(false); }
  }
  syncVideo(false);
  clock.last = now;
  render();
  drawTimeline();
  const t = getT(), ts = t - (+P.armAt || 0);
  const ph = !sampleNow ? '' : sampleNow.phase === 0 && P.phClimb === false ? 'До старту' : SIM.PHASES[sampleNow.phase];
  $('#timeText').innerHTML = `<b>${fmtT(t)}</b> / ${fmtT(duration())} · від старту ${fmtT(ts)} · ${ph}`;
  if (recorder && t >= recorder.end - 0.02) stopRecording();
  updateOvSim();
  requestAnimationFrame(loop);
}

// ---------- експорт ----------
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function baseName() { return (media.name || 'osd').replace(/\.[^.]+$/, '') + '_' + fmtT(getT()).replace(/[:.−]/g, '-'); }
function exportPng(osdOnly, toClipboard) {
  // скрін у роздільності кадру (відео / фото), без сітки й рамок редагування
  const c = document.createElement('canvas'); c.width = view.width; c.height = view.height;
  const x = c.getContext('2d');
  computeFrame(getT());
  if (!osdOnly) drawBackground(x, c.width, c.height, true);
  if (renderer && (showOsd || osdOnly)) renderer.draw(x, frame, profile(), c.width, c.height, {});
  c.toBlob(b => {
    if (toClipboard) {
      if (navigator.clipboard && window.ClipboardItem)
        navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).then(() => toast('Скрін скопійовано в буфер'), () => toast('Браузер не дав доступ до буфера'));
      else toast('Браузер не вміє копіювати картинки');
      return;
    }
    download(b, baseName() + (osdOnly ? '_osd' : '') + '.png');
    toast(`Скрін збережено · ${c.width}×${c.height}`);
  }, 'image/png');
}
function exportCsv() {
  const rows = ['video_s,flight_s,armed,phase,mode,alt_m,gspd_kmh,trip_m,volt_v,cell_v,curr_a,pct,mah,roll_deg,pitch_deg,heading_deg,lat,lon,rpm,throttle_pct,power_w'];
  const arm = +P.armAt || 0, D = duration();
  for (let i = 0; i < sim.n; i += 5) {
    const ts = sim.t0 + i * sim.dt, tv = ts + arm;
    if (tv < 0 || tv > D) continue;
    const s = SIM.sample(sim, ts, P);
    rows.push([tv.toFixed(1), s.flightS.toFixed(1), s.armed ? 1 : 0, SIM.PHASES[s.phase], s.modeText, s.altRel.toFixed(1), (s.groundSpeed * 3.6).toFixed(1),
      s.tripM.toFixed(0), s.voltage.toFixed(2), (s.voltage / sim.S).toFixed(3), s.current.toFixed(2), s.batteryPercent.toFixed(1), s.consumedMah.toFixed(0),
      s.roll.toFixed(1), s.pitch.toFixed(1), s.heading.toFixed(0), s.lat.toFixed(7), s.lon.toFixed(7), s.rpm.toFixed(0), s.thr.toFixed(1), s.pw.toFixed(0)].join(','));
  }
  download(new Blob([rows.join('\n')], { type: 'text/csv' }), (media.name || 'flight').replace(/\.[^.]+$/, '') + '_telemetry.csv');
}
function startRecording() {
  if (!view.captureStream || !window.MediaRecorder) return toast('Браузер не вміє записувати канвас — потрібен Chrome / Edge / Firefox', 4000);
  const D = duration();
  const a = fin(markIn) ? markIn : 0, b = fin(markOut) ? markOut : D;
  if (b - a < 0.5) return toast('Задайте маркери «Від» і «До»');
  const types = ['video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const type = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
  setEdit(false);
  const stream = view.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: Math.round(view.width * view.height * 30 * 0.18) });
  const chunks = [];
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    download(new Blob(chunks, { type: type || 'video/webm' }), (media.name || 'osd').replace(/\.[^.]+$/, '') + '_OSD.' + ext);
    toast('Відео з OSD збережено (' + ext.toUpperCase() + ')', 3000);
  };
  clock.rate = 1; $('#rate').value = '1';
  seek(a);
  const go = () => { recorder = { rec, end: b }; rec.start(250); play(true); $('#rec').classList.add('show'); $('#btnRec').classList.add('on'); };
  if (media.kind === 'video' && video.seeking) video.addEventListener('seeked', go, { once: true }); else go();
}
function stopRecording() {
  if (!recorder) return;
  const r = recorder; recorder = null;
  play(false); r.rec.stop(); $('#rec').classList.remove('show'); $('#btnRec').classList.remove('on');
}

// ---------- меню, кнопки, клавіші ----------
function switchTab(name) {
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + name));
}
$$('.tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
$$('.menu').forEach(m => {
  m.firstElementChild.onclick = e => { e.stopPropagation(); $$('.menu').forEach(o => o !== m && o.classList.remove('open')); m.classList.toggle('open'); };
});
document.addEventListener('click', () => $$('.menu').forEach(m => m.classList.remove('open')));
$('#menuExport .dd').onclick = e => {
  const a = e.target.dataset.act;
  if (a === 'png') exportPng(false);
  if (a === 'pngOsd') exportPng(true);
  if (a === 'copy') exportPng(false, true);
  if (a === 'video') { if (recorder) stopRecording(); else startRecording(); }
  if (a === 'csv') exportCsv();
};
$('#menuProject .dd').onclick = e => {
  const a = e.target.dataset.act;
  if (a === 'saveProject') download(new Blob([JSON.stringify({ app: 'company-osd-sim', version: 1, P, ov, showOsd, activeProfile,
    profiles: profiles.map(OSD.profileToJson), markIn, markOut }, null, 2)], { type: 'application/json' }), 'OSD project.json');
  if (a === 'loadProject') $('#fileProject').click();
  if (a === 'resetAll' && confirm('Скинути параметри, ручні значення й профілі OSD до типових?')) {
    P = SIM.defaults(); ov = {}; profiles = [OSD.newProfile('Company')]; activeProfile = 'Company'; markIn = markOut = NaN;
    refreshParamInputs(); buildOvTable(); renderProfiles(); resim();
  }
};
$('#fileProject').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const s = JSON.parse(await f.text());
    if (s.app !== 'company-osd-sim') {
      const r = OSD.profilesFromJson(s);       // може, це файл профілю OSD
      if (r.list.length) { r.list.forEach(p => { p.name = uniqueName(p.name); profiles.push(p); }); activeProfile = r.list[0].name; renderProfiles(); save(); return toast('Це профіль OSD — додано'); }
      return toast('Це не файл проєкту');
    }
    applyProject(s); refreshParamInputs(); buildOvTable(); renderProfiles(); resim();
  } catch (err) { toast('Не вдалося прочитати файл'); }
};
$('#btnMedia').onclick = () => $('#fileMedia').click();
$('#fileMedia').onchange = e => { openMedia(e.target.files[0]); e.target.value = ''; };
$('#btnNoMedia').onclick = noMedia;
$('#btnOsd').onclick = () => { showOsd = !showOsd; $('#btnOsd').classList.toggle('on', showOsd); save(); };
$('#btnPlay').onclick = () => play(!clock.playing);
$('#btnStart').onclick = () => seek(0);
$('#btnBack').onclick = () => seek(getT() - 1);
$('#btnFwd').onclick = () => seek(getT() + 1);
$('#rate').onchange = e => { clock.rate = parseFloat(e.target.value); if (media.kind === 'video') play(clock.playing); };
$('#btnArmHere').onclick = () => { P.armAt = +getT().toFixed(2); refreshParamInputs(); resim(); toast('ARM = ' + fmtT(P.armAt)); };
$('#btnShot').onclick = () => exportPng(false);
$('#btnRec').onclick = () => { if (recorder) stopRecording(); else startRecording(); };
$('#btnInHere').onclick = () => { markIn = getT(); if (fin(markOut) && markOut <= markIn) markOut = NaN; save(); };
$('#btnOutHere').onclick = () => { markOut = getT(); if (fin(markIn) && markIn >= markOut) markIn = NaN; save(); };
$('#btnClearOv').onclick = () => { ov = {}; buildOvTable(); save(); };
document.addEventListener('keydown', e => {
  if (e.target.matches('input, select, textarea')) return;
  const fps = 1 / 30;
  if (e.code === 'Space') { e.preventDefault(); play(!clock.playing); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); seek(getT() - (e.shiftKey ? 1 : fps)); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); seek(getT() + (e.shiftKey ? 1 : fps)); }
  else if (e.code === 'Home') seek(0);
  else if (e.code === 'End') seek(duration());
  else if (e.code === 'KeyE') setEdit(!editMode);
  else if (e.code === 'Escape' && recorder) stopRecording();
  else if (e.code === 'KeyS' && !e.ctrlKey && !e.metaKey) exportPng(false);
});
// перетягування файла на сцену
const stage = $('#stage');
['dragenter', 'dragover'].forEach(ev => stage.addEventListener(ev, e => { e.preventDefault(); stage.classList.add('dragover'); }));
['dragleave', 'drop'].forEach(ev => stage.addEventListener(ev, e => { e.preventDefault(); stage.classList.remove('dragover'); }));
stage.addEventListener('drop', e => {
  const f = e.dataTransfer.files[0];
  if (!f) return;
  if (/\.json$/i.test(f.name)) { const dt = new DataTransfer(); dt.items.add(f); $('#fileProject').files = dt.files; $('#fileProject').onchange({ target: $('#fileProject') }); }
  else openMedia(f);
});

// ---------- старт ----------
load();
$('#btnOsd').classList.toggle('on', showOsd);
bindParams(); buildOvTable(); renderProfiles();
setCanvasSize(1920, 1080);
resim();
requestAnimationFrame(loop);
window.__osd = { get P() { return P; }, get sim() { return sim; }, seek, get frame() { return frame; }, profile, play };
})();
