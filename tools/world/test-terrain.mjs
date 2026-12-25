/* World terrain field tests: node tools/world/test-terrain.mjs */
import { createRequire } from 'node:module';
import assert from 'node:assert';
const WT = createRequire(import.meta.url)('../../world-terrain.js');
let passed = 0;
const ok = (name, cond) => { assert(cond, name); console.log('✔', name); passed++; };

/* determinism */
const a = WT.createField(42).sample(13.7, -88.2);
const b = WT.createField(42).sample(13.7, -88.2);
const c = WT.createField(43).sample(13.7, -88.2);
ok('نفس البذرة تعطي نفس الحقل تمامًا', JSON.stringify(a) === JSON.stringify(b));
ok('بذرة مختلفة تعطي حقلًا مختلفًا', JSON.stringify(a) !== JSON.stringify(c));

/* biome diversity over the whole continent */
const counts = {}; let n = 0, water = 0, finite = true, minY = 1e9, maxY = -1e9;
for (let gz = -216000; gz <= 216000; gz += 2160) for (let gx = -216000; gx <= 216000; gx += 2160){ /* the 432000-wide continent (x15), sampled at the same relative density */
  const e = WT.sample(gx, gz);
  if (!Number.isFinite(e.y) || !Number.isFinite(e.moisture) || !Number.isFinite(e.temp)) finite = false;
  minY = Math.min(minY, e.y); maxY = Math.max(maxY, e.y);
  if (e.y < 0) water++;
  const biome = WT.classifyBiome(e);
  counts[biome] = (counts[biome] || 0) + 1; n++;
}
const frac = k => (counts[k] || 0) / n;
ok('كل القيم محدودة والارتفاعات ضمن نطاق معقول', finite && minY < -5 && maxY > 56000 && maxY < 112000 /* peaks ~78000: twenty times the x5 massifs (user) */);
ok('المحيط يشكل نسبة معقولة من العالم', frac('ocean') + frac('frozenSea') > 0.15 && frac('ocean') + frac('frozenSea') < 0.55);
ok(`وجود غابات خضراء (${(frac('forest') * 100).toFixed(1)}%)`, frac('forest') > 0.10);
ok(`وجود صحارٍ رملية وصخرية (${((frac('desert') + frac('rockyDesert')) * 100).toFixed(1)}%)`, frac('desert') + frac('rockyDesert') > 0.04);
ok(`وجود ثلج/${'مجمّد'} (${(frac('snow') * 100).toFixed(1)}%)`, frac('snow') > 0.03);
ok(`وجود جبال (${(frac('mountain') * 100).toFixed(1)}%)`, frac('mountain') > 0.03);
ok('وجود سهول خضراء وسافانا وتندرا', frac('grassland') > 0.02 && frac('savanna') > 0.005 && frac('tundra') > 0.002);
ok('وجود شواطئ', frac('beach') > 0.0015); /* x4 peaks steepened some shores: band thinner but present */

/* coherent geography: regions where the design puts them */
const biomeAt = (x, z) => WT.biomeAt(x, z);
ok('الجنوب الغربي صحراء', ['desert', 'rockyDesert'].includes(biomeAt(-144000, 122400))); /* x3 fixture */
ok('الشمال متجمد', biomeAt(0, -144000) === 'snow' || biomeAt(0, -144000) === 'tundra');
ok('الوسط أخضر (غابة/سهل)', ['forest', 'grassland'].includes(biomeAt(27000, 18000)));
ok('سلسلة جبال الشمال الغربي جبلية/ثلجية', ['mountain', 'snow'].includes(biomeAt(-129600, -57600)));
ok('كتلة جبلية شرقية ثانية على بعد طويل (نمط: جبل ثم سهل شاسع ثم جبل)', ['mountain', 'snow'].includes(biomeAt(158400, -16200)) && WT.sample(-54000, 27000).mountain < 0.05);
ok('الواحة وسط الصحراء ماء', WT.sample(-109440, 123840).y < 0.35);
ok('البحيرة الوسطى ماء', WT.sample(69120, 40320).y < 0.35);
ok('الشمال أبرد من الوسط عند نفس الارتفاع التقريبي', WT.sample(-28800, -180000).temp < WT.sample(-28800, 0).temp);
/* hard separation: no sand pockets in green country, no frost in the south,
   and no sea inside the continent — inland water is lakes/rivers only */
{
  let badDesert = 0, badSnow = 0, innerSea = 0;
  for (let gz2 = -216000; gz2 <= 216000; gz2 += 4320) for (let gx2 = -216000; gx2 <= 216000; gx2 += 4320){
    const e2 = WT.sample(gx2, gz2), b2 = WT.classifyBiome(e2);
    if ((b2 === 'desert' || b2 === 'rockyDesert') && !(gx2 < 36000 && gz2 > -36000)) badDesert++;
    if (b2 === 'snow' && !(gz2 < 18000 || e2.y > 41600)) badSnow++; /* snowline quadrupled with the peaks */
    if (Math.abs(gx2) < 135000 && Math.abs(gz2) < 135000 && e2.y < 0 && e2.lakeInf < 0.1 && e2.riverDist > 13500) innerSea++;
  }
  ok('الصحراء محصورة في الحزام الجنوبي الغربي — لا رمل داخل الخضراء', badDesert === 0);
  ok('الثلج محصور في الشمال أو القمم العالية جدًا', badSnow === 0);
  ok('لا بحر داخل القارة — الماء الداخلي بحيرات فقط', innerSea === 0);
}

/* no rivers at all (user-confirmed): none declared, none carved, never wet */
ok('لا أنهار في الحقل نهائيًا — لا خطوط مائية منحوتة', WT.RIVERS.length === 0
  && WT.sample(5760, 24480).riverWet === 0 && WT.sample(5760, 24480).riverDist === Infinity);

/* coordinate migration round-trips (server 0..10000 unchanged) */
for (const [x, y] of [[0,0],[10000,10000],[5000,5000],[1234,8765],[9999,1],[42,4242]]){
  const w = WT.gameToWorld(x, y);
  const back = WT.worldToGame(w.x, w.z);
  assert(Math.abs(back.x - x) <= 1 && Math.abs(back.y - y) <= 1, `roundtrip ${x},${y} -> ${back.x},${back.y}`);
}
ok('إحداثيات اللعبة <-> العالم ذهابًا وإيابًا', true);
const ll = WT.gameToLatLon(5000, 5000);
ok('مركز العالم عند 0,0latlon ويطابق صيغة الخادم', ll.lat === 0 && ll.lon === 0
  && WT.gameToLatLon(0, 0).lat === 90 && WT.gameToLatLon(10000, 0).lon === 180);
const gp = WT.latLonToGame(24.7, 46.7);
const ll2 = WT.gameToLatLon(gp.x, gp.y);
ok('lat/lon roundtrip within tolerance', Math.abs(ll2.lat - 24.7) < 0.05 && Math.abs(ll2.lon - 46.7) < 0.05);

/* capital progression from existing nation data */
const tiers = [1, 3, 6, 11, 16, 21, 30].map(L => WT.capitalTier({ palaceLevel: L }));
ok(`مستويات العاصمة تصاعدية مع قصر اللاعب: ${tiers.join(',')}`,
  tiers[0] === 0 && tiers[6] === 5 && tiers.every((t, i) => i === 0 || t >= tiers[i - 1]));
ok('السكان والقوة يرفعان مستوى العاصمة', WT.capitalTier({ palaceLevel: 20, population: 60000, warPowerApprox: 30000 }) === 5);
ok('نصف قطر العاصمة يكبر مع المستوى', WT.capitalRadius(5) > WT.capitalRadius(0) * 1.8);
ok('نصف قطر العاصمة كبر ×15 مع الأرض (5443..11032)', WT.capitalRadius(0) > 5100 && WT.capitalRadius(5) > 10200);
ok('المستويات محصورة 0..5', WT.capitalTier({ palaceLevel: 999 }) === 5 && WT.capitalTier({}) === 0);

console.log(`\n✔✔ ${passed} terrain checks passed`);
console.log('biome distribution:', Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, +(100 * v / n).toFixed(1) + '%'])));
