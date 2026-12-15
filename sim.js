// Симуляція польоту мультикоптера: пропелер (теорія імпульсу + коефіцієнти Ct/Cp), BLDC-двигун (KV, Rm, I0), АКБ (OCV(SoC) + внутрішній опір),
// профіль польоту (набір висоти → маршрут → зависання → RTL → посадка). Крок 0,1 с; результат — масиви 10 Гц.
(function (global) {
'use strict';
const g0 = 9.80665, RHO = 1.225;
const fin = Number.isFinite;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// OCV однієї комірки при SoC 0, 10 … 100 %
const CHEM = {
  lipo:  { name: 'LiPo 4,20 В',   full: 4.20, cutoff: 3.30, rAh: 50, ocv: [3.27, 3.69, 3.73, 3.77, 3.80, 3.84, 3.87, 3.95, 4.02, 4.11, 4.20] },
  lihv:  { name: 'LiHV 4,35 В',   full: 4.35, cutoff: 3.30, rAh: 50, ocv: [3.30, 3.72, 3.77, 3.82, 3.86, 3.91, 3.96, 4.05, 4.13, 4.24, 4.35] },
  liion: { name: 'Li-ion 4,20 В', full: 4.20, cutoff: 2.90, rAh: 90, ocv: [2.80, 3.30, 3.42, 3.50, 3.58, 3.65, 3.73, 3.82, 3.92, 4.05, 4.20] },
};
function ocvCell(chem, soc) {
  const t = CHEM[chem].ocv, x = clamp(soc, 0, 1) * 10, i = Math.min(9, Math.floor(x));
  return t[i] + (t[i + 1] - t[i]) * (x - i);
}

function parseProp(s) {
  const m = String(s || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*[x×*хX]\s*(\d+(?:\.\d+)?)(?:\s*[x×*хX]\s*(\d+))?/);
  if (m) return { d: +m[1], p: +m[2], b: m[3] ? +m[3] : 2 };
  const m4 = String(s || '').match(/^(\d{2})(\d{2})(?:\D+(\d))?/);      // «1708x3» / «1708»
  if (m4) return { d: +m4[1], p: +m4[2] / 10 > 3 ? +m4[2] / 10 : +m4[2], b: m4[3] ? +m4[3] : 2 };
  return null;
}
function parseMotor(s) {
  const m = String(s || '').match(/(\d{2})(\d{2})/);
  return m ? { d: +m[1], h: +m[2] } : null;
}

// Похідні параметри (те, що «авто» в розширених налаштуваннях)
function derive(P) {
  const prop = parseProp(P.prop) || { d: 17, p: 8, b: 3 };
  const mot = parseMotor(P.motor) || { d: 53, h: 15 };
  const D = prop.d * 0.0254, pr = prop.p / prop.d, B = prop.b;
  const ct = (0.0325 + 0.17 * pr) * Math.pow(B / 2, 0.5);
  const cp = (0.012 + 0.075 * Math.pow(pr, 1.6)) * Math.pow(B / 2, 0.75);
  const vol = Math.PI * (mot.d / 2) ** 2 * mot.h;                     // мм³ статора
  const KV = Math.max(10, +P.kv || 400);
  const autoRm = 0.06 * Math.pow(400 / KV, 1.3) * Math.pow(33092 / vol, 0.5);
  const autoI0 = 1.0 * Math.pow(vol / 33092, 0.6) * Math.pow(KV / 400, 0.5);
  const autoCdA = 0.015 * Math.pow(Math.max(0.1, +P.mass), 2 / 3);
  const chem = CHEM[P.chem] || CHEM.lipo;
  const autoRcell = chem.rAh / Math.max(0.1, P.capacity / 1000);       // мОм на «комірку» пакета (паралельні вже враховано ємністю)
  return {
    prop, mot, D, pr, B, ct: P.ct > 0 ? +P.ct : ct, cp: P.cp > 0 ? +P.cp : cp, KV,
    Rm: P.rm > 0 ? +P.rm : autoRm, I0: P.i0 > 0 ? +P.i0 : autoI0, CdA: P.cda > 0 ? +P.cda : autoCdA,
    Rcell: (P.rcell > 0 ? +P.rcell : autoRcell) / 1000,
    auto: { ct, cp, Rm: autoRm, I0: autoI0, CdA: autoCdA, Rcell: autoRcell },
    chem,
  };
}

// Потужність і струм двигунів для сумарної тяги T (Н) при повітряній швидкості v (м/с)
function motorState(P, d, T, v) {
  const N = P.motors, Tm = Math.max(0, T / N);
  const D = d.D, A = Math.PI * D * D / 4;
  const n0 = Math.sqrt(Tm / (d.ct * RHO * D ** 4));                    // об/с при статиці
  const Pst = d.cp * RHO * n0 ** 3 * D ** 5;
  const vh = Math.sqrt(Tm / (2 * RHO * A));
  // індукована потужність у горизонтальному польоті (Глауерт), профільна росте з μ², паразитна — окремо
  const fInd = vh > 0 ? Math.sqrt(Math.max(0, -v * v / 2 + Math.sqrt(v ** 4 / 4 + vh ** 4))) / vh : 1;
  const mu = n0 > 0 ? v / (Math.PI * n0 * D) : 0;
  const FM = 0.7;
  const drag = 0.5 * RHO * d.CdA * v * v;
  const Pm = Pst * (FM * fInd + (1 - FM) * (1 + 3 * mu * mu)) + drag * v / N / 0.8;
  const n = Pm > 0 ? Math.cbrt(Pm / (d.cp * RHO * D ** 5)) : 0;
  const rpm = n * 60;
  const Q = n > 0 ? Pm / (2 * Math.PI * n) : 0;
  const Kt = 60 / (2 * Math.PI * d.KV);
  const Im = Q / Kt + d.I0;
  const Vm = rpm / d.KV + Im * d.Rm;
  return { Tm, rpm, Pmech: Pm * N, Im, Vm, Pelec: Vm * Im * N, drag };
}

// Детермінований «шум» — сума синусів (турбулентність, пінг тощо)
function noiseFn(seed) {
  const r = [];
  let s = seed * 9301 + 49297;
  for (let i = 0; i < 12; ++i) { s = (s * 9301 + 49297) % 233280; r.push(s / 233280); }
  return (t, f) => {
    let v = 0;
    for (let i = 0; i < 4; ++i) v += Math.sin(t * f * (0.7 + i * 0.83) * (1 + r[i]) + r[i + 4] * 6.283) / (i + 1);
    return v / 2.08;
  };
}

const MODES = ['STABILIZE', 'ALT_HOLD', 'LOITER', 'POSHOLD', 'AUTO', 'GUIDED', 'RTL', 'SMART_RTL', 'LAND', 'CIRCLE', 'BRAKE', 'ACRO', 'SPORT'];

function hash01(n, seed) {
  let h = (Math.imul(n | 0, 374761393) + Math.imul((seed | 0) + 1, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function phasesOn(P) {
  return { 1: P.phClimb !== false, 2: P.phCruise !== false, 3: P.phLoiter !== false, 4: P.phRtl !== false, 5: P.phLand !== false };
}

function defaults() {
  return {
    // АКБ
    chem: 'liion', cells: 12, capacity: 30000, rcell: 0,
    // рама
    mass: 18, motors: 4, motor: '5315', kv: 320, prop: '17x8x3', escEff: 0.95,
    // навантаження
    slPower: 35, auxPower: 15,
    // розширені (0 — авто)
    rm: 0, i0: 0, cda: 0, ct: 0, cp: 0,
    // політ
    flightMin: 25, armAt: 5, alt: 120, speed: 60, course: 45, loiterPct: 15, climb: 3, descent: 1.5, accel: 2.0, turb: 0.4,
    modeClimb: 'ALT_HOLD', modeCruise: 'AUTO', modeLoiter: 'CIRCLE', modeRtl: 'RTL', modeLand: 'LAND',
    turnDeg: 40, legKm: 1.5, loiterR: 150, climbFwd: true,
    camFov: 90, camTilt: -10, bgRes: 800,
    phClimb: true, phCruise: true, phLoiter: true, phRtl: true, phLand: true, startPct: 100, startTimer: 0,
    homeLat: 48.4647, homeLon: 35.0462, lowCell: 0, seed: 7,
    events: [],          // [{ t: секунд від ARM, text }]
  };
}

// Головна функція: повертає масиви 10 Гц від t0 (= −armAt) до t1
function simulate(P, mediaDuration) {
  const d = derive(P);
  const dt = 0.1, chem = d.chem;
  const S = Math.max(1, P.cells | 0), capAh = Math.max(0.1, P.capacity / 1000);
  const T = Math.max(30, P.flightMin * 60);
  const vc = Math.max(0.5, P.speed / 3.6), alt = Math.max(2, +P.alt);
  // етапи: 1 зліт і набір, 2 маршрут, 3 зависання, 4 повернення, 5 посадка; вимкнені пропускаються
  const on = phasesOn(P);
  const order = [1, 2, 3, 4, 5].filter(k => on[k]);
  const nextPhase = p => { for (const k of order) if (k > p) return k; return 7; };     // 7 — далі нічого: летить як летів
  const tClimb = on[1] ? alt / Math.max(0.3, P.climb) : 0, tDesc = on[5] ? alt / Math.max(0.2, P.descent) : 0;
  const rest = Math.max(0, T - tClimb - tDesc);
  const legs = on[2] ? (on[4] ? 2 : 1) : 0;
  const tLoiter = on[3] ? (legs ? rest * clamp(P.loiterPct, 0, 100) / 100 : rest) : 0;
  // розгін/гальмування з'їдає частину часу: рахуємо «відстань туди» так, щоб RTL уклався в той самий час
  const tOut = legs ? Math.max(0, (rest - tLoiter) / legs) : 0;
  const outLast = on[2] && nextPhase(2) === 7, loiterLast = on[3] && nextPhase(3) === 7;
  // маршрут: відрізки legM з курсом course ± turn (випадково, але відтворювано за seed)
  const legM = Math.max(100, (+P.legKm || 1.5) * 1000), turn = clamp(+P.turnDeg || 0, 0, 170);
  const legH = [], legS = [[0, 0]];
  const legDir = k => {
    while (legH.length <= k) {
      const n = legH.length;
      const hd = (P.course + (n === 0 ? 0 : (hash01(n, P.seed) * 2 - 1) * turn)) * Math.PI / 180;
      legH.push([Math.sin(hd), Math.cos(hd)]);
      const st = legS[n];
      legS.push([st[0] + legH[n][0] * legM, st[1] + legH[n][1] * legM]);
    }
    return legH[k];
  };
  const pathPoint = sAlong => {
    const k = Math.max(0, Math.floor(sAlong / legM)), u = legDir(k), st = legS[k], l = sAlong - k * legM;
    return [st[0] + u[0] * l, st[1] + u[1] * l];
  };
  // набір висоти в русі: скільки пролетить, поки набирає висоту
  const climbFwd = on[1] && on[2] && P.climbFwd !== false;
  const Dc = climbFwd ? vc * Math.max(0, tClimb - 10 / Math.max(0.3, P.climb) - vc / (2 * Math.max(0.3, P.accel))) : 0;
  // відстань по маршруту «туди» так, щоб політ туди + коло + повернення навпростець уклались у заданий час
  let outDist = Infinity;
  if (!outLast) {
    const budget = rest - tLoiter, over = vc / Math.max(0.3, P.accel);
    if (legs === 1) outDist = Math.max(0, Dc + vc * (budget - over / 2));
    else {
      let lo = 0, hi = vc * Math.max(1, budget) + Dc;
      for (let it = 0; it < 40; ++it) {
        const mid = (lo + hi) / 2, p = pathPoint(mid);
        const tt = (Math.max(0, mid - Dc) + Math.hypot(p[0], p[1])) / vc + over;
        if (tt > budget) hi = mid; else lo = mid;
      }
      outDist = lo;
    }
  }
  let legK = 0, along = 0, orbitC = null;
  const loiterR = Math.max(0, +P.loiterR || 0);
  const t0 = -Math.max(0, +P.armAt || 0);
  const t1 = Math.max(T * 1.25 + 60, fin(mediaDuration) ? mediaDuration + t0 : 0) + 5;
  const nS = Math.ceil((t1 - t0) / dt) + 1;
  const F = k => new Float32Array(nS);
  const out = { t0, dt, n: nS, T, d, S, keys: ['alt', 'gs', 'volt', 'curr', 'pct', 'mah', 'roll', 'pitch', 'hdg', 'lat', 'lon', 'trip', 'rpm', 'thr', 'pw'] };
  for (const k of out.keys) out[k] = F();
  out.armed = new Uint8Array(nS); out.phase = new Uint8Array(nS); out.flightS = new Float32Array(nS);
  out.vmax = new Float32Array(nS);
  out.messages = [];       // { t, text }
  const nz = [noiseFn(P.seed), noiseFn(P.seed + 1), noiseFn(P.seed + 2), noiseFn(P.seed + 3)];
  const mass = Math.max(0.1, +P.mass);
  const mPerDegLat = 111320, mPerDegLon = 111320 * Math.cos(P.homeLat * Math.PI / 180);

  const soc0 = clamp((P.startPct ?? 100) / 100, 0.01, 1);
  let soc = soc0, mah = P.capacity * (1 - soc0), x = 0, y = 0, z = 0, vx = 0, vy = 0, vz = 0, hdg = P.course, trip = 0,
      flightS = Math.max(0, +P.startTimer || 0);
  let phase = 0;           // 0 — на землі до ARM, 1 набір, 2 туди, 3 зависання, 4 RTL, 5 посадка, 6 приземлився
  let phaseT = 0, vmax = soc0 < 1 || !on[1] ? ocvCell(P.chem, 1) * S : 0, lowSent = false, critSent = false, depletedAt = NaN, cantHover = false, maxThr = 0, maxI = 0;
  let hoverI = NaN, hoverThr = NaN, hoverRpm = NaN, hoverPw = NaN, cruiseI = NaN;
  let prevAx = 0, prevAy = 0, landedAt = NaN;
  const lowCell = P.lowCell > 0 ? +P.lowCell : chem.cutoff + 0.2;
  const courseRad = P.course * Math.PI / 180;
  const ux = Math.sin(courseRad), uy = Math.cos(courseRad);          // x — схід, y — північ
  const say = (t, text) => out.messages.push({ t, text });
  (P.events || []).forEach(e => { if (fin(+e.t) && e.text) say(+e.t, String(e.text)); });

  for (let i = 0; i < nS; ++i) {
    const t = t0 + i * dt;
    // ---- фаза ----
    if (phase === 0 && i === 0 && !on[1]) {
      // без зльоту: з першої секунди вже на висоті й (якщо є маршрут) на крейсерській
      z = alt;
      if (order[0] === 2) { vx = ux * vc; vy = uy * vc; }
    }
    if (phase === 0 && t >= 0) { phase = nextPhase(0); phaseT = 0; if (on[1]) say(t, 'Arming motors'); }
    if (phase === 1 && z >= alt - 0.5) { phase = nextPhase(1); phaseT = 0; }
    // поступ по маршруту: проєкція на поточний відрізок
    {
      let u = legDir(legK), st = legS[legK];
      let p = (x - st[0]) * u[0] + (y - st[1]) * u[1];
      // наступний відрізок: пройшли кінець поточного або вже біля точки повороту (крутий поворот)
      for (let guard = 0; guard < 50; ++guard) {
        legDir(legK + 1);
        const nx = legS[legK + 1][0] - x, ny = legS[legK + 1][1] - y;
        if (p < legM && Math.hypot(nx, ny) > Math.max(25, Math.hypot(vx, vy) * 2)) break;
        legK++; u = legDir(legK); st = legS[legK]; p = (x - st[0]) * u[0] + (y - st[1]) * u[1];
      }
      along = Math.max(along, legK * legM + Math.max(0, p));
    }
    if (phase === 2 && along >= outDist) { phase = nextPhase(2); phaseT = 0; }
    if (phase === 3 && !loiterLast && phaseT >= tLoiter) { phase = nextPhase(3); phaseT = 0; }
    if (phase !== 3) orbitC = null;
    if (phase === 4 && Math.hypot(x, y) < 1.5 && Math.hypot(vx, vy) < 0.5) { phase = nextPhase(4); phaseT = 0; }
    if (phase === 5 && z <= 0.02 && phaseT > 1) { phase = 6; phaseT = 0; landedAt = t; say(t, 'Disarming motors'); }
    phaseT += dt;
    const frozen = phase === 0 && !on[1];      // до моменту старту у відео — стоп-кадр у повітрі
    const armed = (phase >= 1 && phase <= 5) || phase === 7 || frozen;

    // ---- команда швидкості ----
    let cvx = 0, cvy = 0, cvz = 0;
    // слідування маршрутом: ціль — точка попереду на маршруті (pure pursuit), повороти виходять плавні, з креном
    const followRoute = vmax0 => {
      const remain = outDist - along;
      const v = Math.min(vmax0, Math.sqrt(Math.max(0, 2 * P.accel * 0.8 * remain)) + 0.3);
      const look = Math.max(25, Math.hypot(vx, vy) * 4);
      const tp = pathPoint(Math.min(along + look, outDist === Infinity ? along + look : Math.max(along, outDist)));
      const ex = tp[0] - x, ey = tp[1] - y, ed = Math.hypot(ex, ey);
      if (ed > 0.5) { cvx = ex / ed * v; cvy = ey / ed * v; }
    };
    if (phase === 1) {
      cvz = Math.min(P.climb, Math.max(0.5, (alt - z) * 0.8));
      if (climbFwd && z > 10) followRoute(vc);
    }
    if (phase === 2) { followRoute(vc); cvz = (alt - z) * 0.5; }
    if (phase === 3 || phase === 7) {
      cvx = 0; cvy = 0; cvz = (alt - z) * 0.5;
      if (phase === 3 && loiterR > 5) {
        // коло навколо точки: центр праворуч від напрямку руху, поворот за годинниковою
        if (!orbitC) {
          const sp = Math.hypot(vx, vy), hx0 = sp > 1 ? vx / sp : Math.sin(hdg * Math.PI / 180), hy0 = sp > 1 ? vy / sp : Math.cos(hdg * Math.PI / 180);
          orbitC = [x + hy0 * loiterR, y - hx0 * loiterR];
        }
        const rx = x - orbitC[0], ry = y - orbitC[1], rd = Math.max(0.1, Math.hypot(rx, ry));
        const vo = Math.min(vc, Math.sqrt(Math.max(0.3, P.accel) * 0.6 * loiterR));
        const corr = clamp((rd - loiterR) * 0.3, -4, 4);
        cvx = ry / rd * vo - rx / rd * corr; cvy = -rx / rd * vo - ry / rd * corr;
      }
    }
    if (phase === 4) {
      const dist = Math.hypot(x, y);
      const v = Math.min(vc, Math.sqrt(Math.max(0, 2 * P.accel * 0.8 * dist)));
      if (dist > 0.01) { cvx = -x / dist * v; cvy = -y / dist * v; }
      cvz = (alt - z) * 0.5;
    }
    if (phase === 5) {
      cvx = -x * 0.3; cvy = -y * 0.3;
      cvz = -(z > 10 ? P.descent : Math.max(0.3, Math.min(P.descent, 0.5)));     // останні 10 м — повільно, як LAND_SPEED
    }
    if (!armed) { vx = vy = vz = 0; cvx = cvy = cvz = 0; }
    if (frozen) { cvx = vx; cvy = vy; cvz = 0; }

    // ---- динаміка: обмеження прискорення + інерція ----
    let ax = 0, ay = 0, az = 0;
    if (armed && !frozen) {
      const ex = cvx - vx, ey = cvy - vy, eh = Math.hypot(ex, ey);
      const amax = Math.max(0.3, P.accel);
      const a = Math.min(amax, eh / 1.0);
      let tax = eh > 1e-6 ? ex / eh * a : 0, tay = eh > 1e-6 ? ey / eh * a : 0;
      // ривок обмежено
      const jmax = amax * 1.5 * dt;
      ax = prevAx + clamp(tax - prevAx, -jmax, jmax); ay = prevAy + clamp(tay - prevAy, -jmax, jmax);
      prevAx = ax; prevAy = ay;
      az = clamp((cvz - vz) / 0.8, -2.5, 2.5);
      // турбулентність
      const tb = P.turb;
      ax += tb * 0.6 * nz[0](t, 0.9); ay += tb * 0.6 * nz[1](t, 0.8); az += tb * 0.25 * nz[2](t, 1.1);
      vx += ax * dt; vy += ay * dt; vz += az * dt;
      x += vx * dt; y += vy * dt; z = Math.max(0, z + vz * dt);
      if (z <= 0 && vz < 0) vz = 0;
      trip += Math.hypot(vx, vy) * dt;
      flightS += dt;
    }
    const gs = Math.hypot(vx, vy);
    // курс: за напрямком руху, поворот до 60 °/с
    let yawRate = 0;
    if (gs > 1.5) {
      const want = (Math.atan2(vx, vy) * 180 / Math.PI + 360) % 360;
      let dh = ((want - hdg + 540) % 360) - 180;
      const step = clamp(dh, -60 * dt, 60 * dt);
      hdg = (hdg + step + 360) % 360; yawRate = step / dt * Math.PI / 180;
    }
    // ---- кути: прискорення + опір у системі борту ----
    const h = hdg * Math.PI / 180, fx = Math.sin(h), fy = Math.cos(h);
    const drag = 0.5 * RHO * DCdA() * gs * gs;
    const dax = gs > 0.1 ? -vx / gs * drag / mass : 0, day = gs > 0.1 ? -vy / gs * drag / mass : 0;
    // потрібна горизонтальна сила тяги = m·a − опір
    const hx = ax - dax, hy = ay - day;
    const aFwd = hx * fx + hy * fy, aRight = hx * fy - hy * fx;
    let pitch = armed && z > 0.05 ? -Math.atan2(aFwd, g0 + az) * 180 / Math.PI : 0;
    let roll = armed && z > 0.05 ? Math.atan2(aRight, g0 + az) * 180 / Math.PI : 0;
    if (armed && z > 0.05) { pitch += P.turb * 1.5 * nz[3](t, 1.7); roll += P.turb * 1.5 * nz[0](t + 50, 1.9); }

    // ---- енергія ----
    let Pel = P.slPower + P.auxPower, rpm = 0, thr = 0;
    let ms = null;
    if (armed) {
      const Ttot = mass * Math.sqrt((g0 + az) ** 2 + hx * hx + hy * hy);
      ms = motorState(P, d, Ttot, gs);
      Pel += ms.Pelec / Math.max(0.5, P.escEff);
      rpm = ms.rpm;
    }
    const ocvP = ocvCell(P.chem, soc) * S;
    const Rp = d.Rcell * S * (1 + 0.6 * (1 - soc) ** 2);
    let disc = ocvP * ocvP - 4 * Rp * Pel, I;
    if (disc < 0) { I = ocvP / (2 * Rp); disc = 0; if (!fin(depletedAt) && armed) depletedAt = t; }
    else I = (ocvP - Math.sqrt(disc)) / (2 * Rp);
    const V = ocvP - I * Rp;
    if (ms) {
      thr = ms.Vm / Math.max(1, V);
      if (thr > 1 && !cantHover && z > 0.5) cantHover = true;
      maxThr = Math.max(maxThr, thr); maxI = Math.max(maxI, I);
      if (phase === 3 && phaseT > 3 && !fin(hoverI)) { hoverI = I; hoverThr = thr; hoverRpm = rpm; hoverPw = Pel; }
      if (phase === 2 && gs > vc * 0.97 && !fin(cruiseI)) cruiseI = I;
    }
    if (!frozen) {
      soc = Math.max(0, soc - I * dt / 3600 / capAh);
      mah += I * dt / 3.6;
    }
    if (soc <= 0.001 && !fin(depletedAt) && armed) depletedAt = t;
    const cellV = V / S;
    if (armed && !lowSent && cellV < lowCell && phaseT > 1) { lowSent = true; say(t, `Battery 1 is low ${V.toFixed(2)}V used ${Math.round(mah)} mAh`); }
    if (armed && !critSent && cellV < chem.cutoff) { critSent = true; say(t, `Battery 1 is critical ${V.toFixed(2)}V used ${Math.round(mah)} mAh`); if (!fin(depletedAt)) depletedAt = t; }
    vmax = Math.max(vmax, V);

    out.alt[i] = z; out.gs[i] = gs; out.volt[i] = V; out.curr[i] = I; out.pct[i] = Math.max(0, 100 * (1 - mah / P.capacity));
    out.mah[i] = mah; out.roll[i] = roll; out.pitch[i] = pitch; out.hdg[i] = hdg;
    out.lat[i] = P.homeLat + y / mPerDegLat; out.lon[i] = P.homeLon + x / mPerDegLon; out.trip[i] = trip;
    out.rpm[i] = rpm; out.thr[i] = thr * 100; out.pw[i] = Pel;
    out.armed[i] = armed ? 1 : 0; out.phase[i] = phase; out.flightS[i] = flightS; out.vmax[i] = vmax;
  }
  function DCdA() { return d.CdA; }
  out.messages.sort((a, b) => a.t - b.t);

  // ---- оцінки для панелі ----
  const hov = motorState(P, d, mass * g0, 0);
  const Vnom = ocvCell(P.chem, 0.5) * S;
  const Ph = hov.Pelec / P.escEff + P.slPower + P.auxPower;
  const Wh = capAh * Vnom;
  out.summary = {
    hoverThrustG: hov.Tm / g0 * 1000, hoverRpm: hov.rpm, hoverPowerW: Ph, hoverCurrentA: Ph / Vnom, hoverThrottle: hov.Vm / Vnom * 100,
    gPerW: mass * 1000 / (hov.Pelec / P.escEff), energyWh: Wh,
    hoverMinutes: Wh * 0.85 / Ph * 60, cruiseCurrentA: cruiseI, maxCurrentA: maxI, maxThrottle: maxThr * 100,
    cRate: maxI / capAh, depletedAt, cantHover, landedAt, outDist, cellsOsd: Math.ceil(vmax / 4.25), cellsReal: S,
    maxRpmAvail: d.KV * Vnom, simHoverI: hoverI, simHoverThr: hoverThr * 100,
  };
  return out;
}

const PHASES = ['На землі', 'Набір висоти', 'Маршрут', 'Зависання', 'Повернення', 'Посадка', 'Приземлився', 'Утримання'];

// Значення в момент t (секунди від ARM) — для OSD
function sample(sim, t, P) {
  const fi = (t - sim.t0) / sim.dt;
  const i = clamp(Math.floor(fi), 0, sim.n - 1), j = Math.min(sim.n - 1, i + 1), a = clamp(fi - i, 0, 1);
  const L = k => sim[k][i] + (sim[k][j] - sim[k][i]) * a;
  const hd = (() => { let d0 = sim.hdg[i], d1 = sim.hdg[j]; let dd = ((d1 - d0 + 540) % 360) - 180; return (d0 + dd * a + 360) % 360; })();
  const phase = sim.phase[i];
  const modes = [null, P.modeClimb, P.modeCruise, P.modeLoiter, P.modeRtl, P.modeLand, P.modeLand, P.modeLoiter];
  const on = phasesOn(P), first = [1, 2, 3, 4, 5].find(k => on[k]) || 7;
  const mode = phase === 0 ? modes[on[1] ? 1 : first] : modes[phase];
  // останнє повідомлення до t
  let msg = '', msgAge = -1;
  for (const m of sim.messages) { if (m.t <= t + 1e-6) { msg = m.text; msgAge = t - m.t; } else break; }
  const nz = noiseFn((P.seed | 0) + 11);
  const tt = t - sim.t0;
  const ping = 32 + 9 * nz(tt, 0.35) + Math.max(0, 40 * nz(tt, 0.05) - 25);
  return {
    alive: true, armed: !!sim.armed[i], flightS: sim.flightS[i], modeText: mode,
    altRel: L('alt'), groundSpeed: L('gs'), voltage: L('volt'), current: L('curr'), batteryPercent: L('pct'), consumedMah: L('mah'),
    roll: L('roll'), pitch: L('pitch'), heading: hd, lat: L('lat'), lon: L('lon'), homeLat: P.homeLat, homeLon: P.homeLon,
    tripM: L('trip'), cells: Math.ceil(sim.vmax[i] / 4.25), message: msg, messageAge: msgAge, phase, rpm: L('rpm'), thr: L('thr'), pw: L('pw'),
    sl: {
      connected: true, linked: true, outage: '', nowObstructed: false,
      pingMs: ping, dropPct: Math.max(0, 0.3 + 0.6 * nz(tt + 100, 0.2)), downMbps: Math.max(1, 38 + 22 * nz(tt + 200, 0.15)),
      upMbps: Math.max(0.5, 9 + 5 * nz(tt + 300, 0.18)), obstructionPct: Math.max(0, 0.2 + 0.3 * nz(tt + 400, 0.03)),
      powerW: P.slPower * (1 + 0.06 * nz(tt + 500, 0.4)), uptimeS: tt + 95,
    },
  };
}

global.SIM = { CHEM, MODES, PHASES, defaults, derive, simulate, sample, parseProp, parseMotor, motorState, ocvCell };
})(window);
