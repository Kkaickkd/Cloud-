// اختبار المرحلة 2: حتمية التوليد، تطابق حواف المربعات، واستمرارية الارتفاع.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const T = require('../../world-terrain.js');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

const SEED = 20261224;

// 1) حتمية: نفس البذرة ونفس المربع = نفس البيانات بالضبط
const a = T.buildChunk(SEED, 3, 7), b = T.buildChunk(SEED, 3, 7);
ok(T.digest(a.height) === T.digest(b.height) && T.digest(a.forest) === T.digest(b.forest), 'الحتمية: نفس البذرة تعطي نفس المربع');
const c = T.buildChunk(SEED + 1, 3, 7);
ok(T.digest(a.height) !== T.digest(c.height), 'بذرة مختلفة تعطي عالمًا مختلفًا');

// 2) تطابق الحواف: الحافة اليمنى لمربع (cx) = الحافة اليسرى لـ(cx+1)، والعلوية = السفلية للجار
let maxEdgeDiff = 0, edgeSamples = 0;
for (let cy = 0; cy < 6; cy++) for (let cx = 0; cx < 6; cx++) {
  const A = T.buildChunk(SEED, cx, cy), R = T.buildChunk(SEED, cx + 1, cy), D = T.buildChunk(SEED, cx, cy + 1);
  const n = A.seg + 1;
  for (let j = 0; j < n; j++) {
    const p = A.height[j * n + A.seg], q = R.height[j * n + 0];
    maxEdgeDiff = Math.max(maxEdgeDiff, Math.abs(p - q)); edgeSamples++;
    const fp = A.forest[j * n + A.seg], fq = R.forest[j * n + 0];
    maxEdgeDiff = Math.max(maxEdgeDiff, Math.abs(fp - fq));
  }
  for (let i = 0; i < n; i++) {
    const p = A.height[A.seg * n + i], q = D.height[0 * n + i];
    maxEdgeDiff = Math.max(maxEdgeDiff, Math.abs(p - q)); edgeSamples++;
  }
}
ok(maxEdgeDiff === 0, `تطابق الحواف: أقصى فرق = ${maxEdgeDiff} على ${edgeSamples} عينة حافة`);

// 3) استمرارية داخل المربع وعبر الحد: أكبر قفزة بين رأسين متجاورين
let maxStep = 0; const step = T.CHUNK / T.SEG;
for (let cy = 0; cy < 4; cy++) for (let cx = 0; cx < 4; cx++) {
  const C = T.buildChunk(SEED, cx, cy), n = C.seg + 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n - 1; i++)
    maxStep = Math.max(maxStep, Math.abs(C.height[j * n + i + 1] - C.height[j * n + i]));
}
const maxSlopePerUnit = maxStep / step;
ok(maxSlopePerUnit < 0.02, `استمرارية الارتفاع: أكبر ميل بين رأسين = ${maxSlopePerUnit.toFixed(4)} لكل وحدة`);

// 4) الارتفاع ضمن النطاق [0,1] ويتنوع (ليس مسطحًا)
let mn = 1, mx = 0, fmn = 1, fmx = 0;
for (let k = 0; k < 40; k++) {
  const C = T.buildChunk(SEED, k % 8, Math.floor(k / 8));
  for (const v of C.height) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
  for (const v of C.forest) { fmn = Math.min(fmn, v); fmx = Math.max(fmx, v); }
}
ok(mn >= 0 && mx <= 1, `الارتفاع ضمن [0,1]: min=${mn.toFixed(3)} max=${mx.toFixed(3)}`);
ok(mx - mn > 0.2, `تنوع التضاريس كافٍ: المدى ${(mx - mn).toFixed(3)}`);
ok(fmx - fmn > 0.2, `تنوع الغابات كافٍ: المدى ${(fmx - fmn).toFixed(3)}`);

// 5) زمن التوليد لمربع واحد (قياس فعلي، Node)
const t0 = performance.now(); const N = 50;
for (let k = 0; k < N; k++) T.buildChunk(SEED, k, 0);
const per = (performance.now() - t0) / N;
console.log(`MEASURE buildChunk: ${per.toFixed(3)} ms لكل مربع (33×33، Node ${process.version})`);

console.log(fails ? `\n${fails} فشل` : '\nكل الاختبارات نجحت');
process.exit(fails ? 1 : 0);
