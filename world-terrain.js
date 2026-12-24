/* World v5 — مولّد تضاريس حتمي للعالم الخارجي (المرحلة 2).
   لا يعتمد على Three.js ولا على DOM: يعمل في الخيط الرئيسي أو Web Worker.
   نفس البذرة + نفس إحداثيات العالم = نفس الارتفاع دائمًا، لذلك تتطابق حواف المربعات
   لأن المربعين المتجاورين يحسبان الدالة نفسها عند الإحداثيات نفسها. */
(function (root) {
  'use strict';
  const CHUNK = 500;          // وحدات العالم لكل مربع (يطابق docs/WORLD_V5_PHASE1.md)
  const WORLD = 10000;        // حجم العالم الحالي بالوحدات
  const SEG = 32;             // قطع لكل مربع: 33×33 رأسًا

  // تجزئة حتمية لشبكة الأعداد الصحيحة، بذرة 32 بت
  function hash(seed, ix, iy) {
    let h = (seed ^ Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    return h / 4294967296;
  }
  // ضوضاء قيمة ناعمة (smoothstep)
  function vnoise(seed, x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash(seed, ix, iy), b = hash(seed, ix + 1, iy);
    const c = hash(seed, ix, iy + 1), d = hash(seed, ix + 1, iy + 1);
    return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
  }
  // fBm: طبقات أوكتاف لتضاريس طبيعية غير مكررة
  function fbm(seed, x, y, octaves, lacunarity, gain) {
    let amp = 0.5, freq = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * vnoise(seed + o * 1013, x * freq, y * freq);
      norm += amp; amp *= gain; freq *= lacunarity;
    }
    return sum / norm;
  }

  // ارتفاع العالم عند (wx, wy) بالوحدات، بين 0 و1 تقريبًا
  function heightAt(seed, wx, wy) {
    const s = wx / 1400, t = wy / 1400;          // تردد القارات
    let h = fbm(seed, s, t, 5, 2.02, 0.5);
    h = h * 1.25 - 0.22;                          // توزيع أقرب للسهول والتلال
    // أحواض أنهار/بحيرات منخفضة
    const lake = fbm(seed + 77, wx / 900, wy / 900, 3, 2.1, 0.5);
    if (lake > 0.66) h -= (lake - 0.66) * 0.9;
    return Math.max(0, Math.min(1, h));
  }
  // قناع الغابات: 0 = مفتوح، 1 = كثيف
  function forestAt(seed, wx, wy) {
    return fbm(seed + 991, wx / 650, wy / 650, 3, 2.0, 0.55);
  }

  // مربع واحد: مصفوفات مسطحة. (cx, cy) فهرس المربع.
  function buildChunk(seed, cx, cy) {
    const n = SEG + 1, step = CHUNK / SEG;
    const h = new Float32Array(n * n), f = new Float32Array(n * n);
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const wx = x0 + i * step, wy = y0 + j * step;
        h[j * n + i] = heightAt(seed, wx, wy);
        f[j * n + i] = forestAt(seed, wx, wy);
      }
    }
    return { cx, cy, seg: SEG, size: CHUNK, height: h, forest: f };
  }

  // معرف عددي ثابت للبيانات (للاختبار وللتحقق من الحتمية)
  function digest(arr) {
    let d = 2166136261 >>> 0;
    const u = new Uint32Array(arr.buffer, arr.byteOffset, arr.length);
    for (let i = 0; i < u.length; i++) { d ^= u[i]; d = Math.imul(d, 16777619) >>> 0; }
    return d;
  }

  const api = { CHUNK, WORLD, SEG, hash, vnoise, fbm, heightAt, forestAt, buildChunk, digest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WorldTerrain = api;
})(typeof self !== 'undefined' ? self : globalThis);
