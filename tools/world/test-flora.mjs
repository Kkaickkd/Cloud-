// اختبار المرحلة 3: حتمية، عدم التكرار عبر الحدود، المسافة الدنيا، الكثافة حسب الغابة، وتنوع الأنواع.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const T = require('../../world-terrain.js'); const F = require('../../world-flora.js');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const SEED = 20261224;

// 1) حتمية
const a = F.chunkFlora(SEED, 4, 5), b = F.chunkFlora(SEED, 4, 5);
ok(JSON.stringify(a) === JSON.stringify(b), `الحتمية: نفس المربع يعطي نفس القائمة (${a.length} شجرة)`);

// 2) عدم التكرار عبر الحدود: كل المربعات 6×6، معرّفات فريدة، وكل شجرة داخل مربعها
const seen = new Map(); let inside = true, total = 0;
for (let cy = 0; cy < 6; cy++) for (let cx = 0; cx < 6; cx++) {
  for (const t of F.chunkFlora(SEED, cx, cy)) {
    total++;
    if (seen.has(t.id)) { inside = false; }
    seen.set(t.id, t);
    if (Math.floor(t.x / T.CHUNK) !== cx || Math.floor(t.y / T.CHUNK) !== cy) inside = false;
  }
}
ok(seen.size === total && inside, `لا تكرار عبر الحدود: ${total} شجرة فريدة، وكل واحدة داخل مربعها`);

// 3) المسافة الدنيا بين أي شجرتين في منطقة 1500×1500 (بالتوزيع الشبكي)
const all = [];
for (let cy = 0; cy < 3; cy++) for (let cx = 0; cx < 3; cx++) all.push(...F.chunkFlora(SEED, cx, cy));
let minD = Infinity;
for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
  const d = Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y);
  if (d < minD) minD = d;
}
ok(minD >= 8, `المسافة الدنيا بين الأشجار = ${minD.toFixed(2)} وحدة (الحد 8)`);

// 4) لا أشجار في المياه، والكثافة أعلى في الغابات منها في المناطق المفتوحة
let waterTrees = 0, hiF = 0, loF = 0, hiCells = 0, loCells = 0;
for (let iy = 0; iy < 300; iy++) for (let ix = 0; ix < 300; ix++) {
  const x = ix * F.CELL + 12, y = iy * F.CELL + 12;
  const h = T.heightAt(SEED, x, y), f = T.forestAt(SEED, x, y);
  const t = F.candidate(SEED, ix, iy);
  if (t && h < 0.08) waterTrees++;
  if (f > 0.6) { hiCells++; if (t) hiF++; }
  if (f < 0.4) { loCells++; if (t) loF++; }
}
ok(waterTrees === 0, 'لا أشجار في المياه (h < 0.08)');
const dHi = hiF / Math.max(1, hiCells), dLo = loF / Math.max(1, loCells);
ok(dHi > dLo * 1.5, `الكثافة تتبع الغابة: كثيفة ${(dHi * 100).toFixed(1)}% مقابل مفتوحة ${(dLo * 100).toFixed(1)}%`);

// 5) تنوع الأنواع والأحجام والدوران
const kinds = {}; let smin = 9, smax = 0; const rotBuckets = new Set();
for (const t of all) {
  kinds[t.kind] = (kinds[t.kind] || 0) + 1;
  smin = Math.min(smin, t.scale); smax = Math.max(smax, t.scale);
  rotBuckets.add(Math.round(t.rot * 10));
}
const sp = F.SPECIES.every(k => kinds[k] > 0);
ok(sp, `كل الأنواع موجودة: ${JSON.stringify(kinds)}`);
ok(smax - smin > 0.5, `تنوع الحجم: من ${smin.toFixed(2)} إلى ${smax.toFixed(2)}`);
ok(rotBuckets.size > 40, `تنوع الدوران: ${rotBuckets.size} فئة من 64 ممكنة`);

// 6) قياس زمن توزيع مربع واحد
const t0 = performance.now(); const N = 40;
for (let k = 0; k < N; k++) F.chunkFlora(SEED, k % 8, Math.floor(k / 8));
console.log(`MEASURE chunkFlora: ${((performance.now() - t0) / N).toFixed(3)} ms لكل مربع (Node ${process.version})`);

console.log(fails ? `\n${fails} فشل` : '\nكل الاختبارات نجحت');
process.exit(fails ? 1 : 0);
