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
ok('كل القيم محدودة والارتفاعات ضمن نطاق معقول', finite && minY < -5 && maxY > 42000 && maxY < 112000 /* Earth: Everest flank ~50000+ */);
ok('محيطات الأرض تشكل أغلب سطح الكوكب', frac('ocean') + frac('frozenSea') > 0.55 && frac('ocean') + frac('frozenSea') < 0.88);
ok(`وجود غابات خضراء (${(frac('forest') * 100).toFixed(1)}%)`, frac('forest') > 0.05);
ok(`وجود صحارٍ رملية وصخرية (${((frac('desert') + frac('rockyDesert')) * 100).toFixed(1)}%)`, frac('desert') + frac('rockyDesert') > 0.025);
ok(`وجود ثلج/${'مجمّد'} (${(frac('snow') * 100).toFixed(1)}%)`, frac('snow') > 0.03);
ok(`وجود جبال (${(frac('mountain') * 100).toFixed(1)}%)`, frac('mountain') > 0.003);
ok('وجود سهول خضراء وسافانا وتندرا', frac('grassland') > 0.01 && frac('savanna') > 0.003 && frac('tundra') > 0.001);
ok('وجود شواطئ على السواحل الحقيقية (مسح أدق)', (() => { let bc3 = 0; for (let gz3 = -216000; gz3 <= 216000; gz3 += 1080) for (let gx3 = -216000; gx3 <= 216000; gx3 += 1080) if (WT.classifyBiome(WT.sample(gx3, gz3)) === 'beach') bc3++; return bc3 > 0; })());

/* real-Earth geography (v3.6.103 experiment): every region where reality puts it */
const llW = (lon, lat) => [lon / 180 * 216000, -lat / 90 * 216000];
const biomeLL = (lon, lat) => { const w = llW(lon, lat); return WT.biomeAt(w[0], w[1]); };
const sampleLL = (lon, lat) => { const w = llW(lon, lat); return WT.sample(w[0], w[1]); };
ok('السعودية صحراء', ['desert', 'rockyDesert'].includes(biomeLL(46.7, 24.6)));
ok('الصحراء الكبرى صحراء', ['desert', 'rockyDesert'].includes(biomeLL(10, 23)));
ok('داخل أستراليا صحراء', ['desert', 'rockyDesert'].includes(biomeLL(134, -25)));
ok('ياقوتسك (سيبيريا) ثلج', biomeLL(129.7, 62) === 'snow');
ok('موسكو ثلجية/تندرا', ['snow', 'tundra'].includes(biomeLL(37.6, 55.7)));
ok('الهملايا قمم عالية', ['mountain', 'snow'].includes(biomeLL(84, 28.5)) && sampleLL(84, 28.5).y > 30000);
ok('جبال الأنديز جبلية', sampleLL(-70, -18).mountain > 0.4);
ok('جاوة (إندونيسيا) غابة استوائية', biomeLL(107.6, -7.2) === 'forest');
ok('بورنيو غابة', biomeLL(114, 1) === 'forest');
ok('الكونغو غابة', biomeLL(23, -1) === 'forest');
ok('لندن معتدلة خضراء', ['forest', 'grassland'].includes(biomeLL(-0.1, 51.5)));
ok('المحيط الهادي ماء', biomeLL(-150, 0) === 'ocean' && sampleLL(-150, 0).y < 0);
ok('بحيرة بايكال ماء', sampleLL(108, 53.8).y < 0 && sampleLL(108, 53.8).lakeInf > 0.5);
ok('بحيرة سوبيريور ماء', sampleLL(-88, 47).y < 0);
ok('أنتاركتيكا ثلج', biomeLL(90, -76) === 'snow');
ok('سيبيريا أبرد بكثير من جاوة', sampleLL(129.7, 62).temp < sampleLL(107.6, -7.2).temp - 0.4);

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
