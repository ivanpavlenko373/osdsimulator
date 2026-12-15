// Штучний фон: вид з камери дрона. Земля — процедурна текстура (поля, лісосмуги, ліси, села, дороги, вода) на площині,
// небо з хмарами, туман на відстані. Камера: позиція / висота / курс / крен / тангаж із симуляції. Рендер у зменшеному канвасі
// попіксельно (проєкція променя на площину землі) і масштабування на весь кадр.
(function (global) {
'use strict';

function hash(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const smooth = t => t * t * (3 - 2 * t);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// Безшовний value noise N×N з періодом period клітинок
function valueNoise(N, period, seed) {
  const out = new Float32Array(N * N), c = N / period;
  for (let y = 0; y < N; ++y) {
    const fy = y / c, y0 = Math.floor(fy), ty = smooth(fy - y0), y1 = (y0 + 1) % period;
    for (let x = 0; x < N; ++x) {
      const fx = x / c, x0 = Math.floor(fx), tx = smooth(fx - x0), x1 = (x0 + 1) % period;
      const a = hash(x0, y0, seed), b = hash(x1, y0, seed), cc = hash(x0, y1, seed), d = hash(x1, y1, seed);
      out[y * N + x] = (a + (b - a) * tx) + ((cc + (d - cc) * tx) - (a + (b - a) * tx)) * ty;
    }
  }
  return out;
}
function fbm(N, period, oct, seed) {
  const out = new Float32Array(N * N);
  let amp = 1, sum = 0;
  for (let o = 0; o < oct; ++o) {
    const n = valueNoise(N, period << o, seed + o * 17);
    for (let i = 0; i < out.length; ++i) out[i] += n[i] * amp;
    sum += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; ++i) out[i] /= sum;
  return out;
}

const FIELD_COLORS = [
  [196, 170, 96],   // пшениця
  [92, 128, 52],    // зелені посіви
  [124, 152, 70],   // молоді посіви
  [112, 88, 64],    // рілля
  [104, 134, 68],   // луг
  [136, 132, 52],   // соняшник
  [172, 152, 104],  // стерня
  [84, 112, 46],    // кукурудза
];

// Текстура землі: N×N тексель, texelM метрів на тексель, безшовна
function buildGround(N, G, seed) {
  const rgb = new Uint8ClampedArray(N * N * 3);
  const cellPx = N / G;
  const pts = [];      // точки Вороного на сітці G×G (з повтором через край)
  for (let gy = 0; gy < G; ++gy) for (let gx = 0; gx < G; ++gx)
    pts.push([(gx + 0.15 + 0.7 * hash(gx, gy, seed)) * cellPx, (gy + 0.15 + 0.7 * hash(gx, gy, seed + 1)) * cellPx]);
  const big = fbm(N, 8, 4, seed + 5), fine = valueNoise(N, 256, seed + 9), mid = valueNoise(N, 64, seed + 13);
  for (let y = 0; y < N; ++y) {
    for (let x = 0; x < N; ++x) {
      const cgx = Math.floor(x / cellPx), cgy = Math.floor(y / cellPx);
      let d1 = 1e9, d2 = 1e9, id1 = 0, id2 = 0;
      for (let oy = -1; oy <= 1; ++oy) for (let ox = -1; ox <= 1; ++ox) {
        const gx = (cgx + ox + G) % G, gy = (cgy + oy + G) % G;
        const p = pts[gy * G + gx];
        const px = p[0] + (cgx + ox - gx) * cellPx, py = p[1] + (cgy + oy - gy) * cellPx;
        // «манхеттенська» норма з поворотом дає прямокутніші поля
        const dx = x - px, dy = y - py, d = Math.max(Math.abs(dx * 0.94 + dy * 0.34), Math.abs(-dx * 0.34 + dy * 0.94)) + 0.25 * Math.hypot(dx, dy);
        const id = gy * G + gx;
        if (d < d1) { d2 = d1; id2 = id1; d1 = d; id1 = id; } else if (d < d2) { d2 = d; id2 = id; }
      }
      const i = y * N + x;
      const type = hash(id1, 7, seed);
      let r, g, b;
      if (type < 0.07) {                                  // ліс
        const n = 0.62 + 0.5 * fine[i] + 0.25 * mid[i];
        r = 46 * n; g = 70 * n; b = 36 * n;
      } else if (type < 0.13) {                           // село: городи, дахи, дерева
        const lot = 6, lx = Math.floor(x / lot), ly = Math.floor(y / lot), fx = x % lot, fy = y % lot;
        const h = hash(lx, ly, seed + 3);
        r = 116; g = 122; b = 82;
        if (h < 0.42 && fx >= 1 && fx <= 3 && fy >= 1 && fy <= 4) {
          const roof = hash(lx, ly, seed + 4);
          [r, g, b] = roof < 0.45 ? [150, 72, 56] : roof < 0.75 ? [126, 126, 132] : [96, 82, 70];
          if (fx === 3) { r *= 0.75; g *= 0.75; b *= 0.75; }
        } else if (h > 0.8 || fine[i] > 0.78) { r = 52; g = 80; b = 40; }
      } else if (type < 0.15) {                           // водойма
        r = 50; g = 76; b = 90;
        if (d2 - d1 < 3) { r = 70; g = 96; b = 60; }
      } else {                                            // поле з рядками
        const c = FIELD_COLORS[Math.floor(hash(id1, 11, seed) * FIELD_COLORS.length)];
        const ang = hash(id1, 13, seed) * Math.PI;
        const s = Math.sin((x * Math.cos(ang) + y * Math.sin(ang)) * 2.1);
        const k = (0.86 + 0.24 * big[i]) * (1 + 0.05 * s) * (0.95 + 0.1 * fine[i]);
        r = c[0] * k; g = c[1] * k; b = c[2] * k;
      }
      // межі полів: лісосмуги або ґрунтові дороги (згладжені краї)
      const mix = (cov, cr, cg, cb) => { if (cov > 0) { r += (cr - r) * cov; g += (cg - g) * cov; b += (cb - b) * cov; } };
      const edge = d2 - d1;
      const pair = hash(Math.min(id1, id2), Math.max(id1, id2), seed + 21);
      if (type >= 0.15 || hash(id2, 7, seed) >= 0.15) {
        if (pair < 0.55) { const n = 0.7 + 0.6 * fine[i]; mix(clamp(3.4 - edge, 0, 1), 42 * n, 64 * n, 32 * n); }
        else mix(clamp(1.4 - edge, 0, 1), 152, 140, 116);
      }
      // асфальтові дороги через усю текстуру (повторюються з періодом текстури)
      const ry = N * 0.31 + Math.sin(x / N * Math.PI * 2) * N * 0.03, rx = N * 0.68 + Math.sin(y / N * Math.PI * 4) * N * 0.02;
      const dr = Math.min(Math.abs(y - ry), Math.abs(x - rx));
      mix(clamp(2.6 - dr, 0, 1), 130, 124, 104);
      mix(clamp(1.6 - dr, 0, 1), 86, 88, 92);
      rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
    }
  }
  return rgb;
}

function mips(rgb, N) {
  const levels = [{ n: N, d: rgb }];
  while (levels[levels.length - 1].n > 4) {
    const p = levels[levels.length - 1], n = p.n >> 1, d = new Uint8ClampedArray(n * n * 3);
    for (let y = 0; y < n; ++y) for (let x = 0; x < n; ++x) for (let c = 0; c < 3; ++c) {
      const a = ((2 * y) * p.n + 2 * x) * 3 + c, b = a + p.n * 3;
      d[(y * n + x) * 3 + c] = (p.d[a] + p.d[a + 3] + p.d[b] + p.d[b + 3]) >> 2;
    }
    levels.push({ n, d });
  }
  return levels;
}

class SynthBG {
  constructor() {
    this.N = 1024; this.texelM = 4;            // текстура 4 × 4 км
    this.mip = mips(buildGround(this.N, 8, 4242), this.N);
    this.DN = 256; this.detail = fbm(this.DN, 16, 3, 77);          // дрібна зернистість біля землі
    this.CN = 256; this.cloud = fbm(this.CN, 4, 5, 91);
    this.cv = document.createElement('canvas');
    this.cx = this.cv.getContext('2d');
  }
  // cam: { x, y (м, схід / північ), z (м), hdg, pitch, roll (°), time (с) }, opt: { fov (°), width (px) }
  render(ctx, W, H, cam, opt) {
    const iw = Math.max(160, Math.min(W, Math.round(opt.width || 800))), ih = Math.max(90, Math.round(iw * H / W));
    if (this.cv.width !== iw || this.cv.height !== ih) { this.cv.width = iw; this.cv.height = ih; this.img = this.cx.createImageData(iw, ih); }
    const px = this.img.data;
    const D2R = Math.PI / 180;
    const h = Math.max(1.2, cam.z || 0) + 0.3;
    const hd = cam.hdg * D2R, th = (cam.pitch || 0) * D2R, ph = (cam.roll || 0) * D2R;
    // базис камери: курс → тангаж → крен
    let f = [Math.sin(hd), Math.cos(hd), 0], r = [Math.cos(hd), -Math.sin(hd), 0], u = [0, 0, 1];
    const f1 = [f[0] * Math.cos(th) + u[0] * Math.sin(th), f[1] * Math.cos(th) + u[1] * Math.sin(th), Math.sin(th)];
    const u1 = [-f[0] * Math.sin(th), -f[1] * Math.sin(th), Math.cos(th)];
    const r2 = [r[0] * Math.cos(ph) - u1[0] * Math.sin(ph), r[1] * Math.cos(ph) - u1[1] * Math.sin(ph), -u1[2] * Math.sin(ph)];
    const u2 = [u1[0] * Math.cos(ph) + r[0] * Math.sin(ph), u1[1] * Math.cos(ph) + r[1] * Math.sin(ph), u1[2] * Math.cos(ph)];
    const tx = Math.tan(clamp(opt.fov || 90, 30, 150) * D2R / 2), ty = tx * ih / iw;
    const Bx = r2[0] * tx * 2 / iw, By = r2[1] * tx * 2 / iw, Bz = r2[2] * tx * 2 / iw;
    const pixAng = 2 * tx / iw;
    const N = this.N, tm = this.texelM, mip = this.mip, maxLv = mip.length - 1;
    const det = this.detail, DN = this.DN, cl = this.cloud, CN = this.CN;
    const camX = cam.x || 0, camY = cam.y || 0, time = cam.time || 0;
    const vis = 9000, cloudAlt = 1600, cloudM = 3200;
    const HZ = [182, 198, 214], ZN = [74, 124, 192];
    let o = 0;
    for (let j = 0; j < ih; ++j) {
      const v = 1 - 2 * (j + 0.5) / ih;
      let dx = f1[0] + u2[0] * v * ty - Bx * (iw / 2 - 0.5), dy = f1[1] + u2[1] * v * ty - By * (iw / 2 - 0.5), dz = f1[2] + u2[2] * v * ty - Bz * (iw / 2 - 0.5);
      for (let i = 0; i < iw; ++i, dx += Bx, dy += By, dz += Bz, o += 4) {
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const e = dz / len;
        let R, G, B;
        if (e < -0.0015) {
          const t = h / -dz, gx = camX + t * dx, gy = camY + t * dy, dist = t * len;
          const mpp = dist * pixAng / Math.max(0.02, -e);
          let lv = 0, s = mpp / tm;
          while (s > 1.4 && lv < maxLv) { s *= 0.5; ++lv; }
          const L = mip[lv], n = L.n, sc = tm * (N / n);
          let fx = gx / sc - 0.5, fy = -gy / sc - 0.5;
          const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
          const xa = ((x0 % n) + n) % n, ya = ((y0 % n) + n) % n, xb = (xa + 1) % n, yb = (ya + 1) % n;
          const d = L.d, i00 = (ya * n + xa) * 3, i10 = (ya * n + xb) * 3, i01 = (yb * n + xa) * 3, i11 = (yb * n + xb) * 3;
          const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
          R = d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11;
          G = d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11;
          B = d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11;
          if (mpp < 1.5) {           // зерно трави / ґрунту зблизька
            const dxi = ((Math.floor(gx / 0.35) % DN) + DN) % DN, dyi = ((Math.floor(-gy / 0.35) % DN) + DN) % DN;
            const k = 1 + (det[dyi * DN + dxi] - 0.5) * 0.5 * (1 - mpp / 1.5);
            R *= k; G *= k; B *= k;
          }
          // тінь від хмар
          const cxi = ((Math.floor((gx + time * 6) / cloudM * CN) % CN) + CN) % CN, cyi = ((Math.floor((gy + time * 2) / cloudM * CN) % CN) + CN) % CN;
          const cd = clamp((cl[cyi * CN + cxi] - 0.52) * 5, 0, 1);
          const sh = 1 - 0.28 * cd;
          R *= sh; G *= sh; B *= sh;
          const fog = 1 - Math.exp(-dist / vis);
          R += (HZ[0] - R) * fog; G += (HZ[1] - G) * fog; B += (HZ[2] - B) * fog;
        } else {
          const k = Math.pow(clamp(e, 0, 1), 0.55);
          R = HZ[0] + (ZN[0] - HZ[0]) * k; G = HZ[1] + (ZN[1] - HZ[1]) * k; B = HZ[2] + (ZN[2] - HZ[2]) * k;
          if (e > 0.004 && cloudAlt > h) {
            const t = (cloudAlt - h) / dz, gx = camX + t * dx + time * 6, gy = camY + t * dy + time * 2;
            const cxi = ((Math.floor(gx / cloudM * CN) % CN) + CN) % CN, cyi = ((Math.floor(gy / cloudM * CN) % CN) + CN) % CN;
            const dens = clamp((cl[cyi * CN + cxi] - 0.5) * 4, 0, 1);
            const fade = clamp((e - 0.004) / 0.12, 0, 1);
            const a = dens * fade * 0.92, shade = 236 - 40 * clamp((cl[cyi * CN + cxi] - 0.62) * 4, 0, 1);
            R += (shade - R) * a; G += (shade + 2 - G) * a; B += (shade + 8 - B) * a;
          }
        }
        px[o] = R; px[o + 1] = G; px[o + 2] = B; px[o + 3] = 255;
      }
    }
    this.cx.putImageData(this.img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.cv, 0, 0, W, H);
    ctx.restore();
  }
}

global.SynthBG = SynthBG;
})(window);
