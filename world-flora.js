/* World v5 — توزيع الغطاء النباتي والصخور (المرحلة 3). حتمي، بدون Three.js.
   كل خلية 24 وحدة تولّد مرشحًا واحدًا كحد أقصى، وموقعه داخل الخلية فقط (هامش 4 وحدات).
   المرشح ينتمي للمربع الذي يقع فيه موقعه، فلا تتكرر شجرة على حد مربعين ولا تفوتها.
   أقل مسافة بين مرشحين متجاورين = 8 وحدات. */
(function (root) {
  'use strict';
  const T = (typeof module !== 'undefined' && module.exports) ? require('./world-terrain.js') : root.WorldTerrain;
  const CELL = 24, MARGIN = 4;
  const SPECIES = ['oak', 'birch', 'pine', 'shrub'];

  function h01(seed, ix, iy, salt) { return T.hash(seed + salt * 7919, ix, iy); }

  // مرشح واحد لكل خلية، أو null
  function candidate(seed, ix, iy) {
    const h = T.heightAt(seed, ix * CELL + CELL / 2, iy * CELL + CELL / 2);
    const f = T.forestAt(seed, ix * CELL + CELL / 2, iy * CELL + CELL / 2);
    if (h < 0.08) return null;                       // لا أشجار في المياه
    let p = Math.max(0, Math.min(1, f * 1.15 - 0.22)) * (h < 0.7 ? 1 : 0.35);
    p = Math.max(p, 0.03);                            // أشجار متفرقة في الحقول المفتوحة
    if (h01(seed, ix, iy, 1) > p) return null;
    const x = ix * CELL + MARGIN + h01(seed, ix, iy, 2) * (CELL - 2 * MARGIN);
    const y = iy * CELL + MARGIN + h01(seed, ix, iy, 3) * (CELL - 2 * MARGIN);
    const hh = T.heightAt(seed, x, y);
    let kind;
    const r = h01(seed, ix, iy, 4);
    if (hh > 0.62) kind = r < 0.7 ? 'pine' : 'shrub';   // المرتفعات: صنوبر وشجيرات
    else if (f > 0.55) kind = r < 0.55 ? 'oak' : (r < 0.85 ? 'birch' : 'shrub');
    else kind = r < 0.35 ? 'oak' : (r < 0.6 ? 'birch' : (r < 0.8 ? 'shrub' : 'oak'));
    return {
      id: ix * 1000003 + iy, x, y, kind,
      scale: 0.75 + h01(seed, ix, iy, 5) * 0.6,
      rot: h01(seed, ix, iy, 6) * Math.PI * 2,
      rock: hh > 0.5 && h01(seed, ix, iy, 7) < 0.06 ? 1 : 0,
    };
  }

  // كل المرشحات داخل مربع (cx,cy) فقط
  function chunkFlora(seed, cx, cy) {
    const C = T.CHUNK;
    const x0 = cx * C, y0 = cy * C, x1 = x0 + C, y1 = y0 + C;
    const out = [];
    for (let iy = Math.floor(y0 / CELL) - 1; iy <= Math.floor(y1 / CELL) + 1; iy++)
      for (let ix = Math.floor(x0 / CELL) - 1; ix <= Math.floor(x1 / CELL) + 1; ix++) {
        const t = candidate(seed, ix, iy);
        if (t && t.x >= x0 && t.x < x1 && t.y >= y0 && t.y < y1) out.push(t);
      }
    return out;
  }

  const api = { CELL, MARGIN, SPECIES, candidate, chunkFlora };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WorldFlora = api;
})(typeof self !== 'undefined' ? self : globalThis);
