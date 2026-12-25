/* External-world integration test without a browser:
   loads the REAL three.min.js geometry code + world-terrain.js +
   external-world.js + city3d.js delegation with a stub DOM/WebGL renderer,
   then mounts the continent, pumps frames, taps cities/empty land, runs a
   mapEffect and checks the migrated City3D APIs.
   Run: node tools/world/test-external.mjs */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';
import { createRequire } from 'node:module';

const root = new URL('../../', import.meta.url).pathname;
let passed = 0;
const ok = (name, cond) => { assert(cond, name); console.log('✔', name); passed++; };

/* ---------- fake DOM ---------- */
class FakeEl {
  constructor(tag){ this.tagName = (tag || 'div').toUpperCase(); this.style = {}; this.children = [];
    this.listeners = {}; this.parentNode = null; this.width = 0; this.height = 0; }
  appendChild(c){ c.parentNode = this; this.children.push(c); return c; }
  prepend(c){ c.parentNode = this; this.children.unshift(c); return c; }
  removeChild(c){ this.children = this.children.filter(x => x !== c); c.parentNode = null; return c; }
  addEventListener(t, f){ (this.listeners[t] || (this.listeners[t] = [])).push(f); }
  removeEventListener(){}
  setPointerCapture(){}
  getBoundingClientRect(){ return { left: 0, top: 0, width: this.clientWidth || 900, height: this.clientHeight || 600 }; }
  emit(t, e){ (this.listeners[t] || []).forEach(f => f(e)); }
}
function fakeCtx(){
  const t = {};
  return new Proxy(t, {
    get(obj, p){ if (p in obj) return obj[p]; return obj[p] = function(){}; },
    set(obj, p, v){ obj[p] = v; return true; },
  });
}
class FakeCanvas extends FakeEl {
  constructor(){ super('canvas'); this.width = 300; this.height = 150; }
  getContext(){ return fakeCtx(); }
}
const documentStub = {
  createElement(tag){ return tag === 'canvas' ? new FakeCanvas() : new FakeEl(tag); },
  createElementNS(ns, tag){ return new FakeEl(tag); },
  body: new FakeEl('body'),
};
let rafQueue = [];
global.window = globalThis;
global.document = documentStub;
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8, userAgent: 'node-test' }, configurable: true });
global.devicePixelRatio = 1;
global.matchMedia = () => ({ matches: false, addEventListener(){} });
global.CustomEvent = class { constructor(type){ this.type = type; } };
global.dispatchEvent = () => true;
global.addEventListener = () => {};
global.removeEventListener = () => {};
global.requestAnimationFrame = cb => { rafQueue.push(cb); return rafQueue.length; };
global.cancelAnimationFrame = () => {};
global.IntersectionObserver = class { constructor(){} observe(){} disconnect(){} };

/* ---------- real THREE, stub renderer ---------- */
const require = createRequire(import.meta.url);
const THREE = require(root + 'three.min.js');
global.THREE = THREE;
class FakeRenderer {
  constructor(){ this.domElement = new FakeCanvas(); this._pr = 1; this.renderCount = 0; this.shadowMap = { enabled: true, type: 0 }; }
  setPixelRatio(p){ this._pr = p; }
  getPixelRatio(){ return this._pr; }
  setClearColor(){}
  setSize(w, h){ this.domElement.width = w; this.domElement.height = h; }
  render(scene, cam){ this.renderCount++; scene.updateMatrixWorld(true); }
  dispose(){}
}
THREE.WebGLRenderer = FakeRenderer;

function loadScript(rel){
  const code = fs.readFileSync(root + rel, 'utf8');
  vm.runInThisContext(code, { filename: rel });
}
loadScript('world-terrain.js');
ok('world-terrain.js حمّل WorldTerrain', !!global.WorldTerrain);
loadScript('external-world.js');
ok('external-world.js حمّل ExternalWorld', !!global.ExternalWorld && typeof global.ExternalWorld.mountMap === 'function');
loadScript('city3d.js');
ok('city3d.js حمّل City3D مع mountCity سليمة', !!global.City3D && typeof global.City3D.mountCity === 'function' && typeof global.City3D.mountMap === 'function');

/* ---------- mount the continent through City3D (the real game path) ---------- */
const el = new FakeEl('div');
el.clientWidth = 900; el.clientHeight = 600;
const now = Date.now();
const pts = [
  { id: 1, me: true, name: 'عاصمتي', position: { x: 5000, y: 5000 }, coords: { x: 5000, y: 5000 },
    palaceLevel: 12, population: 60000, warPowerApprox: 30000, color: '#c0392b', theme: 'dubai', radar: { tier: 2 } },
  { id: 2, name: 'مدينة الصقر', position: { x: 5350, y: 4650 }, coords: { x: 5350, y: 4650 },
    palaceLevel: 3, population: 9000, warPowerApprox: 2400, color: '#2471a3', theme: 'classic',
    inboundAttack: { departAt: now - 30000, arriveAt: now + 60000, mode: 'combined', attackerPosition: { x: 5000, y: 5000 }, attackerCityId: 1 } },
  { id: 3, name: 'واحة الرمال', position: { x: 1667, y: 7833 }, coords: { x: 1667, y: 7833 }, /* SW desert */
    palaceLevel: 22, population: 80000, warPowerApprox: 41000, color: '#b9770e', theme: 'oasis', recentHitAt: now - 15000, damagePct: 34 },
  { id: 4, name: 'قلعة الثلج', position: { x: 4000, y: 667 }, coords: { x: 4000, y: 667 }, /* north frozen */
    palaceLevel: 8, population: 15000, warPowerApprox: 7000, color: '#2e86c1', theme: 'mountain', underPeace: true },
  { id: 5, name: 'حصن القمم', position: { x: 2000, y: 3667 }, coords: { x: 2000, y: 3667 }, /* NW mountains */
    palaceLevel: 17, population: 30000, warPowerApprox: 15000, color: '#616a6b', theme: 'mountain' },
  { id: 'base9', isBase: true, name: '🏕️ قاعدتي', position: { x: 5650, y: 5450 }, coords: { x: 5650, y: 5450 },
    palaceLevel: 4, warPowerApprox: 1800, color: '#1e8449', status: 'active' },
];
let selected = null, emptyTap = null, picked = null, ownTap = 0;
const mounted = global.City3D.mountMap(el, pts, null, null, {
  onSelect: (id, x, y) => { selected = { id, x, y }; },
  onOwn: () => { ownTap++; },
  onEmptyPoint: (x, y) => { emptyTap = { x, y }; },
  onPickPoint: (x, y, lat, lon) => { picked = { x, y, lat, lon }; },
  selectedId: 2,
});
ok('City3D.mountMap أعاد true عبر العالم الخارجي', mounted === true);
ok('ExternalWorld مثبّت', global.ExternalWorld.mounted());

const base = performance.now();
function pump(frames){
  for (let i = 0; i < frames; i++){
    const q = rafQueue; rafQueue = [];
    q.forEach(cb => cb(base + i * 16 + 16));
  }
}
pump(6);
const stats = global.City3D.getWorldStats();
console.log('   stats:', stats);
ok('إحصاءات العالم: ٦ مواقع (مدن+قاعدة)', stats && stats.cities === 6);
ok('تضاريس مقسمة ٦٤ قطعة', stats && stats.chunks === 64);
ok('أشجار منظمة بثلث العدد القديم تقريبًا (هدف الجودة العالية 4300)', stats && stats.trees > 2500 && stats.trees <= 4300);
ok('أشجار قطبية بيضاء وأشجار نخل موجودة بأنواع مستقلة', stats && stats.frost > 0 && stats.palms > 0);
ok('لا أحجار متناثرة في الخريطة (الحجر عند الحجّارين فقط) وشجيرات مثبّتة', stats && stats.rocks === 0 && stats.bushes > 100);
ok('مجموعات الحطّابين: 5 مجموعات شجر مظلي متلاصق عند الأطراف، كوخ واحد لكل مجموعة', stats && stats.lumberClusters === 5);
ok('كهف كبير واحد في كل سلسلة جبلية حقيقية (34) وبدون مبانٍ صغيرة متناثرة', stats && stats.caves === 34 && stats.mines === 0);
ok('خمسة من كل مهنة فقط وكل معلم فوقه اسمه: كهوف+آبار4+أكواخ5+حجّارون5+صيادون5+سوق1', stats && stats.landmarks === stats.caves + 20);

/* view internals: terrain seams/capitals/proxies real */
const view = global.ExternalWorld._viewForTest();
ok('شبكة ارتفاعات كاملة بلا فواصل', !!view.grid && view.grid.heights.length === 769 * 769);
ok('لكل موقع وكيل نقر (proxy) وموضع مدينة', view.cityProxies.length === 6 && view.cityPos.me && view.cityPos[2] && view.cityPos['base9']);
ok('موضع الذات عند إحداثيات الخادم المحوّلة', Math.abs(view.cityPos.me.x) < 0.01 && Math.abs(view.cityPos.me.z) < 0.01);
ok('عواصم مربعة ×15 مع الأرض: نصف قطر الكبرى تجاوز 4500 وحدة', view.citySites[3] && view.citySites[3].R > 4500 && view.citySites[2] && view.citySites[2].R > 2700);
let triCount = 0, nanVerts = 0;
view.terrainMeshes.forEach(m => {
  const p = m.geometry.attributes.position.array;
  triCount += (m.geometry.index ? m.geometry.index.count : p.length / 3) / 3;
  for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) nanVerts++;
});
ok(`مثلثات التضاريس بلا NaN (${Math.round(triCount)} مثلث)`, triCount > 60000 && nanVerts === 0);
let borderWall = null;
view.terrainGroup.traverse(o => { if (o.name === 'borderWall') borderWall = o; });
ok('وضع الأرض: لا سور حدودي مربع فوق المحيطات والأقطاب', !borderWall);
let decorMesh = null;
view.terrainGroup.traverse(o => { if (o.name === 'decorations') decorMesh = o; });
ok('زخارف بصرية (مناجم/كهوف/آبار/أكواخ) مثبّتة', !!decorMesh && decorMesh.geometry.attributes.position.count > 2000);
ok('ملصقات الاسم والقوة: مدينتك دائمًا + المدينة المختارة فقط', view._labels.length === 2);
ok('أضواء أرضية حقيقية تُسند لأقرب العواصم ليلًا (توهج على الأرض حولها)', view.nightPool && view.nightPool.length >= 2);
const dn = global.ExternalWorld.dayNightAt;
ok('دورة ليل/نهار 720ث: ليل طويل كامل منتصفه والنهار ممتد، وغروب/شروق واضحان', dn(500).night > 0.9 && dn(60).night < 0.05 && dn(330).dusk > 0.8 && dn(700).night < 0.05 && dn(700).dusk > 0.4);
/* capital geometry: merged batches built (near LOD objects exist) */
let lodNear = 0, meshCount = 0, capitalVerts = 0;
view.capitalGroup.traverse(o => { if (o.isLOD) lodNear++; if (o.isMesh && o.geometry && o.geometry.attributes.position){ meshCount++; capitalVerts += o.geometry.attributes.position.count; } });
ok(`عواصم بـLOD ومشات مضغوطة (LOD=${lodNear} meshes=${meshCount} verts=${capitalVerts})`, lodNear >= 5 && meshCount > 20 && capitalVerts > 20000);

/* camera: focus APIs migrate to the flat world */
const before = { ...global.City3D.getGlobeState() };
global.City3D.focusPoint(5350, 4650);
await new Promise(r => setTimeout(r, 980)); /* flyTo is wall-clock based, like a real browser */
pump(4);
const after = global.City3D.getGlobeState();
ok('focusPoint نقل الكاميرا قرب المدينة المستهدفة', Math.abs(after.tx - 15120) < 540 && Math.abs(after.tz - (-15120)) < 540 && after.dist < before.dist + 10);
global.City3D.focusSelf();
await new Promise(r => setTimeout(r, 980));
pump(4);
const home = global.City3D.getGlobeState();
ok('focusSelf أعاد الكاميرا لمدينتك', Math.abs(home.tx) < 5 && Math.abs(home.tz) < 5);
pump(14);
const homeStill = global.City3D.getGlobeState();
ok('الكاميرا ثابتة تمامًا بعد الاستقرار (بلا أي اهتزاز)', Math.abs(homeStill.tx - home.tx) < 0.05 && Math.abs(homeStill.tz - home.tz) < 0.05);
/* camera datum: panning over a mountain must never lift the camera —
   only the player's zoom/flight may re-ground its aim height */
pump(46); /* let the flight-end re-grounding ease settle completely */
const dyHome = view.rig.dy, camYHome = view.camera.position.y;
view.rig.tx = view.rig.gx = 100800; view.rig.tz = view.rig.gz = -67200; /* Himalaya (lon 84, lat 28: ground ~47000 in Earth mode) */
pump(6);
ok('تحريك الكاميرا فوق الجبال لا يرفع ارتفاعها تلقائيًا', Math.abs(view.rig.dy - dyHome) < 0.05 && Math.abs(view.camera.position.y - camYHome) < 0.05);
for (var wi = 0; wi < 14; wi++) view.renderer.domElement.emit('wheel', { clientX: 450, clientY: 300, deltaY: -240, timeStamp: performance.now(), preventDefault: function(){} }); /* real wheel ticks */
pump(90);
ok('التقريب بالعجلة (فعل اللاعب) يعيد ضبط ارتفاع الكاميرا على أرض الهدف', view.rig.dy > dyHome + 3000);
global.City3D.resetGlobeView();
await new Promise(r => setTimeout(r, 920));
pump(4);

/* tap handling through the real pointer pipeline on the canvas */
const canvas = view.renderer.domElement;
function tap(x, y){
  canvas.emit('pointerdown', { pointerId: 1, clientX: x, clientY: y, timeStamp: performance.now() });
  canvas.emit('pointerup', { pointerId: 1, clientX: x, clientY: y, timeStamp: performance.now() });
  pump(2);
}
tap(450, 300); /* centre = own capital proxy */
ok('نقر العاصمة الذاتية يستدعي onOwn', ownTap >= 1);
selected = null;
tap(90, 540); /* far corner: empty land/water — a quick tap must NOT open anything */
ok('ضغطة قصيرة على أرض فارغة لا تفتح النقل ولا المعسكر', emptyTap === null);
async function tapLong(x, y){
  canvas.emit('pointerdown', { pointerId: 1, clientX: x, clientY: y, timeStamp: performance.now() });
  await new Promise(r => setTimeout(r, 680)); /* hold still past the 600ms long-press */
  canvas.emit('pointerup', { pointerId: 1, clientX: x, clientY: y, timeStamp: performance.now() });
  pump(2);
}
await tapLong(90, 540);
ok(`ضغطة مطوّلة على مكان فارغ تعطي إحداثيات لعبة صالحة ${emptyTap ? JSON.stringify(emptyTap) : ''}`,
  emptyTap && emptyTap.x >= 0 && emptyTap.x <= 10000 && emptyTap.y >= 0 && emptyTap.y <= 10000);
global.City3D.setPickMode(true);
await tapLong(450, 310);
ok('وضع النقل onPickPoint بـlat/lon متسقين', picked && picked.lat >= -90 && picked.lat <= 90 && picked.lon >= -180 && picked.lon <= 180
  && Math.abs(picked.x - 5000) < 900 && Math.abs(picked.y - 5000) < 900);

/* camera field test for the RESTORED pre-3.6.97 glide model (user: back to
   the camera before the last two edits; he will refine it himself):
   simulated drag — aim height frozen, steps bounded, velocity tracked, and
   on release a speed-capped glide decays smoothly to a complete stop */
global.City3D.resetGlobeView();
await new Promise(r => setTimeout(r, 920));
pump(160); /* flight + re-ground fully settled */
const dragDy = view.rig.dy;
const dragSamples = [];
canvas.emit('pointerdown', { pointerId: 1, clientX: 450, clientY: 300, timeStamp: performance.now() });
const tDrag0 = performance.now();
for (let di = 1; di <= 30; di++){
  canvas.emit('pointermove', { pointerId: 1, clientX: 450 - di * 10, clientY: 300 + di * 6, timeStamp: tDrag0 + di * 16 });
  pump(1);
  dragSamples.push({ x: view.rig.tx, z: view.rig.tz });
}
ok('سحب الكاميرا: ارتفاع الهدف مجمّد تمامًا طوال السحب (بلا أي رج)', view.rig.dy === dragDy);
let maxStep = 0;
for (let di = 1; di < dragSamples.length; di++)
  maxStep = Math.max(maxStep, Math.hypot(dragSamples[di].x - dragSamples[di-1].x, dragSamples[di].z - dragSamples[di-1].z));
ok(`سحب الكاميرا: كل خطوة إطار محدودة بلا قفزات (أقصى خطوة ${Math.round(maxStep)})`, maxStep > 0 && maxStep < view.rig.dist * 0.2);
const upTx = view.rig.tx, upTz = view.rig.tz;
canvas.emit('pointerup', { pointerId: 1, clientX: 150, clientY: 480, timeStamp: performance.now() });
pump(3);
ok('لحظة الإفلات: سرعة الانزلاق محفوظة (انزلاق ناعم محدود السرعة ثم يخمد)', Math.hypot(view.rig.vx || 0, view.rig.vz || 0) > 100);
pump(400); /* ≈6.4s of frames: still perfectly still */
const restA = { x: view.camera.position.x, y: view.camera.position.y, z: view.camera.position.z, tx: view.rig.tx, tz: view.rig.tz };
pump(120);
ok('بعد خمود الانزلاق: الكاميرا تستقر تمامًا في مكانها ولا تنجرف بعدها أبدًا', Math.hypot(view.camera.position.x - restA.x, view.camera.position.y - restA.y, view.camera.position.z - restA.z) < 0.01 && view.rig.tx === restA.tx && view.rig.tz === restA.tz);

/* globe phase (Earth mode): wheeling out past the flat limit dives to the
   planet (preloaded at mount); wheeling back in dives onto the region */
view.rig.gd = view.rig.dist = 207000; /* CAM_MAX */
for (var gw1 = 0; gw1 < 4; gw1++) canvas.emit('wheel', { clientX: 450, clientY: 300, deltaY: 240, timeStamp: performance.now(), preventDefault: function(){} });
await new Promise(r => setTimeout(r, 320));
ok('التكبير الخارجي أقصى حد: الانتقال للكرة الأرضية المحمّلة مسبقًا', view._phase === 'globe' && view.globeGroup && view.globeGroup.visible && view.terrainGroup && !view.terrainGroup.visible);
pump(10);
for (var gw2 = 0; gw2 < 16; gw2++) canvas.emit('wheel', { clientX: 450, clientY: 300, deltaY: -240, timeStamp: performance.now(), preventDefault: function(){} });
await new Promise(r => setTimeout(r, 320));
ok('التكبير الداخلي من الكرة: غوص عائد للعالم السطحي', view._phase === 'flat' && view.terrainGroup.visible && !view.globeGroup.visible);
global.City3D.resetGlobeView();
await new Promise(r => setTimeout(r, 920));
pump(120);

/* highlight migration */
global.City3D.highlightPoint(5350, 4650);
ok('highlightPoint يخزن نقطة اللعبة', (global.City3D.getTapHighlight() || {}).x === 5350);
global.City3D.clearHighlight();
ok('clearHighlight يمسحها', global.City3D.getTapHighlight() === null);

/* mapEffect migrates: missiles/jets/tanks scene registers as active effect */
global.City3D.mapEffect('combined', 2, 'missile', { fire: true, defensePct: 0.5 });
ok('mapEffect سجل مشهد هجوم نشطًا', global.City3D.getActiveEffects() >= 1);
pump(10);
ok('نار المدينة مسجلة بعد الضربة', (global.City3D.getCityFires()[2] || 0) > 0);

/* rebuild safety: same pts again = no crash, quality change rebuilds vegetation */
global.City3D.setQuality('low');
global.City3D.mountMap(el, pts, null, null, {});
pump(4);
const statsLow = global.City3D.getWorldStats();
ok(`الجودة المنخفضة خفّضت النباتات (${statsLow.trees})`, statsLow.trees < stats.trees);
global.City3D.setQuality('auto');

/* internal city untouched API surface */
ok('City3D.mountCity ما زال موجودًا (المدينة الداخلية)', typeof global.City3D.mountCity === 'function');
ok('City3D.resetCityView ما زال موجودًا', typeof global.City3D.resetCityView === 'function');

console.log(`\n✔✔ ${passed} external-world integration checks passed`);
