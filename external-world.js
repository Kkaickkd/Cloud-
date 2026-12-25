/* البقاء للأقوى — External World (Stage 1-3): a massive continuous continent
   replaces the old globe as the world map. Deterministic terrain fields come
   from world-terrain.js; this file renders chunked terrain, water (sea + lakes only — no rivers),
   instanced vegetation/rocks, progression capitals per nation, strategy
   pan/zoom camera and the migrated attack/march visuals.

   Migration contract (Stage 2): window.City3D.mountMap / mapEffect /
   focusPoint / focusSelf / setPickMode / highlightPoint delegate here first
   and fall back to the untouched globe code in city3d.js on failure. The
   internal player city (mountCity, city-world.js, city-scene.js) is never
   touched by this module. Server data (positions 0..10000, palaceLevel,
   population, warPowerApprox, damagePct, inbound/returning attacks, bases)
   is consumed unchanged. */
(function(){
'use strict';
if (typeof THREE === 'undefined' || typeof WorldTerrain === 'undefined') return;
var WT = window.WorldTerrain;
var clamp = WT.clamp, clamp01 = WT.clamp01, lerp = WT.lerp, smoothstep = WT.smoothstep;
var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
var lowEnd = (navigator.hardwareConcurrency || 8) <= 4;
var WORLD = WT.WORLD_UNITS, HALF = WT.HALF;
var SCW = 15, HSF = 20; /* similarity carry: land x15 horizontal, relief x20 vertical (user) */

function mulberry(seed){
  var a = seed >>> 0;
  return function(){
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s){
  var h = 2166136261;
  s = String(s);
  for (var i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function fmtPow(n){
  n = Math.round(n || 0);
  if (n >= 10000) return Math.round(n / 1000) + 'k';
  return String(n);
}
function parseColor(c, fallback){
  try { return new THREE.Color(c || fallback); } catch (e){ return new THREE.Color(fallback || '#b0803a'); }
}
var _colCache = {};
function colArr(c){
  var key = String(c);
  if (!_colCache[key]){
    var col = parseColor(c, '#cccccc');
    _colCache[key] = [col.r, col.g, col.b];
  }
  return _colCache[key];
}

/* ---------------- shared geometry / materials ---------------- */
/* deterministic vertex jitter by position hash: coincident vertices move
   together, so shared edges/knots never crack. Gives canopies/rocks a
   hand-made organic silhouette instead of perfect primitives. */
function jitterGeo(geo, amt, seed){
  var pos = geo.attributes.position;
  var vx = 0, vy = 0, vz = 0;
  for (var i = 0; i < pos.count; i++){
    vx = pos.getX(i); vy = pos.getY(i); vz = pos.getZ(i);
    var rx = Math.round(vx * 91), ry = Math.round(vy * 91), rz = Math.round(vz * 91);
    var d = 1 + (WT.hashInt(rx, ry + rz, seed) - 0.5) * amt;
    var d2 = 1 + (WT.hashInt(ry, rz + rx, seed + 7) - 0.5) * amt * 0.55;
    pos.setXYZ(i, vx * d, vy * d * d2, vz * d);
  }
  geo.computeVertexNormals();
  return geo;
}
function sharedGeo(g){ g.userData.shared = true; return g; }
var GEO = {
  box: sharedGeo(new THREE.BoxGeometry(1, 1, 1)),
  cyl: sharedGeo(new THREE.CylinderGeometry(0.5, 0.5, 1, 10)),
  cyl6: sharedGeo(new THREE.CylinderGeometry(0.5, 0.52, 1, 6)),
  cone: sharedGeo(new THREE.CylinderGeometry(0.02, 0.5, 1, 10)),
  cone4: sharedGeo(new THREE.CylinderGeometry(0.02, 0.72, 1, 4)),
  sphere: sharedGeo(new THREE.SphereGeometry(0.5, 12, 8)),
  ico: sharedGeo(new THREE.IcosahedronGeometry(0.62, 0)),
  dode: sharedGeo(new THREE.DodecahedronGeometry(0.62, 0)),
};
(function(){
  var prism = new THREE.CylinderGeometry(0.577, 0.577, 1, 3, 1);
  prism.rotateX(Math.PI / 2); prism.rotateZ(Math.PI); /* apex up, ridge along Z */
  GEO.prism = sharedGeo(prism);
  var trunk = new THREE.CylinderGeometry(0.09, 0.15, 1, 5); trunk.translate(0, 0.5, 0);
  GEO.trunk = sharedGeo(trunk);
  var pineTop = new THREE.ConeGeometry(0.55, 1.7, 7); pineTop.translate(0, 1.55, 0);
  GEO.pineTop = sharedGeo(pineTop);
  var pineTop2 = new THREE.ConeGeometry(0.42, 1.25, 7); pineTop2.translate(0, 2.3, 0);
  GEO.pineTop2 = sharedGeo(pineTop2);
  var pineTop3 = new THREE.ConeGeometry(0.27, 0.95, 7); pineTop3.translate(0, 2.95, 0);
  GEO.pineTop3 = sharedGeo(pineTop3);
  var broadTop = new THREE.SphereGeometry(0.82, 8, 6);
  broadTop.scale(1, 0.85, 1); broadTop.translate(0, 1.72, 0);
  GEO.broadTop = sharedGeo(jitterGeo(broadTop, 0.34, 5));
  var palmTop = new THREE.SphereGeometry(0.72, 8, 5); palmTop.scale(1.3, 0.36, 1.3); palmTop.translate(0, 2.4, 0);
  GEO.palmTop = sharedGeo(jitterGeo(palmTop, 0.3, 9));
  var bush = new THREE.SphereGeometry(0.45, 7, 5); bush.scale(1.25, 0.7, 1.25); bush.translate(0, 0.32, 0);
  GEO.bush = sharedGeo(jitterGeo(bush, 0.42, 13));
  GEO.dode = sharedGeo(jitterGeo(new THREE.DodecahedronGeometry(0.62, 0), 0.3, 21));
  GEO.ringFlat = sharedGeo(new THREE.RingGeometry(0.78, 1.0, 48).rotateX(-Math.PI / 2));
  var jetBody = new THREE.ConeGeometry(0.32, 2.6, 8); jetBody.rotateX(Math.PI / 2);
  GEO.jetBody = sharedGeo(jetBody);
  var missileBody = new THREE.CylinderGeometry(0.22, 0.26, 2.4, 8); missileBody.rotateX(Math.PI / 2);
  GEO.missileBody = sharedGeo(missileBody);
  var missileTip = new THREE.ConeGeometry(0.22, 0.9, 8); missileTip.rotateX(Math.PI / 2);
  GEO.missileTip = sharedGeo(missileTip);
})();
function sharedMat(m){ m.userData.shared = true; return m; }
var MAT = {
  vc: sharedMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide })),
  texCity: sharedMat(new THREE.MeshStandardMaterial({ map: facadeAtlasTex(), vertexColors: true, roughness: 0.92, metalness: 0.02 })),
  vcWindow: sharedMat(new THREE.MeshBasicMaterial({ vertexColors: true })),
  trunk: sharedMat(new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 })),
  canopy: sharedMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 })),
  rock: sharedMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true })),
  terrain: sharedMat(new THREE.MeshStandardMaterial({ vertexColors: true, map: detailTexture(), roughness: 1, metalness: 0 })),
  proxy: sharedMat(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true })),
  smoke: sharedMat(new THREE.MeshLambertMaterial({ color: 0x4a4238, transparent: true, opacity: 0.5, depthWrite: false })),
  jet: sharedMat(new THREE.MeshStandardMaterial({ color: 0x9fb4c8, roughness: 0.55, metalness: 0.35 })),
  jetDark: sharedMat(new THREE.MeshStandardMaterial({ color: 0x2c4a66, roughness: 0.6, metalness: 0.3 })),
  missile: sharedMat(new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.4, metalness: 0.4 })),
  missileTip: sharedMat(new THREE.MeshStandardMaterial({ color: 0xd9481f, roughness: 0.5, metalness: 0.2 })),
  tank: sharedMat(new THREE.MeshStandardMaterial({ color: 0x4a5a3a, roughness: 0.85, metalness: 0.15 })),
  tankDark: sharedMat(new THREE.MeshStandardMaterial({ color: 0x2c3520, roughness: 0.85, metalness: 0.15 })),
  gold: sharedMat(new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.95 })),
  cityLights: sharedMat(new THREE.PointsMaterial({ color: 0xffc46b, size: 42, sizeAttenuation: true,
    transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false })), /* shared by every capital; ramped up after dark */
};
function disposeGroup(root){
  if (!root) return;
  root.traverse(function(o){
    if (o.isInstancedMesh) o.dispose();
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    var ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    ms.forEach(function(m){
      if (m.userData && m.userData.shared) return;
      if (m.map && m.map.userData && m.map.userData.own) m.map.dispose();
      m.dispose();
    });
  });
}

/* ---------------- procedural canvas textures ----------------
   Same philosophy as the internal city (city-scene.js): every surface
   detail is painted on canvases at runtime — facade atlas, ground grain,
   water normals, cloud puffs, particle sprites. No external assets.
   Gradient helpers degrade gracefully on stubbed canvas contexts. */
function linGrad(g, x0, y0, x1, y1, stops){
  try {
    var gr = g.createLinearGradient(x0, y0, x1, y1);
    if (!gr || !gr.addColorStop) return null;
    for (var i = 0; i < stops.length; i++) gr.addColorStop(stops[i][0], stops[i][1]);
    return gr;
  } catch (e) { return null; }
}
function radGrad(g, x, y, r, stops){
  try {
    var gr = g.createRadialGradient(x, y, 0, x, y, r);
    if (!gr || !gr.addColorStop) return null;
    for (var i = 0; i < stops.length; i++) gr.addColorStop(stops[i][0], stops[i][1]);
    return gr;
  } catch (e) { return null; }
}
function speckle(g, px, py, w, h, n, rng, alpha){
  for (var i = 0; i < n; i++){
    g.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,' + alpha + ')' : 'rgba(255,255,255,' + alpha + ')';
    g.fillRect(px + rng() * w, py + rng() * h, 1.4, 1.4);
  }
}
/* ground micro-grain multiplied over the terrain vertex colours */
function detailTexture(){
  if (detailTexture._t) return detailTexture._t;
  var cv = document.createElement('canvas'); cv.width = cv.height = 256;
  var g = cv.getContext('2d');
  var rng = mulberry(4711);
  g.fillStyle = '#dbdbdb'; g.fillRect(0, 0, 256, 256);
  for (var i = 0; i < 46; i++){
    var x = rng() * 256, y = rng() * 256, r = 12 + rng() * 42;
    var gr = radGrad(g, x, y, r, rng() < 0.5
      ? [[0, 'rgba(72,60,42,0.10)'], [1, 'rgba(72,60,42,0)']]
      : [[0, 'rgba(255,255,255,0.10)'], [1, 'rgba(255,255,255,0)']]);
    if (gr){ g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.29); g.fill(); }
  }
  speckle(g, 0, 0, 256, 256, 3400, rng, 0.09);
  speckle(g, 0, 0, 256, 256, 1200, rng, 0.15);
  var t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.userData.own = false;
  detailTexture._t = t;
  return t;
}
/* One facade cell (128px = 2 floors of ~2.9 world units): speckled plaster
   or stone courses, cornice, floor band, plinth, framed reflective windows
   (a few warmly lit). Vertically tileable: window rows repeat per floor. */
function drawFacadeCell(g, px, py, pal, rng, variant){
  g.fillStyle = pal.base; g.fillRect(px, py, 128, 128);
  speckle(g, px, py, 128, 128, 380, rng, 0.06);
  if (pal.courses){
    g.fillStyle = 'rgba(0,0,0,0.17)';
    for (var y = 16; y < 128; y += 16) g.fillRect(px, py + y, 128, 1.4);
    g.fillStyle = 'rgba(0,0,0,0.10)';
    for (var r = 0; r < 8; r++){
      var off = (r % 2) * 21;
      for (var x = off; x < 128; x += 42) g.fillRect(px + x, py + r * 16, 1.4, 16);
    }
  }
  g.fillStyle = pal.trim; g.fillRect(px, py, 128, 7);
  g.fillStyle = 'rgba(0,0,0,0.15)'; g.fillRect(px, py + 63, 128, 2.5);
  g.fillStyle = pal.dark; g.fillRect(px, py + 114, 128, 14);
  g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(px, py + 114, 128, 1.6);
  var colsX = variant ? [10, 38, 66, 94] : [18, 53, 88];
  var rowsY = variant ? [14, 78] : [16, 80];
  var ww = variant ? 18 : 22, wh = variant ? 26 : 30;
  rowsY.forEach(function(wy){
    colsX.forEach(function(wx){
      var X = px + wx, Y = py + wy;
      g.fillStyle = pal.trim; g.fillRect(X - 2.5, Y - 2.5, ww + 5, wh + 5);
      var lit = rng() < 0.16;
      var gr = linGrad(g, X, Y, X, Y + wh, lit
        ? [[0, '#f2c877'], [1, '#c9933f']]
        : [[0, '#6d869e'], [0.45, '#3d5468'], [1, '#26363f']]);
      g.fillStyle = gr || (lit ? '#d9a84e' : '#3a5064');
      g.fillRect(X, Y, ww, wh);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(X + ww / 2 - 1, Y, 2, wh);
      g.fillRect(X, Y + wh / 2 - 1, ww, 2);
      g.fillStyle = pal.trim; g.fillRect(X - 3.5, Y + wh + 2.5, ww + 7, 3);
    });
  });
}
function drawRoofCell(g, px, py, kind, rng){
  var base = kind === 8 ? '#8f563c' : kind === 9 ? '#4c565f' : kind === 10 ? '#dbbe8c'
    : kind === 11 ? '#b2aea6' : kind === 12 ? '#edf2f6' : '#8f8a80';
  g.fillStyle = base; g.fillRect(px, py, 128, 128);
  speckle(g, px, py, 128, 128, 300, rng, 0.07);
  if (kind === 8){ /* clay tile arcs */
    g.lineWidth = 3;
    for (var r = 0; r < 9; r++){
      var yy = py + 8 + r * 15, off = (r % 2) * 14;
      for (var x = -14; x < 128; x += 28){
        g.strokeStyle = 'rgba(60,32,18,0.5)';
        g.beginPath(); g.arc(px + x + off + 14, yy + 10, 13, Math.PI, 0); g.stroke();
        g.strokeStyle = 'rgba(255,220,190,0.16)';
        g.beginPath(); g.arc(px + x + off + 14, yy + 9, 12, Math.PI * 1.15, Math.PI * 1.7); g.stroke();
      }
    }
  } else if (kind === 9){ /* slate shingles */
    for (var r2 = 0; r2 < 8; r2++){
      var y2 = py + r2 * 16, o2 = (r2 % 2) * 16;
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(px, y2 + 14, 128, 2);
      g.fillStyle = 'rgba(255,255,255,0.10)';
      for (var x2 = -16; x2 < 128; x2 += 32) g.fillRect(px + x2 + o2, y2, 1.6, 16);
    }
  } else if (kind === 13){ /* stone blocks */
    g.fillStyle = 'rgba(0,0,0,0.20)';
    for (var r3 = 0; r3 < 8; r3++){
      var y3 = py + r3 * 16, o3 = (r3 % 2) * 21;
      g.fillRect(px, y3, 128, 1.6);
      for (var x3 = o3; x3 < 128; x3 += 42) g.fillRect(px + x3, y3, 1.6, 16);
    }
  } else if (kind === 11){ /* concrete stains */
    for (var i = 0; i < 14; i++){
      var sx = px + rng() * 110, sy = py + rng() * 110;
      g.fillStyle = 'rgba(60,58,50,0.08)';
      g.fillRect(sx, sy, 10 + rng() * 26, 6 + rng() * 14);
    }
  }
}
/* 4x4 atlas, 128px cells. Rows below are in UV space (row 0 = canvas
   bottom, since CanvasTexture flipY): facades 0-7 (style x2 variants),
   roofs 8 tile, 9 slate, 10 sand flat, 11 concrete, 12 snow, 13 stone,
   14-15 spare. No mipmaps + LinearFilter, exactly like the internal city. */
function facadeAtlasTex(){
  if (facadeAtlasTex._t) return facadeAtlasTex._t;
  var cv = document.createElement('canvas'); cv.width = cv.height = 1024;
  var g = cv.getContext('2d');
  g.scale(2, 2); /* draw the 512 atlas at 2x: crisper facades in close-up */
  var pals = {
    green:    { base: '#e9ddc2', dark: '#c6b894', trim: '#f6efdd' },
    desert:   { base: '#dfc294', dark: '#bd9c66', trim: '#f0dcba', courses: true },
    snow:     { base: '#dde4ea', dark: '#b3c2ce', trim: '#f2f6fa', courses: true },
    mountain: { base: '#a49e92', dark: '#7a7468', trim: '#c9c3b6', courses: true },
  };
  var order = ['green', 'desert', 'snow', 'mountain'];
  for (var v = 0; v < 2; v++) for (var si = 0; si < 4; si++){
    var cell = si * 2 + v;
    drawFacadeCell(g, (cell % 4) * 128, (3 - Math.floor(cell / 4)) * 128,
      pals[order[si]], mulberry(500 + cell * 17), v);
  }
  for (var rc = 8; rc < 16; rc++)
    drawRoofCell(g, (rc % 4) * 128, (3 - Math.floor(rc / 4)) * 128, rc, mulberry(900 + rc * 7));
  var t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.userData.own = false;
  facadeAtlasTex._t = t;
  return t;
}
/* soft cumulus puff card: clustered blobs, shaded belly, lit top */
function cloudTexture(seed){
  cloudTexture._c = cloudTexture._c || {};
  if (cloudTexture._c[seed]) return cloudTexture._c[seed];
  var cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  var g = cv.getContext('2d');
  var rng = mulberry(seed * 131 + 7);
  for (var i = 0; i < 52; i++){
    var cx = 28 + rng() * 200;
    var spread = 1 - Math.abs(cx - 128) / 128;
    var cy = 84 - rng() * 30 * spread - rng() * 10;
    var r = (14 + rng() * 30) * (0.55 + spread * 0.6);
    var gr = radGrad(g, cx, cy, r, [[0, 'rgba(255,255,255,0.55)'], [0.6, 'rgba(255,255,255,0.28)'], [1, 'rgba(255,255,255,0)']]);
    if (gr){ g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r, 0, 6.29); g.fill(); }
  }
  try { g.globalCompositeOperation = 'source-atop'; } catch (e){}
  var shade = linGrad(g, 0, 128, 0, 30, [[0, 'rgba(126,146,172,0.42)'], [0.55, 'rgba(160,178,200,0.10)'], [1, 'rgba(190,206,226,0)']]);
  if (shade){ g.fillStyle = shade; g.fillRect(0, 0, 256, 128); }
  var lite = linGrad(g, 0, 20, 0, 90, [[0, 'rgba(255,255,255,0.30)'], [1, 'rgba(255,255,255,0)']]);
  if (lite){ g.fillStyle = lite; g.fillRect(0, 0, 256, 128); }
  try { g.globalCompositeOperation = 'source-over'; } catch (e){}
  var t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.own = false;
  cloudTexture._c[seed] = t;
  return t;
}
/* particle sprite: hard bright core for fire, lumpy soft puff for smoke */
function puffTexture(kind){
  puffTexture._c = puffTexture._c || {};
  if (puffTexture._c[kind]) return puffTexture._c[kind];
  var cv = document.createElement('canvas'); cv.width = cv.height = 128;
  var g = cv.getContext('2d');
  if (kind === 'fire'){
    var gr = radGrad(g, 64, 64, 62, [[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.62)'], [0.7, 'rgba(255,255,255,0.18)'], [1, 'rgba(255,255,255,0)']]);
    if (gr){ g.fillStyle = gr; g.fillRect(0, 0, 128, 128); }
    else { g.fillStyle = '#ffffff'; g.beginPath(); g.arc(64, 64, 40, 0, 6.29); g.fill(); }
  } else {
    var rng = mulberry(99);
    g.fillStyle = 'rgba(255,255,255,0)';
    for (var i = 0; i < 11; i++){
      var cx = 64 + (rng() - 0.5) * 44, cy = 64 + (rng() - 0.5) * 44, r = 18 + rng() * 26;
      var gr2 = radGrad(g, cx, cy, r, [[0, 'rgba(255,255,255,0.34)'], [1, 'rgba(255,255,255,0)']]);
      if (gr2){ g.fillStyle = gr2; g.beginPath(); g.arc(cx, cy, r, 0, 6.29); g.fill(); }
    }
  }
  var t = new THREE.CanvasTexture(cv);
  t.userData.own = false;
  puffTexture._c[kind] = t;
  return t;
}
/* tileable water normal map derived from a soft-blotch height field */
function waterNormalTexture(){
  if (waterNormalTexture._t) return waterNormalTexture._t;
  var S = 256;
  var cv = document.createElement('canvas'); cv.width = cv.height = S;
  var g = cv.getContext('2d');
  var t = null;
  try {
    g.fillStyle = '#7a7a7a'; g.fillRect(0, 0, S, S);
    var rng = mulberry(2024);
    for (var i = 0; i < 520; i++){
      var x = rng() * S, y = rng() * S, r = 8 + rng() * 30, v = 90 + Math.floor(rng() * 120);
      var offs = [[x, y]];
      if (x < r) offs.push([x + S, y]); if (x > S - r) offs.push([x - S, y]);
      if (y < r) offs.push([x, y + S]); if (y > S - r) offs.push([x, y - S]);
      for (var q = 0; q < offs.length; q++){
        var gr = radGrad(g, offs[q][0], offs[q][1], r, [[0, 'rgba(' + v + ',' + v + ',' + v + ',0.5)'], [1, 'rgba(' + v + ',' + v + ',' + v + ',0)']]);
        if (gr){ g.fillStyle = gr; g.beginPath(); g.arc(offs[q][0], offs[q][1], r, 0, 6.29); g.fill(); }
      }
    }
    var src = g.getImageData(0, 0, S, S);
    if (src && src.data && src.data.length === S * S * 4){
      var ncv = document.createElement('canvas'); ncv.width = ncv.height = S;
      var ng = ncv.getContext('2d');
      var out = ng.createImageData(S, S);
      var strength = 2.4;
      var H = function(xx, yy){
        xx = ((xx % S) + S) % S; yy = ((yy % S) + S) % S;
        return src.data[(yy * S + xx) * 4] / 255;
      };
      for (var py2 = 0; py2 < S; py2++) for (var px2 = 0; px2 < S; px2++){
        var dx = (H(px2 - 1, py2) - H(px2 + 1, py2)) * strength;
        var dy = (H(px2, py2 + 1) - H(px2, py2 - 1)) * strength;
        var inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        var o = (py2 * S + px2) * 4;
        out.data[o] = (dx * inv * 0.5 + 0.5) * 255;
        out.data[o + 1] = (dy * inv * 0.5 + 0.5) * 255;
        out.data[o + 2] = (inv * 0.5 + 0.5) * 255;
        out.data[o + 3] = 255;
      }
      ng.putImageData(out, 0, 0);
      t = new THREE.CanvasTexture(ncv);
    }
  } catch (e) { t = null; }
  if (!t){
    var fcv = document.createElement('canvas'); fcv.width = fcv.height = S;
    var fg = fcv.getContext('2d');
    fg.fillStyle = '#8080ff'; fg.fillRect(0, 0, S, S);
    t = new THREE.CanvasTexture(fcv);
  }
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.userData.own = false;
  waterNormalTexture._t = t;
  return t;
}

/* ---------------- merged vertex-colour geometry batch ---------------- */
function GeoBatch(){
  this.pos = []; this.nor = []; this.col = []; this.uv = [];
}
GeoBatch.prototype._emit = function(baseGeo, x, y, z, sx, sy, sz, color, euler, uvFn){
  var m = new THREE.Matrix4();
  var q = new THREE.Quaternion().setFromEuler(new THREE.Euler(euler ? euler[0] || 0 : 0, euler ? euler[1] || 0 : 0, euler ? euler[2] || 0 : 0));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
  var g = baseGeo.clone();
  g.applyMatrix4(m);
  var p = g.attributes.position.array, n = g.attributes.normal.array;
  var uvs = g.attributes.uv ? g.attributes.uv.array : null;
  var c = colArr(color);
  var idx = g.index ? g.index.array : null;
  var count = idx ? idx.length : p.length / 3;
  for (var i = 0; i < count; i++){
    var vi = idx ? idx[i] : i;
    this.pos.push(p[vi * 3], p[vi * 3 + 1], p[vi * 3 + 2]);
    this.nor.push(n[vi * 3], n[vi * 3 + 1], n[vi * 3 + 2]);
    this.col.push(c[0], c[1], c[2]);
    if (uvFn){
      var t = uvFn(uvs ? uvs[vi * 2] : 0, uvs ? uvs[vi * 2 + 1] : 0, Math.floor(vi / 4));
      this.uv.push(t[0], t[1]);
    } else if (uvs) this.uv.push(uvs[vi * 2], uvs[vi * 2 + 1]);
    else this.uv.push(0, 0);
  }
  g.dispose();
};
GeoBatch.prototype.add = function(baseGeo, x, y, z, sx, sy, sz, color, euler){
  this._emit(baseGeo, x, y, z, sx, sy, sz, color, euler, null);
};
GeoBatch.prototype.build = function(material, textured){
  var g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
  if (textured) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
  g.computeBoundingSphere();
  var mesh = new THREE.Mesh(g, material || MAT.vc);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
};
/* Box whose sides wear a facade-atlas cell (tiled per face so windows keep
   a constant world size) and whose top wears a roof cell. BoxGeometry
   vertex blocks run +x,-x,+y,-y,+z,-z, so face 2 is the roof. K is the
   city scale: repeat counts use scaled dims, the group scale does the rest. */
var ATLAS_CELL = 0.25, ATLAS_INSET = 0.5 / 512;
function atlasUV(cell, u, v, rx, ry){
  var cx = (cell % 4) * ATLAS_CELL, cy = Math.floor(cell / 4) * ATLAS_CELL;
  var wdt = ATLAS_CELL - ATLAS_INSET * 2;
  var uu = u * rx, vv = v * ry;
  return [cx + ATLAS_INSET + (uu - Math.floor(uu)) * wdt,
          cy + ATLAS_INSET + (vv - Math.floor(vv)) * wdt];
}
GeoBatch.prototype.texBox = function(x, y, z, w, h, d, rotY, facadeCell, roofCell, tint, K){
  K = K || 1;
  var rx = clamp(Math.round(w * K / 2.9), 1, 6), rz = clamp(Math.round(d * K / 2.9), 1, 6);
  var ry = clamp(Math.round(h * K / 2.9), 1, 6);
  this._emit(GEO.box, x, y, z, w, h, d, tint || '#ffffff', [0, rotY || 0, 0], function(u, v, face){
    if (face === 2 || face === 3) return atlasUV(roofCell, u, v, rx, rz);
    return atlasUV(facadeCell, u, v, (face === 0 || face === 1) ? rz : rx, ry);
  });
};
GeoBatch.prototype.box = function(x, y, z, w, h, d, rotY, color){ this.add(GEO.box, x, y, z, w, h, d, color, [0, rotY || 0, 0]); };
GeoBatch.prototype.cyl = function(x, y, z, r, h, color, seg6){ this.add(seg6 ? GEO.cyl6 : GEO.cyl, x, y, z, r * 2, h, r * 2, color); };
GeoBatch.prototype.cone = function(x, y, z, r, h, color, rotY){
  this.add(GEO.cone, x, y, z, r * 2, h, r * 2, color, [0, rotY || 0, 0]);
};
GeoBatch.prototype.pyramid = function(x, y, z, w, h, d, color, rotY){
  this.add(GEO.cone4, x, y, z, w * 1.06, h, d * 1.06, color, [0, (rotY || 0) + Math.PI / 4, 0]);
};
GeoBatch.prototype.prism = function(x, y, z, w, h, d, color, rotY){
  this.add(GEO.prism, x, y, z, w, h * 1.16, d, color, [0, rotY || 0, 0]);
};
GeoBatch.prototype.dome = function(x, y, z, r, color){
  this.add(GEO.sphere, x, y, z, r * 2, r * 1.35, r * 2, color);
};
GeoBatch.prototype.ball = function(x, y, z, r, sy, color){
  this.add(GEO.sphere, x, y, z, r * 2, r * 2 * (sy || 1), r * 2, color);
};

/* ---------------- view state ---------------- */
var view = null;
var pendingQuality = null;
var QUALITY = {
  high:   { trees: 4300, rocks: 6000, bushes: 9000, pr: 1.75 }, /* trees cut to a third (user) */
  medium: { trees: 2800, rocks: 3600, bushes: 5500, pr: 1.4 },
  low:    { trees: 1400, rocks: 1800, bushes: 2600, pr: 1 },
}; /* organised, spaced woods (user request: the old 34k scatter was too much):
     mountain-ring forests + spaced groves, kept off the GPU budget by
     cell-chunked instancing + frustum culling */
function qualityLevel(){
  var q = pendingQuality || 'auto';
  if (QUALITY[q]) return q;
  return lowEnd ? 'medium' : 'high';
}

/* ---------------- terrain grid (chunked, shared edges) ---------------- */
var GRID_N = 768, CHUNKS = 8, SEG = GRID_N / CHUNKS; /* 37.5 world units per vertex on the 28800 continent (same mesh, features x3) */
function buildHeightGrid(sites){
  var verts = GRID_N + 1;
  var heights = new Float32Array(verts * verts);
  var moist = new Float32Array(verts * verts);
  var temp = new Float32Array(verts * verts);
  var mtn = new Float32Array(verts * verts);
  var lake = new Float32Array(verts * verts);
  var detail = new Float32Array(verts * verts);
  var grove = new Float32Array(verts * verts);
  var step = WORLD / GRID_N;
  var field = WT.field;
  for (var j = 0; j < verts; j++){
    var gz = -HALF + j * step;
    for (var i = 0; i < verts; i++){
      var gx = -HALF + i * step;
      var env = field.sample(gx, gz);
      var h = env.y, k = j * verts + i;
      for (var s = 0; s < sites.length; s++){
        var st = sites[s];
        var dx = gx - st.gx, dz = gz - st.gz;
        var R = st.R;
        var d2 = dx * dx + dz * dz;
        if (d2 >= R * R * 7.29) continue; /* squared-distance reject: ~600k verts x cities */
        var d = Math.sqrt(d2);
        if (d < R * 2.7){
          var inf = smoothstep(R * 2.7, R * 0.95, d);
          h = lerp(h, st.hs, inf * 0.97);
        }
      }
      heights[k] = h; moist[k] = env.moisture; temp[k] = env.temp;
      mtn[k] = env.mountain; lake[k] = env.lakeInf; detail[k] = env.detail; grove[k] = env.grove;
    }
  }
  return { verts: verts, heights: heights, moist: moist, temp: temp, mtn: mtn, lake: lake, detail: detail, grove: grove, step: step };
}
function gridAt(grid, arr, gx, gz){
  var verts = grid.verts, step = grid.step;
  var fx = clamp((gx + HALF) / step, 0, verts - 1.001);
  var fz = clamp((gz + HALF) / step, 0, verts - 1.001);
  var ix = Math.floor(fx), iz = Math.floor(fz);
  var tx = fx - ix, tz = fz - iz;
  var a = arr[iz * verts + ix], b = arr[iz * verts + ix + 1];
  var c = arr[(iz + 1) * verts + ix], d = arr[(iz + 1) * verts + ix + 1];
  return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
}
function heightAt(grid, gx, gz){ return gridAt(grid, grid.heights, gx, gz); }
function envAt(grid, gx, gz){
  return {
    y: heightAt(grid, gx, gz),
    moisture: gridAt(grid, grid.moist, gx, gz),
    temp: gridAt(grid, grid.temp, gx, gz),
    mountain: gridAt(grid, grid.mtn, gx, gz),
    lakeInf: gridAt(grid, grid.lake, gx, gz),
    detail: gridAt(grid, grid.detail, gx, gz),
    grove: gridAt(grid, grid.grove, gx, gz),
  };
}
function slopeAt(grid, gx, gz){
  var e = Math.max(2.5, grid.step * 0.6);
  var hx = heightAt(grid, gx + e, gz) - heightAt(grid, gx - e, gz);
  var hz = heightAt(grid, gx, gz + e) - heightAt(grid, gx, gz - e);
  return Math.sqrt(hx * hx + hz * hz) / (2 * e);
}
/* Biome colour blending (smooth transitions, no hard biome borders) */
var _c1 = new THREE.Color(), _c2 = new THREE.Color(), _cover = new THREE.Color();
function terrainColor(env, slope, outHex){
  /* Biome-led cover with SHORT transitions (user request: keep zones
     separate — no sand bleeding into green country, no snow patches in
     green valleys). Bands match classifyBiome, only slightly softened. */
  _c1.set('#7d8f45'); _c2.set('#3e7a33');
  _cover.copy(_c1).lerp(_c2, smoothstep(0.25, 0.65, env.moisture));
  if (env.moisture > 0.55){ /* forest floor darkening in patches */
    _cover.lerp(_c1.set('#2c5a2b'), smoothstep(0.55, 0.8, env.moisture) * smoothstep(0.45, 0.65, env.detail) * 0.7);
  }
  /* desert: only truly dry AND hot ground (matches classifyBiome) */
  var desertAmt = smoothstep(0.34, 0.22, env.moisture) * smoothstep(0.48, 0.60, env.temp);
  if (desertAmt > 0.01){
    _c1.set('#dfc084'); _c2.set('#c7a15e');
    var dune = _c1.lerp(_c2, env.detail);
    if (env.mountain > 0.16 || env.y > 18400) dune.lerp(_c1.set('#a88f66'), 0.45); /* rocky desert (altitude gate x20 with the peaks) */
    _cover.lerp(dune, desertAmt);
  }
  /* tundra: cold and dry only */
  var tundraAmt = smoothstep(0.42, 0.30, env.temp) * smoothstep(0.52, 0.38, env.moisture);
  if (tundraAmt > 0.01) _cover.lerp(_c1.set('#8a7f63'), tundraAmt * 0.7);
  /* rock: massif cores and genuinely steep faces */
  var rockAmt = Math.max(smoothstep(0.30, 0.55, env.mountain), smoothstep(1.47, 3.2, slope) * 0.85); /* slope band x20/15: gradients steepened by the relief factor */
  rockAmt *= 1 - smoothstep(0.28, 0.18, env.temp) * 0.5;
  if (rockAmt > 0.01){
    _c1.set('#8b8a84'); _c2.set('#6d6a63');
    _cover.lerp(_c1.lerp(_c2, env.detail), clamp01(rockAmt));
  }
  /* snow: frozen air or high peaks ONLY (tight band, no green-country bleed) */
  var snowAmt = Math.max(smoothstep(0.26, 0.18, env.temp), smoothstep(44800, 62400, env.y)); /* snow: frozen air (north) or extreme caps only (band x20 with the peaks) */
  if (env.y < 24) snowAmt *= smoothstep(0.30, 0.24, env.temp);
  if (snowAmt > 0.01) _cover.lerp(_c1.set('#eef4f8'), clamp01(snowAmt));
  /* beach: a strict warm shoreline strip — never sand on inland hills */
  if (env.y < 36 && env.y > -8 && env.temp > 0.46)
    _cover.lerp(_c1.set('#d9bd8a'), smoothstep(36, 7, env.y) * 0.9);
  /* underwater soils: warm shallows are sand, cold shallows are grey silt */
  if (env.y < 0){
    var depth = clamp01(-env.y / 1400);
    _c1.set('#c2b280'); _c2.set('#2e6b8a');
    if (env.temp < 0.34) _c1.set('#9db4bd');
    _cover.copy(_c1).lerp(_c2, smoothstep(0.02, 0.55, depth + smoothstep(3, 0, env.y) * 0.25));
    if (env.temp < 0.30) _cover.lerp(_c1.set('#b9d6e8'), smoothstep(0.30, 0.18, env.temp) * 0.55);
  }
  var v = 0.90 + env.detail * 0.20;
  outHex[0] = _cover.r * v; outHex[1] = _cover.g * v; outHex[2] = _cover.b * v;
}
function waterTexture(){
  if (waterTexture._t) return waterTexture._t;
  var cv = document.createElement('canvas'); cv.width = cv.height = 256;
  var g = cv.getContext('2d');
  g.fillStyle = '#7fb2d4'; g.fillRect(0, 0, 256, 256);
  var rnd = mulberry(1234);
  for (var i = 0; i < 900; i++){
    var x = rnd() * 256, y = rnd() * 256, l = 6 + rnd() * 22;
    g.strokeStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(10,60,110,0.12)';
    g.lineWidth = 1 + rnd() * 1.6;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + l, y + (rnd() - 0.5) * 3); g.stroke();
  }
  var t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1260, 1260);
  t.colorSpace = THREE.SRGBColorSpace;
  var wn = waterNormalTexture(); wn.repeat.set(1260, 1260); t._n = wn; /* animated swell normals ride the same tile */
  t.userData.own = false; /* shared module-wide */
  waterTexture._t = t;
  return t;
}
function buildTerrainAndVegetation(v, sites){
  if (v.terrainGroup){ v.scene.remove(v.terrainGroup); disposeGroup(v.terrainGroup); }
  var group = new THREE.Group();
  var grid = buildHeightGrid(sites);
  v.grid = grid; v.sites = sites;
  v.terrainMeshes = [];
  var verts = grid.verts;
  /* per-vertex normals from the height grid (no chunk seams) */
  var normals = new Float32Array(verts * verts * 3);
  var step = grid.step;
  for (var j = 0; j < verts; j++) for (var i = 0; i < verts; i++){
    var il = Math.max(i - 1, 0), ir = Math.min(i + 1, verts - 1);
    var jd = Math.max(j - 1, 0), ju = Math.min(j + 1, verts - 1);
    var dhx = (grid.heights[j * verts + ir] - grid.heights[j * verts + il]) / ((ir - il) * step);
    var dhz = (grid.heights[ju * verts + i] - grid.heights[jd * verts + i]) / ((ju - jd) * step);
    var inv = 1 / Math.sqrt(dhx * dhx + 1 + dhz * dhz);
    var k3 = (j * verts + i) * 3;
    normals[k3] = -dhx * inv; normals[k3 + 1] = inv; normals[k3 + 2] = -dhz * inv;
  }
  var colTmp = [0, 0, 0];
  for (var cj = 0; cj < CHUNKS; cj++) for (var ci = 0; ci < CHUNKS; ci++){
    var positions = [], colors = [], nors = [], uvs = [], indices = [];
    for (var sj = 0; sj <= SEG; sj++) for (var si = 0; si <= SEG; si++){
      var gi = ci * SEG + si, gj = cj * SEG + sj;
      var idx = gj * verts + gi;
      positions.push(-HALF + gi * step, grid.heights[idx], -HALF + gj * step);
      uvs.push((-HALF + gi * step) / 4680, (-HALF + gj * step) / 4680); /* detail tile every 4680 units (x15 land) */
      nors.push(normals[idx * 3], normals[idx * 3 + 1], normals[idx * 3 + 2]);
      var slope = 1 - normals[idx * 3 + 1];
      terrainColor({ y: grid.heights[idx], moisture: grid.moist[idx], temp: grid.temp[idx],
        mountain: grid.mtn[idx], detail: grid.detail[idx] }, slope, colTmp);
      colors.push(colTmp[0], colTmp[1], colTmp[2]);
    }
    for (var tj = 0; tj < SEG; tj++) for (var ti = 0; ti < SEG; ti++){
      var a = tj * (SEG + 1) + ti, b = a + 1, c = a + SEG + 1, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nors, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    var mesh = new THREE.Mesh(geo, MAT.terrain);
    mesh.castShadow = true; mesh.receiveShadow = true; /* massifs shadow their valleys */
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    v.terrainMeshes.push(mesh);
  }
  /* water: animated normal-map sea — drifting swell + sun glitter path */
  var wtex = waterTexture();
  var waterMat = new THREE.MeshStandardMaterial({ map: wtex, normalMap: wtex._n,
    normalScale: new THREE.Vector2(0.9, 0.9), color: 0xa9cfe2,
    transparent: true, opacity: 0.90, roughness: 0.16, metalness: 0.05 });
  var water = new THREE.Mesh(new THREE.PlaneGeometry(945000, 945000), waterMat); /* x15 land; tile repeat unchanged */
  water.rotation.x = -Math.PI / 2; water.position.y = 0.8; /* sea level, relief-scaled offset */
  water.name = 'water';
  group.add(water);
  v.waterMesh = water;
  /* frozen lake caps */
  WT.LAKES.forEach(function(L){
    var env = WT.field.sample(L.x, L.z);
    if (env.temp < 0.40){
      var ice = new THREE.Mesh(new THREE.CircleGeometry(L.r * 0.66, 26),
        new THREE.MeshStandardMaterial({ color: 0xdceef8, roughness: 0.45, metalness: 0 }));
      ice.rotation.x = -Math.PI / 2;
      ice.position.set(L.x, 2.8, L.z);
      group.add(ice);
    }
  });
  /* Earth mode: no square border wall around oceans/poles (buildBorderWall kept for the revert) */
  buildDecorations(v, grid, group);
  v.scene.add(group);
  v.terrainGroup = group;
  buildVegetation(v, sites);
}
function makeInstanced(baseGeo, mat, items, colorFn){
  if (!items.length) return null;
  /* Bucket instances into 8x8 world cells: each cell is its own InstancedMesh
     whose (cloned) geometry carries a cell-covering bounding sphere, so
     frustum culling actually culls. With ~50k instances on the 28800 continent
     a single always-drawn mesh would waste most of the GPU budget. */
  var CELLS = 8, cell = WORLD / CELLS;
  var buckets = {};
  items.forEach(function(it){
    var cx = clamp(Math.floor((it.x + HALF) / cell), 0, CELLS - 1);
    var cz = clamp(Math.floor((it.z + HALF) / cell), 0, CELLS - 1);
    var key = cz * CELLS + cx;
    (buckets[key] = buckets[key] || []).push(it);
  });
  var group = new THREE.Group();
  var m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  var col = new THREE.Color();
  Object.keys(buckets).forEach(function(key){
    var list = buckets[key];
    var geo = baseGeo.clone(); /* per-cell clone carries the cell bounds */
    var ccx = -HALF + ((key % CELLS) + 0.5) * cell;
    var ccz = -HALF + (Math.floor(key / CELLS) + 0.5) * cell;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(ccx, 40, ccz), cell * 0.85);
    var mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(function(it, i){
      e.set(it.tilt || 0, it.rot, it.tilt2 || 0);
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz));
      mesh.setMatrixAt(i, m);
      if (colorFn){ colorFn(it, col); mesh.setColorAt(i, col); }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.receiveShadow = true; /* receives terrain/city shadows; casting skipped (cost) */
    group.add(mesh);
  });
  return group;
}

/* Border wall (user request): one great historical castle wall ringing the
   WHOLE map edge — battered plinth, grey curtain, wall-walk, merlons, mural
   towers and big round corner bastions, in light greys shading to dark.
   Follows the ground (and stands on foundations in the sea where the coast
   curves inside the square), merged into a single batch. */
function buildBorderWall(v, grid, group){
  var B = HALF - 1350, H = 3525, TH = 960; /* x15 land scale */
  var b = new GeoBatch();
  var C_PLINTH = '#7e858d', C_CURTAIN_A = '#b7bdc3', C_CURTAIN_B = '#a9b0b7',
      C_WALK = '#c9cfd5', C_MERLON = '#d2d8dd', C_CAP = '#69727c';
  function runSide(x0, z0, x1, z1, rot){
    var len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 7200)), seg = len / n;
    var dx = (x1 - x0) / len, dz = (z1 - z0) / len;
    for (var i = 0; i < n; i++){
      var t0 = i / n, t1 = (i + 1) / n, tm = (t0 + t1) / 2;
      var cx = lerp(x0, x1, tm), cz = lerp(z0, z1, tm);
      var g0 = heightAt(grid, lerp(x0, x1, t0), lerp(z0, z1, t0));
      var g1 = heightAt(grid, lerp(x0, x1, t1), lerp(z0, z1, t1));
      var gm = heightAt(grid, cx, cz);
      if (gm < 20 && g0 < 20 && g1 < 20) continue; /* Earth mode: no wall standing in the sea */
      var base = Math.min(g0, g1, gm) - 1200;
      var top = Math.max(g0, g1, gm, 0) + H;
      var hh = top - base;
      b.box(cx, base + hh * 0.16, cz, seg * 1.03, hh * 0.34, TH * 1.55, rot, C_PLINTH); /* battered plinth */
      b.box(cx, base + hh * 0.58, cz, seg * 1.03, hh * 0.86, TH, rot, i % 2 ? C_CURTAIN_B : C_CURTAIN_A); /* curtain */
      b.box(cx, top + 140, cz, seg * 1.03, 280, TH * 1.32, rot, C_WALK); /* wall-walk */
      var mn = Math.max(2, Math.floor(seg / 1800));
      for (var m2 = 0; m2 < mn; m2++){
        var off = -seg / 2 + (m2 + 0.5) * (seg / mn);
        b.box(cx + dx * off, top + 540, cz + dz * off, seg / mn * 0.46, 540, TH * 0.85, rot, C_MERLON); /* merlons */
      }
    }
  }
  function tower(x, z, big){
    var gy0 = heightAt(grid, x, z);
    if (gy0 < 20) return; /* Earth mode: no towers in the sea */
    var top = Math.max(gy0, 0) + H * (big ? 1.55 : 1.34), base = Math.min(gy0, 0) - 1200, hh = top - base;
    if (big){
      b.cyl(x, (top + base) / 2, z, 2250, hh, '#a3aab1', true);
      b.cyl(x, base + hh * 0.16, z, 2775, hh * 0.34, C_PLINTH, true);
      b.cyl(x, top + 200, z, 2550, 400, '#8b9299', true);
      b.cone(x, top + 1960, z, 2670, 2325, C_CAP, 0.4);
      b.ball(x, top + 3640, z, 225, 1, '#98a1a9');
    } else {
      b.box(x, (top + base) / 2, z, 2250, hh, 2250, 0, C_CURTAIN_A);
      b.box(x, base + hh * 0.16, z, 2790, hh * 0.34, 2790, 0, C_PLINTH);
      b.box(x, top + 180, z, 2670, 360, 2670, 0, C_WALK);
      [[-930, -1200], [0, -1200], [930, -1200], [-930, 1200], [0, 1200], [930, 1200], [-1200, -930], [-1200, 0], [-1200, 930], [1200, -930], [1200, 0], [1200, 930]].forEach(function(mp){
        b.box(x + mp[0], top + 600, z + mp[1], 540, 520, 270, 0, C_MERLON);
      });
      b.box(x, top + 440, z + 1140, 300, 880, 60, 0, '#3c4249'); /* arrow slit, outer faces */
      b.box(x, top + 440, z - 1140, 300, 880, 60, 0, '#3c4249');
    }
  }
  runSide(-B, -B, B, -B, 0);
  runSide(B, -B, B, B, Math.PI / 2);
  runSide(B, B, -B, B, 0);
  runSide(-B, B, -B, -B, Math.PI / 2);
  for (var s2 = -B + 13500; s2 < B - 6000; s2 += 27000){ /* mural towers every 27000 units */
    tower(s2, -B, false); tower(B, s2, false); tower(-s2, B, false); tower(-B, -s2, false);
  }
  tower(-B, -B, true); tower(B, -B, true); tower(B, B, true); tower(-B, B, true);
  var mesh = b.build(MAT.vc);
  mesh.name = 'borderWall';
  group.add(mesh);
}

/* Decorations (user): purely visual set-dressing — mines, caves, wells,
   lumberjack huts by the groves, fishermen's huts on lake shores and the
   sea coast, quarry sheds by the stone, and exactly FIVE great boulders
   each with its stonecutter's shed. Buildings only: nobody lives in them. */
function buildDecorations(v, grid, group){
  /* Decorations (user): purely visual set-dressing — mines, caves and wells
   scattered by the massifs/shores, plus exactly FIVE each of the profession
   buildings, each with its own distinct shape (user): lumberjack log-lodges
   with their own tree groves at the map edges, fishermen's stilt houses half
   over the water with dock, rods and a floating boat (one per lake), and
   stonecutter shelters beside ONE huge boulder each (the only stones in the
   wild). Buildings only: nobody lives in them. */
  var b = new GeoBatch();
  var rng = mulberry(424242);
  var sites = v.sites || [];
  function gy(x, z){ return heightAt(grid, x, z); }
  function nearCity(x, z, m){
    for (var i = 0; i < sites.length; i++){
      var dx = x - sites[i].gx, dz = z - sites[i].gz, rr = sites[i].R + m;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }
  function rotOff(ox, oz, rot){ var c = Math.cos(rot), sn = Math.sin(rot); return [ox * c + oz * sn, -ox * sn + oz * c]; }
  /* landmark name labels (user, v3.6.101): EVERY landmark carries its name
     written above it — بير / نجار / حجار / كهف / صياد / سوق / منجم. */
  v._landmarkLabels = [];
  function addLandmarkLabel(text, x, y, z, wdt){
    var cv = document.createElement('canvas'); cv.width = 256; cv.height = 104;
    var g = cv.getContext('2d');
    g.fillStyle = 'rgba(26,20,10,0.72)';
    g.strokeStyle = 'rgba(255,211,77,0.9)'; g.lineWidth = 4;
    g.beginPath();
    if (g.roundRect) g.roundRect(5, 5, 246, 94, 20); else g.rect(5, 5, 246, 94);
    g.fill(); g.stroke();
    g.fillStyle = '#fff3d6';
    g.font = '700 52px Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 128, 54);
    var tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.position.set(x, y, z);
    sp.scale.set(wdt, wdt * 104 / 256, 1);
    group.add(sp);
    v._landmarkLabels.push({ sp: sp, w: wdt, h: wdt * 104 / 256 });
  }
  function hut(x, z, rot, w, d, h, wallCol, roofCol){
    var y0 = gy(x, z);
    b.box(x, y0 + h / 2, z, w, h, d, rot, wallCol);
    b.prism(x, y0 + h + h * 0.24, z, w * 1.22, h * 0.52, d * 1.22, roofCol, rot);
    var fx = Math.sin(rot), fz = Math.cos(rot);
    b.box(x + fx * (d / 2 + 15), y0 + h * 0.32, z + fz * (d / 2 + 15), w * 0.22, h * 0.62, 45, rot, '#2b241c');
  }
  var done, guard, x, z, ang, cl2, rad;
  /* MINES REMOVED (user, v3.6.102): the 120 small scattered mine huts were
     the "many small buildings" the user did not recognise — all deleted.
     Only the landmarks he named remain: 5 per profession, the four wells,
     one cave per mountain, the market, and the cities themselves. */
  v._mineCount = 0;
  /* CAVES (user, v3.6.101): exactly ONE big cave in EVERY mountain (one per
     massif in WT.CLUSTERS), its mouth facing downhill, with a wide dirt road
     winding down from its threshold. Nothing else is attached to the
     mountains any more — they stay clean. */
  function bigCave(x, z, angOut){
    var y0 = gy(x, z), rot = Math.PI / 2 - angOut;
    var fx = Math.cos(angOut), fz = Math.sin(angOut);
    b.box(x - fx * 350, y0 + 1150, z - fz * 350, 2500, 2300, 1000, rot, '#101216'); /* dark throat into the hill */
    b.add(GEO.cyl, x + fx * 300, y0 + 1500, z + fz * 300, 1500, 800, '#07080a', [Math.PI / 2, rot, 0]); /* the great dark mouth */
    b.box(x + fx * 200, y0 + 3080, z + fz * 200, 3350, 640, 850, rot, '#7d838a'); /* rocky brow */
    var pL = rotOff(-1780, 300, rot), pR = rotOff(1780, 300, rot);
    b.add(GEO.dode, x + pL[0], y0 + 1250, z + pL[1], 1550, 2650, 1550, '#6f757c', [0.2, angOut, 0.1]); /* side pillars */
    b.add(GEO.dode, x + pR[0], y0 + 1150, z + pR[1], 1450, 2450, 1450, '#7d838a', [0.1, angOut * 2, 0.2]);
    b.add(GEO.dode, x + fx * 1950 - fz * 950, y0 + 340, z + fz * 1950 + fx * 950, 1150, 780, 1050, '#8f959c', [0, angOut, 0.3]); /* fallen rocks */
    b.add(GEO.dode, x + fx * 1600 + fz * 1150, y0 + 270, z + fz * 1600 - fx * 1150, 880, 620, 830, '#7d838a', [0.3, angOut, 0]);
    var ay = gy(x + fx * 1700, z + fz * 1700);
    b.box(x + fx * 1700, ay + 70, z + fz * 1700, 2900, 140, 2400, rot, '#a88a64'); /* packed-dirt apron at the threshold */
  }
  function dirtRoad(x, z, angOut){
    var fx = Math.cos(angOut), fz = Math.sin(angOut);
    var px = x, pz = z, traveled = 0, step = 780;
    while (traveled < 13000){
      var gx2 = (gy(px + 900, pz) - gy(px - 900, pz)) / 1800;
      var gz2 = (gy(px, pz + 900) - gy(px, pz - 900)) / 1800;
      var dl = Math.hypot(gx2, gz2);
      var dx2 = dl > 1e-4 ? -gx2 / dl : fx, dz2 = dl > 1e-4 ? -gz2 / dl : fz;
      dx2 = dx2 * 0.65 + fx * 0.35; dz2 = dz2 * 0.65 + fz * 0.35;
      var dl2 = Math.hypot(dx2, dz2) || 1; dx2 /= dl2; dz2 /= dl2;
      px += dx2 * step; pz += dz2 * step; traveled += step;
      if (Math.abs(px) > HALF - 1200 || Math.abs(pz) > HALF - 1200) break;
      var ny = gy(px, pz);
      if (ny < 26) break; /* the road ends at the water */
      var rotR = Math.PI / 2 - Math.atan2(dz2, dx2);
      var wdt = 1300 - Math.min(400, traveled * 0.025); /* a somewhat wide dirt road, easing narrower */
      b.box(px, ny + 48, pz, wdt, 96, step + 280, rotR, (Math.floor(traveled / step) % 2) ? '#a88a64' : '#9c7f5c');
      if (dl < 0.02 && traveled > 3200) break; /* flat land reached */
    }
  }
  var caveCount = 0;
  WT.CLUSTERS.forEach(function(cl9){
    for (var att6 = 0; att6 < 3000; att6++){
      var relax = att6 >= 800 ? (att6 >= 2000 ? 2 : 1) : 0; /* widen until every mountain yields its flank */
      var t9 = rng();
      var bx9 = cl9.ax + (cl9.bx - cl9.ax) * t9, bz9 = cl9.az + (cl9.bz - cl9.az) * t9;
      var ang9 = Math.atan2(cl9.bz - cl9.az, cl9.bx - cl9.ax) + Math.PI / 2 + (rng() < 0.5 ? 0 : Math.PI);
      var rad9 = cl9.core * (0.30 + rng() * (relax === 2 ? 1.6 : 1.15));
      var cx9 = bx9 + Math.cos(ang9) * rad9, cz9 = bz9 + Math.sin(ang9) * rad9;
      if (Math.abs(cx9) > HALF - 9000 || Math.abs(cz9) > HALF - 9000) continue;
      var cyy = gy(cx9, cz9);
      var yMin = relax === 2 ? 500 : relax === 1 ? 1200 : 1600;
      var yMax = relax === 2 ? 56000 : relax === 1 ? 32000 : 22000; /* great ranges (Karakoram) stand above 26000 — caves may sit high */
      var mMin = relax === 2 ? 0.05 : relax === 1 ? 0.16 : 0.20;
      if (cyy < yMin || cyy > yMax) continue;
      if (envAt(grid, cx9, cz9).mountain < mMin) continue;
      if (nearCity(cx9, cz9, 8000)) continue;
      bigCave(cx9, cz9, ang9);
      dirtRoad(cx9 + Math.cos(ang9) * 2400, cz9 + Math.sin(ang9) * 2400, ang9);
      addLandmarkLabel('كهف', cx9 + Math.cos(ang9) * 700, cyy + 4600, cz9 + Math.sin(ang9) * 700, 3400);
      caveCount++;
      break;
    }
  });
  v._caveCount = caveCount;
  /* WATER WELLS (user): exactly FOUR, five times the old size, spread
     one per quadrant of the continent. */
  function bigWell(x, z){
    var wy = gy(x, z), wrot = rng() * Math.PI;
    b.cyl(x, wy + 750, z, 1125, 1500, '#9aa0a6', true); /* stone ring, x5 */
    b.cyl(x, wy + 1425, z, 825, 225, '#1d2b36', true); /* dark water mouth */
    b.cyl(x, wy + 1535, z, 865, 45, '#7d838a', true); /* rim */
    [[-1050, 0], [1050, 0]].forEach(function(o){
      var p = rotOff(o[0], o[1], wrot);
      b.box(x + p[0], wy + 1125, z + p[1], 375, 2250, 375, wrot, '#6b5136');
    });
    b.prism(x, wy + 2550, z, 3150, 1200, 2400, '#6b5136', wrot); /* roof */
    b.add(GEO.cyl, x, wy + 2350, z, 170, 2100, 170, '#8a6a45', [0, wrot, Math.PI / 2]); /* winding drum */
    b.cyl(x, wy + 2050, z, 27, 850, '#a08458', true); /* rope */
    b.box(x, wy + 1580, z, 310, 340, 310, wrot, '#75593a'); /* bucket */
    addLandmarkLabel('بير', x, wy + 5800, z, 3100);
  }
  [[1, -1], [-1, -1], [-1, 1], [1, 1]].forEach(function(quad){
    var placedW = false;
    for (var attW = 0; attW < 24000 && !placedW; attW++){
      var wx2 = quad[0] * rng() * (HALF - 9000), wz2 = quad[1] * rng() * (HALF - 9000);
      var wy2 = gy(wx2, wz2);
      if (wy2 < 24 || wy2 > 4000) continue;
      var wenv = envAt(grid, wx2, wz2);
      if (wenv.lakeInf > 0.35 || wenv.mountain > 0.05) continue; /* clean flat lowland — never stuck to a mountain */
      if (nearCity(wx2, wz2, 6000) || slopeAt(grid, wx2, wz2) > 1.3) continue;
      bigWell(wx2, wz2);
      placedW = true;
    }
  });
  /* ===== profession buildings (user): five each, distinct shapes, x3 size ===== */
  /* LUMBERJACK log lodge: walls of stacked horizontal logs, steep roof,
     chimney, porch, log pile, sawbuck, and the axe stuck in its stump. */
  function logLodge(x, z, rot){
    var y0 = gy(x, z), W = 2070, D = 1710, H = 1530, logR = 150, rows = 5, li;
    for (li = 0; li < rows; li++){
      var ly = y0 + logR + li * (H - logR * 2) / (rows - 1);
      var colA = li % 2 ? '#8a6a45' : '#966f47', colB = li % 2 ? '#7d5f3c' : '#8a6a45';
      var oF = rotOff(0, -D / 2, rot), oBk = rotOff(0, D / 2, rot);
      b.add(GEO.cyl, x + oF[0], ly, z + oF[1], logR * 2, W + logR * 2, logR * 2, colA, [0, rot, Math.PI / 2]);
      b.add(GEO.cyl, x + oBk[0], ly, z + oBk[1], logR * 2, W + logR * 2, logR * 2, colA, [0, rot, Math.PI / 2]);
      var oL = rotOff(-W / 2, 0, rot), oR = rotOff(W / 2, 0, rot);
      b.add(GEO.cyl, x + oL[0], ly, z + oL[1], logR * 2, D + logR, logR * 2, colB, [Math.PI / 2, 0, -rot]);
      b.add(GEO.cyl, x + oR[0], ly, z + oR[1], logR * 2, D + logR, logR * 2, colB, [Math.PI / 2, 0, -rot]);
    }
    b.prism(x, y0 + H + H * 0.30, z, W * 1.28, H * 0.60, D * 1.28, '#5d4c36', rot); /* steep roof */
    var chO = rotOff(W * 0.28, -D * 0.18, rot);
    b.box(x + chO[0], y0 + H + 620, z + chO[1], 370, 1250, 370, rot, '#8f959c'); /* stone chimney */
    b.box(x + chO[0], y0 + H + 1290, z + chO[1], 500, 110, 500, rot, '#6f757c');
    /* porch on the front (+local Z) */
    var pF = rotOff(0, D / 2 + 330, rot);
    b.box(x + pF[0], y0 + 180, z + pF[1], W * 0.72, 110, 660, rot, '#7d6244');
    [-1, 1].forEach(function(sg3){
      var pp = rotOff(sg3 * W * 0.32, D / 2 + 600, rot);
      b.cyl(x + pp[0], y0 + 800, z + pp[1], 95, 1600, '#6b5136', true);
    });
    var pR = rotOff(0, D / 2 + 300, rot);
    b.box(x + pR[0], y0 + 1660, z + pR[1], W * 0.80, 130, 980, rot, '#5d4c36');
    var dO = rotOff(0, D / 2 + 10, rot);
    b.box(x + dO[0], y0 + 560, z + dO[1], 430, 1000, 60, rot, '#2e2115'); /* door */
    /* woodpile against the right wall: stacked logs, ends out */
    for (var wr = 0; wr < 3; wr++) for (var wc = 0; wc < 4; wc++){
      var wo = rotOff(W / 2 + 280 + wr * 310, -520 + wc * 340, rot);
      b.add(GEO.cyl, x + wo[0], y0 + 170 + wr * 290, z + wo[1], 300, 860, 300,
        (wr + wc) % 2 ? '#a08458' : '#96754e', [0, rot, Math.PI / 2]);
    }
    /* sawbuck with a log ready for sawing, front-left */
    var sbBase = rotOff(-W / 2 - 520, 240, rot);
    [-520, 520].forEach(function(along){
      var lo = rotOff(-W / 2 - 520 + along * 0.0, 240 + along, rot);
      b.add(GEO.box, x + lo[0], y0 + 420, z + lo[1], 110, 950, 110, '#6b5136', [0.62, rot, 0.42]);
      b.add(GEO.box, x + lo[0], y0 + 420, z + lo[1], 110, 950, 110, '#6b5136', [-0.62, rot, -0.42]);
    });
    var sbLog = rotOff(-W / 2 - 520, 240, rot);
    b.add(GEO.cyl, x + sbLog[0], y0 + 840, z + sbLog[1], 340, 1700, 340, '#b08c5a', [Math.PI / 2, 0, -rot]);
    /* THE AXE stuck in its stump by the porch (user: the woodcutter's tool) */
    var stO = rotOff(-W * 0.36, D / 2 + 560, rot);
    var stX = x + stO[0], stZ = z + stO[1], stY = gy(stX, stZ);
    b.cyl(stX, stY + 270, stZ, 440, 540, '#8a6a45', true); /* stump */
    b.cyl(stX, stY + 555, stZ, 350, 30, '#c8a878', true); /* fresh-cut top */
    var axTop = rotOff(-W * 0.36 + 210, D / 2 + 560 - 150, rot);
    b.add(GEO.cyl, x + axTop[0], stY + 950, z + axTop[1], 58, 1050, 58, '#a08458', [0.52, rot, 0.38]); /* handle */
    var axHead = rotOff(-W * 0.36 + 430, D / 2 + 560 - 330, rot);
    b.add(GEO.box, x + axHead[0], stY + 1250, z + axHead[1], 380, 260, 90, '#565d64', [0.3, rot + 0.5, 0.2]); /* axe head */
    /* split rounds beside the stump */
    for (var sr2 = 0; sr2 < 3; sr2++){
      var so3 = rotOff(-W * 0.36 + 520 + sr2 * 150, D / 2 + 700 - sr2 * 210, rot);
      b.cyl(x + so3[0], gy(x + so3[0], z + so3[1]) + 160, z + so3[1], 160, 320, '#b08c5a', true);
    }
  }
  /* ===== lumberjack clusters (user, v3.6.100): the map's EXISTING trees
     stay exactly as they are. Additionally five tight clusters of a NEW
     tree — tall umbrella pines with flat spreading canopies, a silhouette
     unlike any map tree — stand at the map's corners/edges in wide sparse
     clearings, canopies touching, with exactly ONE log-lodge beside each.
     No lumberjack stands by scattered single trees any more. ===== */
  function umbrellaPine(x, z, sU, tint){
    var y0 = gy(x, z);
    b.cyl(x, y0 + 1600 * sU, z, 165 * sU, 3200 * sU, '#6d5a43', true); /* tall bare trunk */
    b.cyl(x, y0 + 3150 * sU, z, 115 * sU, 520 * sU, '#5d4c36', true);
    var colsU = ['#1e5648', '#276551', '#1c4d42', '#2a6b52'];
    b.add(GEO.dode, x, y0 + 3550 * sU, z, 3650 * sU, 780 * sU, 3650 * sU, colsU[tint % 4], [0, tint * 1.31, 0]); /* flat umbrella canopy */
    b.add(GEO.dode, x + 520 * sU, y0 + 3980 * sU, z - 360 * sU, 2250 * sU, 640 * sU, 2250 * sU, colsU[(tint + 1) % 4], [0.14, tint * 2.07, 0.1]);
  }
  function plantCluster(cx, cz){
    var spacing = 2150;
    for (var row = -2; row <= 2; row++){
      for (var colI = -2; colI <= 2; colI++){
        var px5 = cx + colI * spacing + (row % 2 ? spacing / 2 : 0) + (rng() - 0.5) * 420;
        var pz5 = cz + row * spacing * 0.87 + (rng() - 0.5) * 420;
        if (Math.abs(px5) > HALF - 1500 || Math.abs(pz5) > HALF - 1500) continue;
        var py5 = gy(px5, pz5);
        if (py5 < 24 || py5 > 16000) continue;
        umbrellaPine(px5, pz5, 0.92 + rng() * 0.22, Math.floor(rng() * 997));
      }
    }
  }
  var lumberClusters = 0;
  (function(){ /* exactly FIVE clusters: four near the corners + one edge midpoint */
    var spots = [];
    function clusterOk(cx, cz, sparseOnly){
      var cy = gy(cx, cz);
      if (cy < 30 || cy > 9000) return false;
      var envC = envAt(grid, cx, cz);
      if (envC.mountain > 0.12) return false; /* clearings stay off the mountains */
      var bc = WT.classifyBiome(envC);
      if (bc !== 'grassland' && bc !== 'savanna' && bc !== 'forest') return false;
      if (sparseOnly && bc === 'forest') return false; /* wide sparse clearings first */
      if (nearCity(cx, cz, 11000) || slopeAt(grid, cx, cz) > 1.6) return false;
      for (var si6 = 0; si6 < spots.length; si6++)
        if (Math.hypot(spots[si6][0] - cx, spots[si6][1] - cz) < 75000) return false;
      for (var cn9 = 0; cn9 < 4; cn9++){ /* whole cluster footprint on dry gentle land */
        var ca9 = cn9 * Math.PI / 2 + 0.78;
        var yy9 = gy(cx + Math.cos(ca9) * 5600, cz + Math.sin(ca9) * 5600);
        if (yy9 < 24 || yy9 > 16000 || Math.abs(yy9 - cy) > 1400) return false;
      }
      return true;
    }
    function buildClusterAt(cx, cz){
      plantCluster(cx, cz);
      var aL = Math.atan2(-cz, -cx); /* toward the map centre */
      var doneL = false;
      [6800, 5600, 8000].forEach(function(offL){
        if (doneL) return;
        var lx3 = cx + Math.cos(aL) * offL, lz3 = cz + Math.sin(aL) * offL;
        if (Math.abs(lx3) > HALF - 3200 || Math.abs(lz3) > HALF - 3200) return;
        var ly3 = gy(lx3, lz3);
        if (ly3 < 24 || ly3 > 16000) return;
        logLodge(lx3, lz3, aL + Math.PI / 2 + (rng() - 0.5) * 0.5); /* the ONE lumberjack */
        addLandmarkLabel('نجار', lx3, ly3 + 4500, lz3, 3100);
        doneL = true;
      });
      spots.push([cx, cz]);
    }
    var zoneDefs = [
      { side: 0, near: -1 }, { side: 0, near: 1 },
      { side: 2, near: -1 }, { side: 2, near: 1 },
      { side: Math.floor(rng() * 4), near: 0 }
    ];
    zoneDefs.forEach(function(zd){
      for (var attZ2 = 0; attZ2 < 1200; attZ2++){
        var edgeZ = HALF - (17000 + rng() * 30000);
        var alongZ = zd.near === 0 ? (rng() * 2 - 1) * (HALF - 90000)
                                  : zd.near * (HALF - 34000 - rng() * 52000) + (rng() - 0.5) * 26000;
        var zx9 = zd.side === 1 ? edgeZ : zd.side === 3 ? -edgeZ : alongZ;
        var zz9 = zd.side === 0 ? -edgeZ : zd.side === 2 ? edgeZ : alongZ;
        if (clusterOk(zx9, zz9, attZ2 < 2500)){ buildClusterAt(zx9, zz9); break; }
      }
    });
    for (var attF = 0; attF < 60000 && spots.length < 5; attF++){ /* safety net: anywhere a wide sparse clearing remains (Earth mode edges are mostly ocean) */
      var fx9 = (rng() * 2 - 1) * (HALF - 15000), fz9 = (rng() * 2 - 1) * (HALF - 15000);
      if (clusterOk(fx9, fz9, attF < 30000)) buildClusterAt(fx9, fz9);
    }
    lumberClusters = spots.length;
  })();
  v._lumberClusters = lumberClusters; if (v._stats) v._stats.lumberClusters = lumberClusters; /* _stats is rebuilt later in buildTerrainAndVegetation, hence the view field */

  /* FISHERMAN's stilt house: half over the water, deck on piles, dock with
     fishing rods reaching out, and his boat floating beyond the dock end. */
  function fishermanHouse(x, z, aDir){ /* aDir: toward the water (lake centre) */
    var rot = Math.PI / 2 - aDir;
    var dx = Math.cos(aDir), dz = Math.sin(aDir), px = dz, pz = -dx;
    var W = 1890, D = 1530, H = 1440, floorY = 700;
    [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1]].forEach(function(cn){
      var off = rotOff(cn[0] * (W / 2 - 170), cn[1] * (D / 2 - 170), rot);
      var gx5 = x + off[0], gz5 = z + off[1];
      var bot5 = Math.min(gy(gx5, gz5), 0) - 420, hh5 = floorY - bot5;
      b.cyl(gx5, (floorY + bot5) / 2, gz5, 78, hh5, '#6b5136', true); /* stilt piles into the water/ground */
    });
    b.box(x, floorY - 60, z, W + 320, 120, D + 320, rot, '#8a6a45'); /* deck platform */
    b.box(x, floorY + H / 2, z, W, H, D, rot, '#cbb693'); /* walls */
    b.box(x + dx * (D / 2 + 12), floorY + H * 0.42, z + dz * (D / 2 + 12), 340, 780, 30, rot, '#3a2d1e'); /* door to the dock */
    [-1, 1].forEach(function(sg4){
      b.box(x + dx * (D / 2 + 12) + px * sg4 * 500, floorY + H * 0.58, z + dz * (D / 2 + 12) + pz * sg4 * 500, 320, 320, 30, rot, '#ffd97a'); /* lit windows */
    });
    [-1, 1].forEach(function(sg5t){
      b.box(x + px * sg5t * (W / 2 + 12), floorY + H * 0.58, z + pz * sg5t * (W / 2 + 12), 30, 320, 320, rot, '#ffd97a');
    });
    b.prism(x, floorY + H + H * 0.29, z, W * 1.3, H * 0.58, D * 1.3, '#6b5a44', rot); /* roof */
    var chO2 = rotOff(W * 0.26, -D * 0.15, rot);
    b.box(x + chO2[0], floorY + H + 480, z + chO2[1], 300, 900, 300, rot, '#8f959c');
    /* DOCK: attached to the house front, plank segments on posts into the water */
    var dockY = floorY - 180, dockEndD = D / 2 + 360 + 3 * 720 + 360;
    for (var ds2 = 0; ds2 < 4; ds2++){
      var segD = D / 2 + 360 + ds2 * 720;
      var dcx = x + dx * segD, dcz = z + dz * segD;
      b.box(dcx, dockY, dcz, 780, 110, 720, rot, '#7d6244');
      [-1, 1].forEach(function(sg6){
        var pcx = dcx + dx * 330 + px * sg6 * 340, pcz = dcz + dz * 330 + pz * sg6 * 340;
        var pTop = dockY - 40, pBot = Math.min(gy(pcx, pcz), 0) - 380;
        b.cyl(pcx, (pTop + pBot) / 2, pcz, 72, pTop - pBot, '#6b5136', true);
      });
    }
    /* crates + barrel on the first dock segment */
    b.box(x + dx * (D / 2 + 420) - px * 180, dockY + 200, z + dz * (D / 2 + 420) - pz * 180, 380, 380, 380, rot, '#96754e');
    b.cyl(x + dx * (D / 2 + 760) - px * 170, dockY + 240, z + dz * (D / 2 + 760) - pz * 170, 170, 480, '#7d6244', true);
    /* FISHING RODS along the dock's right edge, lines out over the water (user) */
    for (var rd = 0; rd < 3; rd++){
      var rdD = D / 2 + 540 + rd * 760;
      var rbx = x + dx * rdD + px * 330, rbz = z + dz * rdD + pz * 330;
      b.add(GEO.cyl, rbx + dx * 368, dockY + 355, rbz + dz * 368, 27, 990, 27, '#4a3826', [0, Math.PI - aDir, 0.85]);
      b.box(rbx + dx * 90, dockY + 150, rbz + dz * 90, 110, 150, 110, rot, '#2e2115'); /* reel block */
      b.ball(rbx + dx * 720, dockY + 430, rbz + dz * 720, 42, 1, '#e8643c'); /* float on the line */
    }
    /* dock-end lantern post */
    var leX = x + dx * dockEndD + px * 320, leZ = z + dz * dockEndD + pz * 320;
    b.cyl(leX, dockY + 420, leZ, 55, 840, '#6b5136', true);
    b.ball(leX, dockY + 920, leZ, 95, 1, '#ffd97a');
    /* THE BOAT, floating in the water beyond the dock end (user) */
    var boatX = x + dx * (dockEndD + 1450), boatZ = z + dz * (dockEndD + 1450);
    b.box(boatX, 120, boatZ, 640, 470, 1680, rot, '#8a6a45'); /* hull, waterline through its middle */
    b.box(boatX, 370, boatZ, 720, 75, 1760, rot, '#6b5136'); /* gunwale rim */
    [-400, 400].forEach(function(bo){
      b.box(boatX + dx * bo, 300, boatZ + dz * bo, 560, 60, 200, rot, '#75593a'); /* benches */
    });
    b.cyl(boatX, 370 + 820, boatZ, 48, 1640, '#6b5136', true); /* mast */
    b.box(boatX + px * 130, 620, boatZ, 70, 70, 1150, rot, '#5d4c36'); /* furled sail boom */
    b.add(GEO.cyl, boatX + px * 430, 240, boatZ + pz * 430, 34, 1050, 34, '#a08458', [0.85, Math.PI - aDir, 0.3]); /* trailing oar */
    /* coiled net + bucket on the foredeck */
    b.add(GEO.dode, boatX + dx * 560 - px * 120, 430, boatZ + dz * 560 - pz * 120, 380, 200, 380, '#5a6b52', [0, rng() * 3, 0]);
    b.cyl(boatX - dx * 600 + px * 150, 500, boatZ - dz * 600 + pz * 150, 130, 260, '#565d64', true);
  }
  /* exactly FIVE fishermen — one stilt house on five spread-out lakes */
  var fishPlaced = 0;
  WT.LAKES.forEach(function(L, li){
    if (fishPlaced >= 5 || li % 4 !== 0) return; /* cap at five, spread over distant lakes */
    var placedF = false;
    for (var att2 = 0; att2 < 260 && !placedF; att2++){
      var a0 = li * 1.37 + att2 * 0.41, fx2 = null, fz2 = null;
      for (var rr3 = L.r * 0.25; rr3 < L.r * 1.9; rr3 += L.r / 36){
        var px3 = L.x + Math.cos(a0) * rr3, pz3 = L.z + Math.sin(a0) * rr3, py3 = gy(px3, pz3);
        if (py3 > -90 && py3 < 720){ fx2 = px3; fz2 = pz3; break; }
      }
      if (fx2 === null || nearCity(fx2, fz2, 6000)) continue;
      fishermanHouse(fx2, fz2, Math.atan2(L.z - fz2, L.x - fx2));
      addLandmarkLabel('صياد', fx2, 3700, fz2, 3100);
      fishPlaced++;
      placedF = true;
    }
  });

  /* Coast fishermen REMOVED (user, v3.6.102): exactly FIVE fishermen —
     the five lake houses only, no extras on the sea coast. */
  /* STONECUTTER shelter (x3): open timber shelter, work slab with hammer and
     chisel laid out, stacks of cut stone — beside his one huge boulder. */
  function stonecutterSite(x, z, rot){
    var y0 = gy(x, z);
    [[-1170, -810], [1170, -810], [-1170, 810], [1170, 810]].forEach(function(o){
      var p = rotOff(o[0], o[1], rot);
      b.box(x + p[0], y0 + 765, z + p[1], 315, 1530, 315, rot, '#6b5136');
    });
    b.box(x, y0 + 1620, z, 2970, 270, 2160, rot, '#5d4c36'); /* slab roof */
    var bwO = rotOff(0, -810, rot);
    b.box(x + bwO[0], y0 + 470, z + bwO[1], 2340, 940, 130, rot, '#7d6a4e'); /* half plank back wall */
    /* work slab with the stonecutter's tools laid out (user) */
    var slO = rotOff(-480, 260, rot), slX = x + slO[0], slZ = z + slO[1], slY = gy(slX, slZ);
    b.box(slX, slY + 190, slZ, 1620, 380, 1140, rot, '#9aa0a6');
    var hmO = rotOff(-480 + 180, 260 - 120, rot);
    b.add(GEO.cyl, x + hmO[0], slY + 620, z + hmO[1], 58, 820, 58, '#a08458', [0.45, rot, 0.5]); /* hammer handle */
    var hhO = rotOff(-480 + 470, 260 - 340, rot);
    b.add(GEO.box, x + hhO[0], slY + 860, z + hhO[1], 440, 260, 230, '#4c5157', [0.3, rot + 0.4, 0.25]); /* hammer head */
    var chO3 = rotOff(-480 - 320, 260 + 210, rot);
    b.add(GEO.cyl, x + chO3[0], slY + 580, z + chO3[1], 72, 680, 72, '#565d64', [1.05, rot, 0.25]); /* chisel */
    /* stacks of cut stone + a half-carved block */
    var bkO = rotOff(1260, 180, rot);
    b.box(x + bkO[0], y0 + 230, z + bkO[1], 720, 460, 560, rot, '#a7adb4');
    b.box(x + bkO[0], y0 + 690, z + bkO[1], 660, 440, 520, rot + 0.12, '#9aa0a6');
    var bk2O = rotOff(1330, -330, rot);
    b.box(x + bk2O[0], y0 + 230, z + bk2O[1], 700, 460, 540, rot - 0.18, '#8f959c');
    var hbO = rotOff(260, 1010, rot);
    b.box(x + hbO[0], y0 + 420, z + hbO[1], 1150, 840, 830, rot + 0.3, '#a7adb4');
    b.box(x + hbO[0] + rotOff(180, 0, rot)[0], y0 + 950, z + hbO[1] + rotOff(180, 0, rot)[1], 620, 260, 560, rot + 0.3, '#9aa0a6');
    /* stone chips scattered at the worksite (the ONLY loose stones in the wild) */
    for (var chip = 0; chip < 5; chip++){
      var co = rotOff(-700 + rng() * 1700, 500 + rng() * 700, rot);
      b.add(GEO.dode, x + co[0], gy(x + co[0], z + co[1]) + 90, z + co[1], 260, 170, 240, '#8f959c', [0, rng() * 3, 0]);
    }
  }
  /* exactly FIVE stonecutters (user, v3.6.101): on flat lowland clear of the
     mountains, one HUGE boulder each standing clear of his shelter */
  var stoneSpots = [];
  for (var placedStone = 0, guardStone = 0; placedStone < 5 && guardStone++ < 200000;){
    var sxB = (rng() * 2 - 1) * (HALF - 20000), szB = (rng() * 2 - 1) * (HALF - 20000);
    var syB = gy(sxB, szB);
    if (syB < 30 || syB > 7000) continue;
    var seB = envAt(grid, sxB, szB);
    if (seB.mountain > 0.08 || seB.lakeInf > 0.3) continue; /* clean plains stone, never on a mountain */
    if (nearCity(sxB, szB, 12000) || slopeAt(grid, sxB, szB) > 1.8) continue;
    var farB = true;
    for (var ssi = 0; ssi < stoneSpots.length; ssi++)
      if (Math.hypot(stoneSpots[ssi][0] - sxB, stoneSpots[ssi][1] - szB) < 60000) farB = false;
    if (!farB) continue;
    stoneSpots.push([sxB, szB]);
    var a3 = rng() * Math.PI * 2;
    /* the great stone itself with a fallen chunk at its foot */
    b.add(GEO.dode, sxB, syB + 2280, szB, 6975, 5175, 6300, '#8f959c', [rng() * 0.5, rng() * 3, rng() * 0.5]);
    b.add(GEO.dode, sxB + Math.cos(a3) * 4950, syB + 800, szB + Math.sin(a3) * 4950, 2790, 2070, 2520, '#7d838a', [0, rng() * 3, 0]);
    b.box(sxB + rotOff(-2700, 4050, a3)[0], syB + 640, szB + rotOff(-2700, 4050, a3)[1], 1320, 1280, 1530, a3, '#a7adb4'); /* a cut face already squared off it */
    /* his shelter stands CLEAR of the stone (~8000 away — never glued to it) */
    var so = rotOff(7600, 2600, a3), so2 = rotOff(-8000, -2800, a3);
    var sx9 = sxB + so[0], sz9 = szB + so[1];
    if (nearCity(sx9, sz9, 6000) || Math.abs(sx9) > HALF - 6000 || Math.abs(sz9) > HALF - 6000){ sx9 = sxB + so2[0]; sz9 = szB + so2[1]; }
    sx9 = clamp(sx9, -(HALF - 6000), HALF - 6000); sz9 = clamp(sz9, -(HALF - 6000), HALF - 6000);
    stonecutterSite(sx9, sz9, rng() * Math.PI);
    addLandmarkLabel('حجار', sxB, syB + 7600, szB, 3200);
    placedStone++;
  }
  /* THE OLD MARKET (user): exactly one, at the south edge of the map —
     a ring of plaster shop-buildings around a plaza, canopy stalls with
     goods, a gate arch and a central fountain. */
  function oldMarket(cx, cz, rotM){
    var plaster = ['#d9c49a', '#cbb693', '#e2d3ac', '#bfae8e'];
    var awnings = ['#a34a3a', '#3f6b5a', '#b8862f', '#5a4a7d'];
    var py0 = gy(cx, cz);
    b.cyl(cx, py0 + 30, cz, 5400, 130, '#b8a888', true); /* plaza */
    var shopN = 8;
    for (var si6 = 0; si6 < shopN; si6++){
      var sa6 = (si6 / shopN) * Math.PI * 2 + rotM;
      var sx6 = cx + Math.cos(sa6) * 6200, sz6 = cz + Math.sin(sa6) * 6200;
      var sy6 = gy(sx6, sz6);
      var srotY = Math.atan2(-Math.cos(sa6), -Math.sin(sa6)); /* front (+Z local) faces the plaza */
      var sW = 1900 + (si6 % 3) * 260, sD = 1500, sH = 1250 + (si6 % 4) * 330;
      b.box(sx6, sy6 + sH / 2, sz6, sW, sH, sD, srotY, plaster[si6 % plaster.length]);
      b.box(sx6, sy6 + sH + 70, sz6, sW + 240, 150, sD + 240, srotY, '#8a7a5c'); /* parapet slab */
      if (si6 % 2 === 0) b.prism(sx6, sy6 + sH + 430, sz6, sW * 0.7, 520, sD * 0.7, '#8a5a40', srotY);
      var awO = rotOff(0, sD / 2 + 330, srotY);
      b.prism(sx6 + awO[0], sy6 + sH * 0.62, sz6 + awO[1], sW * 0.92, 240, 780, awnings[si6 % 4], srotY); /* shopfront awning */
      var dO2 = rotOff(0, sD / 2 + 14, srotY);
      b.box(sx6 + dO2[0], sy6 + 430, sz6 + dO2[1], 380, 820, 30, srotY, '#332619'); /* door */
      var wO2 = rotOff(-sW * 0.28, sD / 2 + 14, srotY);
      b.box(sx6 + wO2[0], sy6 + sH * 0.62, sz6 + wO2[1], 320, 320, 30, srotY, '#ffd97a'); /* lit window */
      var gO = rotOff(sW * 0.3, sD / 2 + 430, srotY);
      b.box(sx6 + gO[0], sy6 + 210, sz6 + gO[1], 420, 420, 420, srotY, '#96754e'); /* crate */
      var gO2 = rotOff(sW * 0.3 + 430, sD / 2 + 380, srotY);
      b.cyl(sx6 + gO2[0], sy6 + 260, sz6 + gO2[1], 190, 520, '#75593a', true); /* barrel */
    }
    /* canopy stalls with goods, in two loose rows */
    [[-2600, -1400], [-2600, 1400], [2600, -1400], [2600, 1400], [0, -2700], [0, 2900]].forEach(function(sp2, sti){
      var so = rotOff(sp2[0], sp2[1], rotM);
      var stx2 = cx + so[0], stz2 = cz + so[1], sty2 = gy(stx2, stz2);
      var stRot = rotM + (sti % 3) * 0.4;
      [[-620, -420], [620, -420], [-620, 420], [620, 420]].forEach(function(po){
        var po2 = rotOff(po[0], po[1], stRot);
        b.cyl(stx2 + po2[0], sty2 + 520, stz2 + po2[1], 70, 1040, '#6b5136', true);
      });
      b.prism(stx2, sty2 + 1180, stz2, 1750, 420, 1250, awnings[sti % 4], stRot); /* canopy */
      b.box(stx2, sty2 + 430, stz2, 1500, 180, 900, stRot, '#8a6a45'); /* counter */
      for (var gi2 = 0; gi2 < 5; gi2++){
        var goff = rotOff(-520 + gi2 * 260, (gi2 % 2 ? 180 : -180), stRot);
        b.ball(stx2 + goff[0], sty2 + 600, stz2 + goff[1], 105, 1, ['#e8643c', '#f2c14e', '#7db33f', '#c23b5a', '#f5f0e6'][(gi2 + sti) % 5]);
      }
      var jo = rotOff(720, 380, stRot);
      b.cyl(stx2 + jo[0], sty2 + 300, stz2 + jo[1], 150, 600, '#a56a3a', true); /* jar */
    });
    /* entrance gate arch */
    [-1, 1].forEach(function(sg7){
      var go3 = rotOff(sg7 * 1500, 6600, rotM);
      var gx7 = cx + go3[0], gz7 = cz + go3[1];
      b.cyl(gx7, gy(gx7, gz7) + 1250, gz7, 280, 2500, '#cbb693', true);
      b.ball(gx7, gy(gx7, gz7) + 2620, gz7, 150, 1, '#ffd97a');
    });
    var gC = rotOff(0, 6600, rotM);
    b.box(cx + gC[0], py0 + 2450, cz + gC[1], 3400, 420, 520, rotM, '#8a7a5c');
    /* central fountain */
    b.cyl(cx, py0 + 240, cz, 950, 480, '#9aa0a6', true);
    b.cyl(cx, py0 + 520, cz, 700, 80, '#5fb2d9', true);
    b.cyl(cx, py0 + 760, cz, 140, 560, '#8f959c', true);
    b.ball(cx, py0 + 1100, cz, 170, 1, '#5fb2d9');
    /* rolled carpets stacked by the stalls */
    for (var ci7 = 0; ci7 < 6; ci7++){
      var co7 = rotOff(-3400 + (ci7 % 3) * 620, 3300 + Math.floor(ci7 / 3) * 560, rotM);
      b.box(cx + co7[0], gy(cx + co7[0], cz + co7[1]) + 140, cz + co7[1], 540, 280, 420, rotM + ci7 * 0.2, ['#a34a3a', '#5a4a7d', '#3f6b5a'][ci7 % 3]);
    }
  }
  (function(){ /* exactly ONE old market, at the south edge, on flat ground */
    var placedM = false;
    for (var attM = 0; attM < 24000 && !placedM; attM++){
      var sideM = Math.floor(rng() * 4);
      var edgeM = HALF - (15000 + rng() * 30000);
      var alongM = (rng() * 2 - 1) * (HALF - 60000);
      var mx8 = sideM === 1 ? edgeM : sideM === 3 ? -edgeM : alongM;
      var mz8 = sideM === 0 ? -edgeM : sideM === 2 ? edgeM : alongM;
      var my8 = gy(mx8, mz8);
      if (my8 < 40 || my8 > 9000) continue;
      if (envAt(grid, mx8, mz8).mountain > 0.10) continue; /* market on clean flat lowland */
      if (nearCity(mx8, mz8, 12000) || slopeAt(grid, mx8, mz8) > 1.1) continue;
      var cornersOk = true;
      for (var cn8 = 0; cn8 < 4; cn8++){
        var ca8 = cn8 * Math.PI / 2 + 0.78;
        if (Math.abs(gy(mx8 + Math.cos(ca8) * 7600, mz8 + Math.sin(ca8) * 7600) - my8) > 900) cornersOk = false;
      }
      if (!cornersOk) continue;
      oldMarket(mx8, mz8, rng() * Math.PI * 2);
      addLandmarkLabel('السوق', mx8, gy(mx8, mz8) + 6500, mz8, 3700);
      placedM = true;
    }
  })();
  var mesh = b.build(MAT.vc);
  mesh.name = 'decorations';
  group.add(mesh);
}

function buildVegetation(v, sites){
  if (v.vegGroup){ v.scene.remove(v.vegGroup); disposeGroup(v.vegGroup); v.vegGroup = null; }
  var grid = v.grid; if (!grid) return;
  var group = new THREE.Group();
  var q = QUALITY[qualityLevel()];
  var rng = mulberry(777001);
  var pine = [], broad = [], palm = [], frost = [], rocks = [], bushes = [];
  var nearSite = function(x, z){
    for (var i = 0; i < sites.length; i++){
      var dx = x - sites[i].gx, dz = z - sites[i].gz;
      if (dx * dx + dz * dz < (sites[i].R + 7.5) * (sites[i].R + 7.5)) return true;
    }
    return false;
  };
  /* organised spacing (user: medium trees, NOT crowded): a small spatial
     hash keeps every accepted tree at least minD from all previous ones. */
  var cellD = 1350, occ = {}; /* spacing hash x15 with the land */
  var treeCount = function(){ return pine.length + broad.length + palm.length + frost.length; };
  function spaced(x, z, minD){
    var cx = Math.floor(x / cellD), cz = Math.floor(z / cellD);
    for (var ix = cx - 1; ix <= cx + 1; ix++) for (var iz = cz - 1; iz <= cz + 1; iz++){
      var list = occ[ix + ',' + iz]; if (!list) continue;
      for (var i = 0; i < list.length; i++){
        var dx = list[i][0] - x, dz = list[i][1] - z;
        if (dx * dx + dz * dz < minD * minD) return false;
      }
    }
    return true;
  }
  function pushTree(list, x, y, z, s, minD){
    s *= SCW; minD *= SCW; /* every tree, palm and spacing rides the x15 land */
    if (!spaced(x, z, minD)) return false;
    var k = Math.floor(x / cellD) + ',' + Math.floor(z / cellD);
    (occ[k] = occ[k] || []).push([x, z]);
    list.push({ x: x, y: y - 0.12, z: z, rot: rng() * 6.28, tilt: (rng() - 0.5) * 0.05,
      sx: s, sy: s * (0.85 + rng() * 0.4), sz: s });
    return true;
  }
  var skipBiome = function(bm){ return bm === 'ocean' || bm === 'frozenLake' || bm === 'frozenSea' || bm === 'beach'; };
  /* 1) Mountain-ring forests (user layout): conifers circling every massif
     in a ring just outside its core — the woods hug the mountains. */
  WT.CLUSTERS.forEach(function(cl){
    var tries = Math.round(420 * (cl.core / 27000)) + 90; /* ring share of the reduced woods (attempt budget unchanged) */
    for (var t2 = 0; t2 < tries && treeCount() < q.trees; t2++){
      var ang = rng() * Math.PI * 2;
      var rad = cl.core * (1.08 + rng() * 0.85);
      var gx = cl.x + Math.cos(ang) * rad, gz = cl.z + Math.sin(ang) * rad;
      if (Math.abs(gx) > HALF - 450 || Math.abs(gz) > HALF - 450) continue;
      var env = envAt(grid, gx, gz);
      if (env.y < 26 || env.y > 41600) continue; /* treeline x20 with the peaks */
      if (env.lakeInf > 0.12 && rng() < 0.94) continue; /* lakes stay almost bare */
      var biome = WT.classifyBiome(env);
      if (skipBiome(biome)) continue;
      if (nearSite(gx, gz)) continue;
      if (slopeAt(grid, gx, gz) > 3.2) continue; /* slope gates x20/15 with the relief */
      var s = 13 + rng() * 10;
      if (biome === 'snow') pushTree(frost, gx, env.y, gz, s * 0.9, 75);
      else if (biome === 'desert' || biome === 'rockyDesert'){ if (rng() < 0.5) pushTree(palm, gx, env.y, gz, s * 0.85, 95); }
      else if (rng() < 0.72) pushTree(pine, gx, env.y, gz, s, 70);
      else pushTree(broad, gx, env.y, gz, s, 70);
    }
  });
  /* 1b) Desert oasis palm groves (user: redistribute the desert trees into
     clusters at the water, not a lone uniform scatter) */
  WT.LAKES.forEach(function(L){
    var cBiome = WT.classifyBiome(envAt(grid, L.x + L.r * 1.3, L.z));
    if (cBiome !== 'desert' && cBiome !== 'rockyDesert') return;
    for (var ot = 0; ot < 260 && treeCount() < q.trees; ot++){
      var oa = rng() * Math.PI * 2, orad = L.r * (1.02 + rng() * 0.5);
      var ox = L.x + Math.cos(oa) * orad, oz = L.z + Math.sin(oa) * orad;
      var oenv = envAt(grid, ox, oz);
      if (oenv.y < 26 || oenv.y > 41600 || oenv.lakeInf > 0.30) continue;
      var ob = WT.classifyBiome(oenv);
      if (ob !== 'desert' && ob !== 'rockyDesert' && ob !== 'grassland' && ob !== 'savanna') continue;
      if (nearSite(ox, oz) || slopeAt(grid, ox, oz) > 3.2) continue;
      pushTree(palm, ox, oenv.y, oz, 12 + rng() * 8, 100);
    }
  });
  /* 2) Open-country trees: medium, spaced, inside grove regions with clear
     meadows between. Lakes get only a very light fringe (94% rejection).
     Frozen country grows white frost-pines; the desert grows palms only. */
  var attempts = Math.round(q.trees * 16);
  for (var a = 0; a < attempts; a++){
    if (treeCount() >= q.trees) break;
    var gx2 = (rng() * 2 - 1) * (HALF - 90), gz2 = (rng() * 2 - 1) * (HALF - 90);
    var env2 = envAt(grid, gx2, gz2);
    if (env2.y < 26) continue;
    var biome2 = WT.classifyBiome(env2);
    if (skipBiome(biome2)) continue;
    if (nearSite(gx2, gz2)) continue;
    if (slopeAt(grid, gx2, gz2) > 3.2) continue;
    if (env2.lakeInf > 0.12 && rng() < 0.94) continue; /* around lakes: very light */
    var roll = rng();
    var s2 = 11 + rng() * 9; /* medium trees */
    var groveD = smoothstep(0.40, 0.55, env2.grove || 0);
    var clump = 0.5 + 0.5 * env2.detail;
    if (biome2 === 'forest'){
      if (roll > groveD * clump * 0.85) continue;
      if (rng() < 0.5) pushTree(pine, gx2, env2.y, gz2, s2, 85);
      else pushTree(broad, gx2, env2.y, gz2, s2, 85);
    } else if (biome2 === 'grassland' || biome2 === 'savanna'){
      if (roll > groveD * clump * 0.45 + 0.03) continue;
      if (biome2 === 'savanna' && rng() < 0.18) pushTree(palm, gx2, env2.y, gz2, s2 * 0.9, 95);
      else if (rng() < 0.3) pushTree(pine, gx2, env2.y, gz2, s2, 85);
      else pushTree(broad, gx2, env2.y, gz2, s2, 85);
    } else if (biome2 === 'snow' || biome2 === 'tundra'){
      if (env2.y > 41600) continue;
      if (roll > (biome2 === 'snow' ? 0.20 : 0.07)) continue;
      pushTree(frost, gx2, env2.y, gz2, s2 * 0.95, 80); /* white frozen-pole trees */
    } else if (biome2 === 'mountain'){
      continue; /* mountain woods are the rings above — never scattered */
    } else if (biome2 === 'desert' || biome2 === 'rockyDesert'){
      /* desert trees are palms only: an oasis fringe near lake water and
         rare lone palms elsewhere. */
      var wet = env2.lakeInf > 0.18;
      if (!wet && roll > 0.015) continue; /* lone desert palms rarer now (groves live at the oases) */
      pushTree(palm, gx2, env2.y, gz2, s2 * 0.95, 100);
    }
  }
  /* no scattered stones in the wild (user): loose rock exists ONLY at the five stonecutters' sites */
  var bushAttempts = q.bushes * 6;
  for (var ba = 0; ba < bushAttempts && bushes.length < q.bushes; ba++){
    var bx = (rng() * 2 - 1) * (HALF - 90), bz = (rng() * 2 - 1) * (HALF - 90);
    var benv = envAt(grid, bx, bz);
    if (benv.y < 24) continue;
    var bbiome = WT.classifyBiome(benv);
    if (bbiome === 'snow' || bbiome === 'ocean' || bbiome === 'frozenLake' || bbiome === 'mountain') continue;
    if ((bbiome === 'desert' || bbiome === 'rockyDesert') && benv.lakeInf <= 0.18) continue; /* desert shrubs only at oases */
    if (nearSite(bx, bz)) continue;
    if (rng() > 0.12 + (benv.grove || 0) * 0.5) continue; /* shrubs favour the groves; meadows stay clear */
    var bs = (5.4 + rng() * 9.6) * SCW;
    bushes.push({ x: bx, y: benv.y - 0.05, z: bz, rot: rng() * 6.28, sx: bs, sy: bs * 0.7, sz: bs });
  }
  function addPairs(list, trunkGeo, topGeos, colorFn, trunkScale){
    if (!list.length) return;
    var trunks = makeInstanced(GEO.trunk, MAT.trunk, list.map(function(it){
      return { x: it.x, y: it.y, z: it.z, rot: it.rot, tilt: it.tilt || 0, tilt2: it.tilt2 || 0,
        sx: it.sx * (trunkScale || 1), sy: it.sy * (trunkScale || 1), sz: it.sz * (trunkScale || 1) };
    }), null);
    if (trunks) group.add(trunks);
    topGeos.forEach(function(tg){
      var tops = makeInstanced(tg, MAT.canopy, list, colorFn);
      if (tops) group.add(tops);
    });
  }
  addPairs(pine, GEO.trunk, [GEO.pineTop, GEO.pineTop2, GEO.pineTop3], function(it, col){
    col.setHSL(0.33 + (it.rot % 1) * 0.03, 0.40, 0.19 + (it.sy % 0.5) * 0.11);
  });
  addPairs(broad, GEO.trunk, [GEO.broadTop], function(it, col){
    var r0 = it.rot % 1;
    if (r0 > 0.86) col.setHSL(0.03 + r0 * 0.05, 0.62, 0.44); /* autumn flame */
    else if (r0 > 0.78) col.setHSL(0.11, 0.55, 0.48); /* golden */
    else col.setHSL(0.255 + r0 * 0.045, 0.44, 0.23 + (it.sx % 0.6) * 0.12);
  });
  addPairs(palm, GEO.trunk, [GEO.palmTop], function(it, col){
    col.setHSL(0.29, 0.48, 0.30 + (it.sy % 0.5) * 0.1);
  }, 1.35);
  /* frozen-pole trees: a different, crystalline WHITE conifer (user) — a
     sharp 4-sided ice spire on a short pale trunk, never the green plains'
     broadleaf/pine shapes. */
  if (frost.length){
    var frostTrunks = makeInstanced(GEO.trunk, MAT.trunk, frost.map(function(it){
      return { x: it.x, y: it.y, z: it.z, rot: it.rot, sx: it.sx * 0.55, sy: it.sy * 0.38, sz: it.sz * 0.55 };
    }), null);
    if (frostTrunks) group.add(frostTrunks);
    var frostTops = makeInstanced(GEO.cone4, MAT.canopy, frost.map(function(it){
      return { x: it.x, y: it.y + it.sy * 0.72, z: it.z, rot: it.rot, sx: it.sx * 1.15, sy: it.sy * 1.55, sz: it.sz * 1.15 };
    }), function(it, col){ col.setHSL(0.56, 0.14, 0.84 + (it.rot % 1) * 0.09); });
    if (frostTops) group.add(frostTops);
  }
  var rockMesh = makeInstanced(GEO.dode, MAT.rock, rocks, function(it, col){
    col.setHSL(0.09, 0.10 + (it.sx % 0.3), 0.42 + (it.rot % 1) * 0.18);
  });
  if (rockMesh) group.add(rockMesh);
  var bushMesh = makeInstanced(GEO.bush, MAT.canopy, bushes, function(it, col){
    col.setHSL(0.27, 0.42, 0.32);
  });
  if (bushMesh) group.add(bushMesh);
  v.scene.add(group);
  v.vegGroup = group;
  v._stats = { trees: treeCount(), palms: palm.length, frost: frost.length, lumberClusters: v._lumberClusters || 0,
    rocks: rocks.length, bushes: bushes.length, chunks: CHUNKS * CHUNKS, cities: 0 };
}

/* ---------------- capitals (Stage 3) ---------------- */
var STYLES = {
  green:    { wall: '#d8cbb2', wall2: '#c3b294', roof: '#7a4a35', roof2: '#35635a', plaza: '#b8ab8d', road: '#9a8d76', park: '#4d8a3e' },
  desert:   { wall: '#dcbf92', wall2: '#c9a86f', roof: '#a97e4f', roof2: '#8a6a45', plaza: '#d3b57f', road: '#bfa06d', park: '#5d8a4a' },
  snow:     { wall: '#cdd9e2', wall2: '#b4c6d4', roof: '#7d97ad', roof2: '#e8f1f7', plaza: '#dfe9f0', road: '#b9c9d6', park: '#7d9b8a' },
  mountain: { wall: '#b9b3a6', wall2: '#a39a89', roof: '#6b6f75', roof2: '#565b61', plaza: '#aaa294', road: '#8f887b', park: '#66805a' },
};
function siteStyle(env){
  var b = WT.classifyBiome(env);
  if (b === 'snow' || b === 'tundra' || b === 'frozenLake') return 'snow';
  if (b === 'desert' || b === 'rockyDesert') return 'desert';
  if (b === 'mountain') return 'mountain';
  return 'green';
}
function labelSprite(c, isBase){
  var cv = document.createElement('canvas'); cv.width = 384; cv.height = 112;
  var g = cv.getContext('2d');
  var w = 372, h = 100, x = 6, y = 6;
  g.fillStyle = c.me ? 'rgba(92,60,4,0.88)' : 'rgba(7,22,42,0.82)';
  g.strokeStyle = c.me ? '#ffd34d' : 'rgba(255,255,255,0.75)';
  g.lineWidth = 4;
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, 22); else g.rect(x, y, w, h);
  g.fill(); g.stroke();
  g.fillStyle = '#ffd34d';
  g.beginPath(); g.arc(x + 26, y + h / 2, 10, 0, 6.3); g.fill();
  g.textAlign = 'center';
  var name = String(c.name || '').replace(/\s+/g, ' ').slice(0, 24);
  g.fillStyle = '#ffffff';
  g.font = '700 34px Arial, sans-serif';
  g.fillText(name, 192, 46, 340);
  g.fillStyle = '#ffd97a';
  g.font = '700 27px Arial, sans-serif';
  var line2 = isBase ? ('⚔ ' + fmtPow(c.warPowerApprox)) :
    ('⭐ ' + (c.palaceLevel != null ? c.palaceLevel : '—') + '   ⚔ ' + fmtPow(c.warPowerApprox));
  g.fillText(line2, 192, 86, 340);
  var tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.own = true;
  tex.anisotropy = 4;
  var mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  var sp = new THREE.Sprite(mat);
  var sc = isBase ? 8.5 : 11.5;
  sp.scale.set(sc, sc * 112 / 384, 1);
  sp.renderOrder = 20;
  return sp;
}
/* facade atlas cells: styles x2 variants, then roofs (see facadeAtlasTex) */
var FACADE_CELL = { green: [0, 1], desert: [2, 3], snow: [4, 5], mountain: [6, 7] };
var ROOF_CELL = { tile: 8, slate: 9, sand: 10, concrete: 11, snow: 12, stone: 13 };
function pickFacade(style, rng){ var c = FACADE_CELL[style] || FACADE_CELL.green; return rng() < 0.5 ? c[0] : c[1]; }
function pickRoofCell(style, rng){
  var r = rng();
  if (style === 'snow') return r < 0.55 ? ROOF_CELL.snow : ROOF_CELL.tile;
  if (style === 'desert') return r < 0.5 ? ROOF_CELL.sand : ROOF_CELL.stone;
  if (style === 'mountain') return r < 0.6 ? ROOF_CELL.slate : ROOF_CELL.stone;
  return r < 0.55 ? ROOF_CELL.tile : ROOF_CELL.concrete;
}
/* pitched/dome crowns stay in the plain batch; flat roofs are the texBox top face */
function roofTopPlain(b, style, x, y, z, w, h, d, rotY, rng, pal){
  var kind = rng();
  if (style === 'snow'){
    if (kind < 0.7) b.prism(x, y + h * 0.10, z, w * 1.12, h * 0.52, d * 1.08, rng() < 0.6 ? pal.roof2 : pal.roof, rotY);
    else b.pyramid(x, y + h * 0.08, z, w * 1.12, h * 0.48, d * 1.12, pal.roof2, rotY);
  } else if (style === 'desert'){
    if (kind < 0.4){ /* flat sand roof: nothing extra needed */ }
    else if (kind < 0.72) b.dome(x, y, z, Math.min(w, d) * 0.34, pal.roof2);
    else b.prism(x, y + h * 0.08, z, w * 1.08, h * 0.36, d * 1.05, pal.roof, rotY);
  } else if (style === 'mountain'){
    if (kind < 0.6) b.prism(x, y + h * 0.08, z, w * 1.1, h * 0.4, d * 1.06, pal.roof2, rotY);
    else b.pyramid(x, y + h * 0.08, z, w * 1.1, h * 0.44, d * 1.1, pal.roof, rotY);
  } else {
    if (kind < 0.55) b.prism(x, y + h * 0.08, z, w * 1.1, h * 0.4, d * 1.05, pal.roof, rotY);
    else if (kind < 0.82) b.pyramid(x, y + h * 0.08, z, w * 1.12, h * 0.48, d * 1.12, pal.roof2, rotY);
    else b.dome(x, y + 0.04, z, Math.min(w, d) * 0.30, pal.roof2);
  }
}
function buildCapitalNear(c, site, tier, style, rng){
  var pal = STYLES[style];
  var R = 5.6 + tier * 1.15; /* builder units; the finished group is scaled by K (=5.4) */
  var K = site.R / R;
  var b = new GeoBatch(), tb = new GeoBatch();
  var glow = new THREE.Group(); /* gold lanterns: basic material, shared geo/mat */
  var accent = c.color || '#b0803a';
  var facade = pickFacade(style, rng);
  var roofc = pickRoofCell(style, rng);
  var tint = rng() < 0.35 ? '#f4ecda' : '#ffffff';
  var GOLD = '#d9b45c';
  function lantern(x, y, z, r){
    var m = new THREE.Mesh(GEO.sphere, MAT.gold);
    m.position.set(x, y, z);
    m.scale.set(r * 2, r * 2, r * 2);
    glow.add(m);
  }
  /* beacon-minaret: square stone base, round shaft, balcony sherefe,
     lit lantern glass, conical cap and a gold finial */
  function minaret(x, z, h, capColor){
    tb.texBox(x, 0.42, z, 0.66, 0.84, 0.66, 0, ROOF_CELL.stone, ROOF_CELL.stone, pal.wall2, K);
    b.cyl(x, 0.55 + h * 0.36, z, 0.175, h * 0.72, pal.wall, true);
    b.cyl(x, 0.55 + h * 0.78, z, 0.32, 0.15, pal.wall2, true);
    b.cyl(x, 0.55 + h * 0.90, z, 0.20, 0.24, '#ffe9b0', true);
    b.cone(x, 0.72 + h * 0.98, z, 0.34, 0.62, capColor, 0);
    b.ball(x, 0.85 + h * 1.02, z, 0.09, 1, GOLD);
    lantern(x, 0.55 + h * 0.90, z, 0.13);
  }
  /* plaza disc with a stone border ring, avenues, ring road, fountain */
  var S = R * 0.70; /* SQUARE wall half-side: corners at 0.99R stay on the flat plateau */
  b.box(0, 0.06, 0, S * 2.36, 0.12, S * 2.36, 0, pal.wall2);
  b.box(0, 0.12, 0, S * 2.24, 0.18, S * 2.24, 0, pal.plaza);
  b.box(0, 0.23, 0, 1.5, 0.06, S * 2.12, 0, pal.road);
  b.box(0, 0.23, 0, S * 2.12, 0.06, 1.5, 0, pal.road);
  var ringSegs = 26;
  for (var ri = 0; ri < ringSegs; ri++){
    var ra = ri / ringSegs * Math.PI * 2;
    var rr2 = R * 0.64;
    b.box(Math.cos(ra) * rr2, 0.23, Math.sin(ra) * rr2, 1.9, 0.06, 1.15, -ra + Math.PI / 2, pal.road);
  }
  var bw = 2.5 + tier * 0.5, bd = (2.5 + tier * 0.5) * 0.92, bh = 1.8 + tier * 0.85;
  var fountX = 0, fountZ = bd * 0.81 + 2.0;
  b.cyl(fountX, 0.32, fountZ, 0.95, 0.32, pal.wall2, true);
  b.cyl(fountX, 0.47, fountZ, 0.78, 0.10, '#5fb2d9', true);
  b.cyl(fountX, 0.62, fountZ, 0.12, 0.4, pal.wall, true);
  b.ball(fountX, 0.90, fountZ, 0.17, 1, GOLD);
  lantern(fountX, 0.90, fountZ, 0.12);
  /* courtyard flower beds (reference richness): hedge-bordered beds with
     bright flower dots in the four plaza quadrants */
  var flowerCols = ['#e75480', '#f2c14e', '#c86dd7', '#ef6f53', '#f5f0e6', '#e88ca0'];
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function(qd){
    var qx = qd[0] * R * 0.44, qz = qd[1] * R * 0.44, qw = R * 0.18, qdpt = R * 0.13;
    b.box(qx, 0.27, qz, qw, 0.10, qdpt, 0, '#3d6b34');
    b.box(qx, 0.30, qz - qdpt / 2, qw, 0.16, 0.10, 0, '#2c5a2b');
    b.box(qx, 0.30, qz + qdpt / 2, qw, 0.16, 0.10, 0, '#2c5a2b');
    b.box(qx - qw / 2, 0.30, qz, 0.10, 0.16, qdpt, 0, '#2c5a2b');
    b.box(qx + qw / 2, 0.30, qz, 0.10, 0.16, qdpt, 0, '#2c5a2b');
    for (var fl = 0; fl < 12; fl++)
      b.box(qx + (rng() - 0.5) * (qw - 0.3), 0.36, qz + (rng() - 0.5) * (qdpt - 0.3), 0.17, 0.10, 0.17,
        rng() * 3, flowerCols[Math.floor(rng() * flowerCols.length)]);
  });
  b.cyl(fountX, 0.23, fountZ, 1.55, 0.05, '#e8dcc0', true); /* fountain surround disc */
  /* palace precinct: three stone terraces with gold edge strips */
  tb.texBox(0, 0.32, 0, bw * 1.62, 0.36, bd * 1.62, 0, ROOF_CELL.stone, ROOF_CELL.stone, pal.wall2, K);
  tb.texBox(0, 0.66, 0, bw * 1.40, 0.34, bd * 1.40, 0, ROOF_CELL.stone, ROOF_CELL.stone, pal.wall, K);
  tb.texBox(0, 0.99, 0, bw * 1.20, 0.32, bd * 1.20, 0, ROOF_CELL.stone, ROOF_CELL.stone, tint, K);
  b.box(0, 0.50, bd * 0.81 + 0.02, bw * 1.60, 0.08, 0.06, 0, GOLD);
  b.box(0, 0.83, bd * 0.70 + 0.02, bw * 1.38, 0.08, 0.06, 0, GOLD);
  b.box(0, 1.15, bd * 0.60 + 0.02, bw * 1.18, 0.08, 0.06, 0, GOLD);
  var terraceTop = 1.15;
  /* main hall + gold cornice + corner turrets + entrance + steps */
  tb.texBox(0, terraceTop + bh / 2, 0, bw, bh, bd, 0, facade, roofc, tint, K);
  b.box(0, terraceTop + bh + 0.06, 0, bw * 1.06, 0.13, bd * 1.06, 0, GOLD);
  var topY = terraceTop + bh;
  for (var ct = 0; ct < 4; ct++){
    var csx = ct % 2 ? 1 : -1, csz = ct < 2 ? 1 : -1;
    b.cyl(csx * bw * 0.52, terraceTop + bh * 0.55, csz * bd * 0.52, 0.30, bh * 1.1, pal.wall2, true);
    b.cone(csx * bw * 0.52, terraceTop + bh * 1.1 + 0.35, csz * bd * 0.52, 0.46, 0.7, pal.roof, ct);
  }
  b.box(0, terraceTop + 0.62, bd / 2 + 0.05, 0.95, 1.24, 0.10, 0, '#2b241c');
  b.box(0, terraceTop + 1.32, bd / 2 + 0.06, 1.3, 0.16, 0.10, 0, GOLD);
  /* warm lit windows across the hall front (reference glow) */
  for (var wn2 = 0; wn2 < 9; wn2++){
    var wx2 = -bw * 0.40 + wn2 * bw * 0.10;
    if (Math.abs(wx2) < bw * 0.13) continue; /* door gap */
    b.box(wx2, terraceTop + bh * 0.68, bd / 2 + 0.04, 0.20, 0.34, 0.06, 0, rng() < 0.72 ? '#ffb85c' : '#54493a');
    b.box(wx2, terraceTop + bh * 0.32, bd / 2 + 0.04, 0.20, 0.34, 0.06, 0, rng() < 0.55 ? '#ffcf8a' : '#54493a');
  }
  for (var pstep = 0; pstep < 3; pstep++)
    b.box(0, 0.95 - pstep * 0.27, bd * 0.60 + 0.35 + pstep * 0.40, 2.4, 0.18, 0.42, 0, pal.plaza);
  /* side wings standing on the plaza against the terrace */
  var wingH = bh * 0.55;
  [-1, 1].forEach(function(sx3){
    var wx3 = sx3 * bw * 1.11;
    tb.texBox(wx3, 0.21 + wingH / 2, 0, bw * 0.60, wingH, bd * 0.66, 0,
      pickFacade(style, rng), pickRoofCell(style, rng), tint, K);
    roofTopPlain(b, style, wx3, 0.21 + wingH, 0, bw * 0.60, wingH, bd * 0.66, 0, rng, pal);
  });
  /* biome crowns on the main hall */
  if (style === 'desert'){
    tb.texBox(0, topY + 0.25, 0, bw * 0.62, 0.5, bd * 0.62, 0, facade, roofc, tint, K);
    tb.texBox(0, topY + 0.72, 0, bw * 0.36, 0.44, bd * 0.36, 0, ROOF_CELL.stone, roofc, pal.wall, K);
    b.dome(0, topY + 0.94, 0, Math.min(bw, bd) * 0.24, pal.roof2);
  } else if (style === 'snow'){
    b.prism(0, topY + bh * 0.10, 0, bw * 1.16, bh * 0.55, bd * 1.10, pal.roof2, 0);
    tb.texBox(0, topY + bh * 0.62, 0, bw * 0.4, bh * 0.4, bd * 0.4, 0, ROOF_CELL.stone, ROOF_CELL.snow, pal.wall2, K);
    b.pyramid(0, topY + bh * 0.95, 0, bw * 0.52, bh * 0.45, bd * 0.52, '#7fb2d9', 0);
  } else if (style === 'mountain'){
    tb.texBox(0, topY + 0.3, 0, bw * 0.7, 0.6, bd * 0.7, 0, ROOF_CELL.stone, ROOF_CELL.slate, pal.wall2, K);
    for (var cr = 0; cr < 4; cr++){ /* crenellations */
      var cxp = -bw * 0.3 + cr * bw * 0.2;
      b.box(cxp, topY + 0.72, bd * 0.33, 0.28, 0.3, 0.24, 0, pal.wall2);
      b.box(cxp, topY + 0.72, -bd * 0.33, 0.28, 0.3, 0.24, 0, pal.wall2);
    }
    b.pyramid(0, topY + 0.85, 0, bw * 0.5, 0.9, bd * 0.5, pal.roof2, 0);
  } else {
    b.dome(0, topY, 0, Math.min(bw, bd) * 0.36, pal.roof2);
    b.cyl(0, topY + Math.min(bw, bd) * 0.36 + 0.45, 0, 0.09, 0.9, GOLD, true);
    b.ball(0, topY + Math.min(bw, bd) * 0.36 + 0.95, 0, 0.20, 1, GOLD);
    lantern(0, topY + Math.min(bw, bd) * 0.36 + 0.95, 0, 0.16);
  }
  /* rear keep: a taller tower block behind the hall with a slate spire */
  if (tier >= 1){
    var keepH = bh * 1.1 + tier * 0.3;
    tb.texBox(0, terraceTop + keepH / 2, -bd * 0.58, bw * 0.52, keepH, bd * 0.36, 0, facade, ROOF_CELL.slate, tint, K);
    b.box(0, terraceTop + keepH + 0.06, -bd * 0.58, bw * 0.58, 0.13, bd * 0.42, 0, GOLD);
    b.cone(0, terraceTop + keepH + 0.55, -bd * 0.58, bw * 0.30, keepH * 0.42, '#3d4b63', rng() * 3);
    b.ball(0, terraceTop + keepH + 0.55 + keepH * 0.24, -bd * 0.58, 0.10, 1, GOLD);
    topY = Math.max(topY, terraceTop + keepH * 1.30);
  }
  /* sculptural twisted silver spires flanking the palace (reference image):
     stacked slabs twisting as they rise, capped in slate with a gold ball */
  function twistedTower(tx2, tz2, th2){
    var steps2 = 7;
    for (var ts2 = 0; ts2 < steps2; ts2++){
      var ty2 = 0.30 + th2 * (ts2 + 0.5) / steps2;
      var tw2 = 0.88 - ts2 * 0.07;
      b.add(GEO.box, tx2, ty2, tz2, tw2, th2 / steps2 * 1.04, tw2, ts2 % 2 ? '#c3ccd4' : '#aeb9c2', [0, ts2 * 0.42, 0]);
    }
    b.cone(tx2, 0.30 + th2 + th2 * 0.16, tz2, 0.40, th2 * 0.32, '#8fa3b8', 0.4);
    b.ball(tx2, 0.30 + th2 + th2 * 0.16 + th2 * 0.17, tz2, 0.10, 1, GOLD);
    lantern(tx2, 0.30 + th2 * 0.9, tz2, 0.13);
  }
  var twH = topY * 1.02;
  twistedTower(-bw * 1.45, -bd * 0.70, twH);
  twistedTower(bw * 1.45, -bd * 0.70, twH);
  topY = Math.max(topY, 0.30 + twH * 1.30);
  /* crown of slender slate spires over the hall roof (reference skyline) */
  var spireN = 5 + tier;
  for (var sp2 = 0; sp2 < spireN; sp2++){
    var sa2 = sp2 / spireN * Math.PI * 2 + rng() * 0.4;
    var sr2 = bw * (0.30 + rng() * 0.20);
    var sxp = Math.cos(sa2) * sr2, szp = Math.sin(sa2) * sr2 * 0.82;
    var sh2 = (terraceTop + bh) * (0.5 + rng() * 0.45);
    b.cyl(sxp, terraceTop + bh + sh2 / 2 - 0.15, szp, 0.15 + rng() * 0.07, sh2, pal.wall, true);
    b.cone(sxp, terraceTop + bh + sh2 + sh2 * 0.26, szp, 0.32 + rng() * 0.10, sh2 * 0.52, sp2 % 2 ? '#3d4b63' : '#2f3b52', rng() * 3);
  }
  /* four palace minaret-beacons framing the precinct (taller at the front) */
  var capColor = style === 'snow' ? pal.roof2 : pal.roof;
  minaret(-bw * 1.02, bd * 1.02, topY * 1.45, capColor);
  minaret(bw * 1.02, bd * 1.02, topY * 1.45, capColor);
  minaret(-bw * 1.02, -bd * 1.02, topY * 1.22, capColor);
  minaret(bw * 1.02, -bd * 1.02, topY * 1.22, capColor);
  /* flagpole on the top terrace with the city-colour banner */
  b.cyl(0, (terraceTop + topY + 1.6) / 2, bd * 0.52, 0.05, topY + 0.45, '#8a8a86', true);
  b.box(0.62, topY + 1.25, bd * 0.52, 1.25, 0.62, 0.06, 0, accent);
  /* districts: deterministic ring layout outside the palace precinct.
     Walls wear the facade atlas; tall blocks get a cornice or a setback. */
  var rings = [Math.max(R * 0.44, bw * 1.15 + 1.9), R * 0.66, R * 0.84];
  var counts = [6 + tier, 8 + tier * 2, 10 + tier * 2];
  for (var rg2 = 0; rg2 < 3; rg2++){
    var slots = counts[rg2];
    var phase = rng() * Math.PI * 2;
    for (var si2 = 0; si2 < slots; si2++){
      var ang = phase + si2 / slots * Math.PI * 2 + (rng() - 0.5) * 0.22;
      var street = Math.abs(Math.sin(ang * 2)) < 0.10 || Math.abs(Math.cos(ang * 2)) < 0.10;
      if (street) continue;
      var bx2 = Math.cos(ang) * rings[rg2], bz2 = Math.sin(ang) * rings[rg2];
      if (Math.abs(bx2) < bw * 1.55 && Math.abs(bz2) < bd * 1.05) continue; /* palace precinct */
      if (Math.abs(bx2) > S - 1.3 || Math.abs(bz2) > S - 1.3) continue; /* inside the city square */
      var fdx = bx2 - fountX, fdz = bz2 - fountZ;
      if (fdx * fdx + fdz * fdz < 4.8) continue; /* fountain clearing */
      var rot = -ang + Math.PI / 2 + (rng() - 0.5) * 0.14;
      var w2 = 1.05 + rng() * 1.3 + tier * 0.16;
      var d2 = 1.0 + rng() * 1.0 + tier * 0.08;
      var isCommercial = rg2 === 0 && rng() < 0.55;
      var h2 = (isCommercial ? 1.9 + rng() * 1.6 : 1.0 + rng() * 1.5) * (1 + tier * 0.16);
      tb.texBox(bx2, 0.18 + h2 / 2, bz2, w2, h2, d2, rot, pickFacade(style, rng), pickRoofCell(style, rng),
        rng() < 0.25 ? '#efe6d2' : tint, K);
      var top2 = 0.18 + h2;
      if (h2 > 1.9){
        tb.texBox(bx2, top2 + 0.27, bz2, w2 * 0.6, 0.54, d2 * 0.6, rot, facade, roofc, tint, K);
        roofTopPlain(b, style, bx2, top2 + 0.54, bz2, w2 * 0.6, 0.54, d2 * 0.6, rot, rng, pal);
      } else {
        roofTopPlain(b, style, bx2, top2, bz2, w2, h2, d2, rot, rng, pal);
        if (h2 > 1.55) b.box(bx2, top2 + 0.05, bz2, w2 * 1.08, 0.12, d2 * 1.08, rot, pal.wall2);
      }
    }
  }
  /* market stalls flanking the south avenue, beyond the precinct (tier>=1) */
  if (tier >= 1){
    var stallZ0 = bd * 1.15 + 1.1;
    for (var mk = 0; mk < 4 + tier; mk++){
      var mz2 = stallZ0 + Math.floor(mk / 2) * 1.55;
      if (mz2 > S - 0.9) continue;
      var mx = (mk % 2 ? -1.85 : 1.85) + (rng() - 0.5) * 0.3;
      var mrot = (rng() - 0.5) * 0.3;
      b.box(mx, 0.5, mz2, 0.9, 0.65, 0.8, mrot, pal.wall2);
      b.box(mx, 0.92, mz2, 1.15, 0.10, 1.0, mrot, mk % 2 ? accent : pal.roof);
    }
  }
  /* parks: discs with the same jittered canopies as the wild forest */
  var parks = 2 + Math.floor(rng() * 2);
  for (var pk = 0; pk < parks; pk++){
    var pa = rng() * Math.PI * 2, pr2 = R * (0.5 + rng() * 0.3);
    var px = Math.cos(pa) * pr2, pz = Math.sin(pa) * pr2;
    if (Math.abs(px) < bw * 1.5 && Math.abs(pz) < bd) continue;
    if (Math.abs(px) > S - 1.4 || Math.abs(pz) > S - 1.4) continue;
    b.cyl(px, 0.24, pz, 0.9 + rng() * 0.5, 0.10, style === 'snow' ? '#9db8a8' : pal.park, true);
    for (var pt = 0; pt < 3; pt++){
      var tx3 = px + (rng() - 0.5) * 1.2, tz3 = pz + (rng() - 0.5) * 1.2;
      var tsc = 0.85 + rng() * 0.5;
      var trunkH = 1.45 * tsc;
      b.cyl(tx3, 0.15 + trunkH / 2, tz3, 0.05 + tsc * 0.06, trunkH, '#6b4a2f', true);
      b.add(GEO.broadTop, tx3, 0.30, tz3, tsc, tsc, tsc,
        style === 'snow' ? '#5d7d6e' : (rng() < 0.3 ? ['#c96a2e', '#b84a32', '#d9a441'][Math.floor(rng() * 3)] : '#3e7a33'));
    }
  }
  /* visible damage: scorch patches + darkened palace patch */
  var dmg = clamp(c.damagePct || 0, 0, 100);
  if (dmg >= 5){
    var scorch = Math.min(10, Math.round(dmg / 9));
    for (var sc = 0; sc < scorch; sc++){
      var sa = rng() * Math.PI * 2, sr = R * (0.3 + rng() * 0.55);
      b.box(Math.cos(sa) * sr, 0.30, Math.sin(sa) * sr, 0.9 + rng(), 0.22, 0.8 + rng(), rng() * 3, '#33302b');
    }
    b.box(bw * 0.3, terraceTop + bh * 0.5, bd * 0.3, bw * 0.4, bh * 0.4, bd * 0.4, 0.2, '#4a443c');
  }
  /* night lights (user): street/window glows scattered through the
     districts — one shared additive material ramped up after dark */
  (function(){
    var ptsArr = [];
    for (var lp = 0; lp < 130; lp++){
      var la = rng() * Math.PI * 2, lr2 = R * (0.18 + rng() * 0.72);
      var lx = Math.cos(la) * lr2, lz = Math.sin(la) * lr2;
      if (Math.abs(lx) > S - 0.8 || Math.abs(lz) > S - 0.8) continue;
      ptsArr.push(lx, 0.5 + rng() * 1.8, lz);
    }
    for (var lw = 0; lw < 10; lw++) ptsArr.push(-bw * 0.4 + lw * bw * 0.09, terraceTop + bh * 0.5, bd / 2 + 0.15);
    var lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(ptsArr, 3));
    var lpMesh = new THREE.Points(lg, MAT.cityLights);
    lpMesh.frustumCulled = false;
    glow.add(lpMesh);
  })();
  var g = new THREE.Group();
  g.add(b.build(MAT.vc));
  g.add(tb.build(MAT.texCity, true));
  g.add(glow);
  g.scale.setScalar(K);
  return { group: g, topY: topY * K };
}
function buildCapitalFar(c, site, tier, style, rng){
  /* Far LOD must still read as a grand city: this is what shows at
     normal map zoom. Same merged-batch + facade-atlas technique, coarser.
     (No perimeter wall — open city, user v3.6.98.) */
  var pal = STYLES[style];
  var R = 5.6 + tier * 1.15;
  var K = site.R / R;
  var b = new GeoBatch(), tb = new GeoBatch();
  var accent = c.color || '#b0803a';
  var facade = pickFacade(style, rng);
  var GOLD = '#d9b45c';
  var S = R * 0.70; /* city square half-side (no wall around it) */
  b.box(0, 0.06, 0, S * 2.36, 0.12, S * 2.36, 0, pal.wall2);
  b.box(0, 0.12, 0, S * 2.24, 0.18, S * 2.24, 0, pal.plaza);
  /* terraced palace with gold cornice and a tall central spire */
  var bw = 2.5 + tier * 0.5, bh = 2.1 + tier * 0.95;
  tb.texBox(0, 0.45, 0, bw * 1.5, 0.5, bw * 1.38, 0, ROOF_CELL.stone, ROOF_CELL.stone, pal.wall2, K);
  tb.texBox(0, 0.7 + bh / 2, 0, bw, bh, bw * 0.92, 0, facade, pickRoofCell(style, rng), '#ffffff', K);
  b.box(0, 0.7 + bh + 0.06, 0, bw * 1.06, 0.13, bw * 0.98, 0, GOLD);
  var topY = 0.7 + bh;
  if (style === 'desert') b.dome(0, topY, 0, bw * 0.30, pal.roof2);
  else if (style === 'snow') b.prism(0, topY + 0.2, 0, bw * 1.14, bh * 0.5, bw * 1.0, pal.roof2, 0);
  else if (style === 'mountain') b.pyramid(0, topY + 0.5, 0, bw * 0.72, 1.1, bw * 0.66, pal.roof, 0);
  else b.dome(0, topY, 0, bw * 0.34, pal.roof2);
  b.cone(0, topY + 1.35, 0, 0.26, 1.5, accent, 0);
  b.ball(0, topY + 2.15, 0, 0.15, 1, GOLD);
  /* corner minaret-beacons: tall silhouettes framing the palace */
  var capColor = style === 'snow' ? pal.roof2 : pal.roof;
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function(sg, idx2){
    var mx2 = sg[0] * bw * 1.05, mz2 = sg[1] * bw * 0.97;
    var mh = (sg[1] > 0 ? topY * 1.4 : topY * 1.18);
    b.cyl(mx2, mh / 2 + 0.2, mz2, 0.18, mh, pal.wall, true);
    b.cyl(mx2, mh * 0.8 + 0.2, mz2, 0.30, 0.14, pal.wall2, true);
    b.cone(mx2, mh + 0.55, mz2, 0.32, 0.7, capColor, idx2);
    b.ball(mx2, mh + 0.95, mz2, 0.10, 1, GOLD);
  });
  /* reference skyline at far LOD: twisted silver towers + slate spire crown */
  [-1, 1].forEach(function(sg2){
    var tx4 = sg2 * bw * 1.30, tz4 = -bw * 0.57; /* far builder has bw/bh only (no bd) */
    for (var ts3 = 0; ts3 < 5; ts3++)
      b.add(GEO.box, tx4, 0.35 + topY * 0.16 * (ts3 + 0.5), tz4, 0.8 - ts3 * 0.09, topY * 0.17,
        0.8 - ts3 * 0.09, ts3 % 2 ? '#c3ccd4' : '#aeb9c2', [0, ts3 * 0.42, 0]);
    b.cone(tx4, 0.35 + topY * 0.96, tz4, 0.36, topY * 0.3, '#8fa3b8', 0.4);
  });
  for (var fs2 = 0; fs2 < 4 + tier; fs2++){
    var fa2 = fs2 / (4 + tier) * Math.PI * 2 + 0.4;
    var fx2 = Math.cos(fa2) * bw * 0.34, fz2 = Math.sin(fa2) * bw * 0.28;
    b.cyl(fx2, topY + topY * 0.22, fz2, 0.15, topY * 0.45, pal.wall, true);
    b.cone(fx2, topY + topY * 0.58, fz2, 0.30, topY * 0.3, '#3d4b63', fa2);
  }
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function(qd2){ /* courtyard gardens */
    b.box(qd2[0] * R * 0.44, 0.26, qd2[1] * R * 0.44, R * 0.18, 0.10, R * 0.13, 0, '#3d6b34');
  });
  /* district blocks filling the wall */
  var blocks = 10 + tier * 4;
  for (var i = 0; i < blocks; i++){
    var a = rng() * Math.PI * 2, rr3 = R * (0.42 + rng() * 0.46);
    var bx3 = Math.cos(a) * rr3, bz3 = Math.sin(a) * rr3;
    if (Math.abs(bx3) < bw * 1.45 && Math.abs(bz3) < bw * 1.1) continue;
    if (Math.abs(bx3) > S - 1.1 || Math.abs(bz3) > S - 1.1) continue; /* inside the city square */
    var h3 = 0.9 + rng() * (1.1 + tier * 0.35);
    var w3 = 1.0 + rng() * 1.2;
    var brot = rng() * 3;
    tb.texBox(bx3, 0.2 + h3 / 2, bz3, w3, h3, w3, brot,
      pickFacade(style, rng), pickRoofCell(style, rng), '#ffffff', K);
    b.pyramid(bx3, 0.2 + h3 + 0.22, bz3, w3 * 1.1, 0.45, w3 * 1.1, pal.roof, brot);
  }
  (function(){ /* far-LOD night lights (user) */
    var ptsArr = [];
    for (var lp = 0; lp < 60; lp++){
      var la = rng() * Math.PI * 2, lr2 = R * (0.2 + rng() * 0.7);
      var lx = Math.cos(la) * lr2, lz = Math.sin(la) * lr2;
      if (Math.abs(lx) > S - 0.8 || Math.abs(lz) > S - 0.8) continue;
      ptsArr.push(lx, 0.5 + rng() * 1.5, lz);
    }
    var lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(ptsArr, 3));
    var lpMesh = new THREE.Points(lg, MAT.cityLights);
    lpMesh.frustumCulled = false;
    b._farLights = lpMesh; /* attached to the far group below */
  })();
  var g = new THREE.Group();
  g.add(b.build(MAT.vc));
  g.add(tb.build(MAT.texCity, true));
  if (b._farLights) g.add(b._farLights);
  g.scale.setScalar(K);
  return g;
}
function buildBaseCamp(c, site, rng){
  var tier = site.tier || 0;
  var baseR = (5.6 + tier * 1.15) * 0.62;
  var K = site.R / baseR;
  var R = baseR * 0.62;
  var b = new GeoBatch();
  b.cyl(0, 0.10, 0, R, 0.2, '#9a8d76', true);
  var segs = 12;
  for (var i = 0; i < segs; i++){
    var a = i / segs * Math.PI * 2;
    if (Math.abs(Math.sin(a)) > 0.94 && Math.cos(a) > 0) continue;
    b.box(Math.cos(a) * R, 0.55, Math.sin(a) * R, R * 0.36, 0.9, 0.22, -a + Math.PI / 2, '#8a6f4d');
  }
  b.cyl(-R * 0.92, 1.1, 0, 0.16, 2.2, '#6b5136', true);
  b.cyl(R * 0.92, 1.1, 0, 0.16, 2.2, '#6b5136', true);
  b.prism(-R * 0.35, 1.05, -R * 0.2, 1.5, 0.85, 1.7, '#5d6e46', 0.3);
  b.prism(R * 0.38, 1.0, R * 0.25, 1.3, 0.8, 1.5, '#7a6a45', -0.2);
  b.box(0, 1.15, 0, 0.14, 2.3, 0.14, 0, '#5a4630');
  b.box(0.62, 2.05, 0, 1.2, 0.6, 0.07, 0, c.color || '#b0803a');
  (function(){ /* camp lights after dark */
    var ptsArr = [];
    for (var lp = 0; lp < 14; lp++){
      var la = rng() * Math.PI * 2, lr2 = R * (0.2 + rng() * 0.75);
      ptsArr.push(Math.cos(la) * lr2, 0.4 + rng() * 0.8, Math.sin(la) * lr2);
    }
    var lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(ptsArr, 3));
    var lpMesh = new THREE.Points(lg, MAT.cityLights);
    lpMesh.frustumCulled = false;
    b._campLights = lpMesh;
  })();
  var g = new THREE.Group();
  if (b._campLights) g.add(b._campLights);
  g.add(b.build(MAT.vc));
  g.scale.setScalar(K);
  return { group: g, topY: 2.6 * K };
}
function citySites(pts){
  return pts.map(function(c){
    var w = WT.gameToWorld(c.position.x, c.position.y);
    var tier = WT.capitalTier(c);
    var R = c.isBase ? WT.capitalRadius(tier) * 0.62 : WT.capitalRadius(tier);
    var env = WT.field.sample(w.x, w.z);
    var hs = Math.max(env.y, 72);
    if (env.y < 7) hs = 104; /* floors x20 with the relief */
    return { c: c, gx: w.x, gz: w.z, tier: tier, R: R, hs: hs, env: env,
      id: c.me ? 'me' : c.id };
  });
}
/* attack staging heights follow the grand capitals: aim at palace roofs,
   orbit above the minarets, flank the assault from outside the city */
function siteByKey(v, idKey){
  if (!v || !v.citySites || idKey == null) return null;
  for (var k in v.citySites){
    var st2 = v.citySites[k];
    if (String(st2.id) === String(idKey) || String(st2.c.id) === String(idKey)) return st2;
  }
  return null;
}
function siteTopOffset(v, idKey, dflt){
  var st3 = siteByKey(v, idKey);
  return st3 ? clamp(st3.R * 0.85, 180, 5850) : (dflt ? dflt * SCW : 90); /* caps scale with the capitals; defaults ride the x15 land */
}
function buildCapitals(v, sites, opts){
  if (v.capitalGroup){ v.scene.remove(v.capitalGroup); disposeGroup(v.capitalGroup); }
  var group = new THREE.Group();
  v.cityPos = {}; v.citySites = {}; v.cityProxies = []; v._pulseRings = []; v._labels = [];
  sites.forEach(function(site){
    var c = site.c;
    var rng = mulberry(hashStr(String(c.id) + ':' + c.position.x + ',' + c.position.y));
    var gy = site.hs;
    var capitalGroup = new THREE.Group();
    capitalGroup.position.set(site.gx, gy - 0.12, site.gz);
    var topY = 4;
    if (c.isBase){
      var bc = buildBaseCamp(c, site, rng);
      capitalGroup.add(bc.group); topY = bc.topY;
      var lod = new THREE.LOD();
      lod.addLevel(bc.group, 0);
      capitalGroup.add(lod);
    } else {
      var style = siteStyle(site.env);
      var near = buildCapitalNear(c, site, site.tier, style, rng);
      var far = buildCapitalFar(c, site, site.tier, style, mulberry(hashStr('far:' + c.id)));
      topY = near.topY;
      var lod2 = new THREE.LOD();
      lod2.addLevel(near.group, 0);
      lod2.addLevel(far, 315000); /* far LOD only across the x15 continent */ /* FULL near detail at every practical zoom — the far LOD is only for cities across the continent */
      capitalGroup.add(lod2);
    }
    group.add(capitalGroup);
    /* hit proxy (invisible but raycastable) */
    var proxy = new THREE.Mesh(new THREE.CylinderGeometry(site.R * 1.05, site.R * 1.05, Math.max(3, topY + 2), 10), MAT.proxy);
    proxy.position.set(site.gx, gy + (topY + 2) / 2, site.gz);
    proxy.userData.cityId = site.id;
    proxy.userData.sharedGeo = false;
    group.add(proxy);
    v.cityProxies.push(proxy);
    /* label (user): your OWN city always shows its name + power; every other
       city is labelled only while selected (tapped) — never written on the map */
    if (c.me || (opts && String(opts.selectedId) === String(site.id))){
      var label = labelSprite(c, !!c.isBase);
      label.scale.multiplyScalar(clamp(site.R / 720, 3, 9.6)); /* labels grow with the grander cities (/720 keeps the old relative size on the x15 land) */
      label.position.set(site.gx, gy + topY + 4.6 * SCW, site.gz);
      group.add(label);
      v._labels.push({ sp: label, w: label.scale.x, h: label.scale.y }); /* scaled live with zoom in the loop */
    }
    /* selected gold ring */
    if (opts && String(opts.selectedId) === String(site.id)){
      var ring = new THREE.Mesh(new THREE.TorusGeometry(site.R * 1.18, Math.max(0.16, site.R * 0.012), 8, 48), MAT.gold);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(site.gx, gy + 7, site.gz);
      group.add(ring);
      v._pulseRings.push(ring);
    }
    /* ground shadow blob (cheap AO under the capital) */
    var blob = new THREE.Mesh(new THREE.CircleGeometry(site.R * 1.12, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.16, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    blob.position.set(site.gx, gy + 1.2, site.gz);
    blob.renderOrder = 1;
    group.add(blob);
    v.cityPos[site.id] = new THREE.Vector3(site.gx, gy, site.gz);
    if (c.me) v.cityPos.me = new THREE.Vector3(site.gx, gy, site.gz);
    v.cityPos['id_' + site.id] = new THREE.Vector3(site.gx, gy, site.gz);
    v.citySites[site.id] = site;
  });
  /* radar rings around own capital */
  var selfSite = null;
  sites.forEach(function(s){ if (s.c.me) selfSite = s; });
  if (selfSite && selfSite.c.radar && selfSite.c.radar.tier > 0){
    for (var ri2 = 0; ri2 < 3; ri2++){
      var ptsRing = [];
      var rad = selfSite.R * (1.7 + ri2 * 0.9);
      for (var pj = 0; pj <= 48; pj++){
        var pa2 = pj / 48 * Math.PI * 2;
        var px2 = selfSite.gx + Math.cos(pa2) * rad, pz2 = selfSite.gz + Math.sin(pa2) * rad;
        ptsRing.push(new THREE.Vector3(px2, (v.grid ? heightAt(v.grid, px2, pz2) : selfSite.hs) + 10, pz2));
      }
      var ringGeo = new THREE.BufferGeometry().setFromPoints(ptsRing);
      var ringLine = new THREE.Line(ringGeo, new THREE.LineBasicMaterial({
        color: 0x38bdf8, transparent: true, opacity: 0.62 - ri2 * 0.16 }));
      group.add(ringLine);
    }
  }
  v.scene.add(group);
  v.capitalGroup = group;
  if (v._stats) v._stats.cities = sites.length;
}

/* ---------------- vehicles / flames for attacks & marches ---------------- */
function makeJet(){
  var g = new THREE.Group();
  var body = new THREE.Mesh(GEO.jetBody, MAT.jet);
  body.scale.set(1.15, 1.15, 1.15);
  g.add(body);
  var wing = new THREE.Mesh(GEO.box, MAT.jetDark);
  wing.scale.set(2.5, 0.08, 0.8); wing.position.set(0, -0.05, -0.25);
  g.add(wing);
  var tail = new THREE.Mesh(GEO.box, MAT.jetDark);
  tail.scale.set(0.9, 0.08, 0.5); tail.position.set(0, 0.05, -1.25);
  g.add(tail);
  g.scale.setScalar(81); /* attack props x15 with the cities */
  return g;
}
function makeMissile(){
  var g = new THREE.Group();
  var body = new THREE.Mesh(GEO.missileBody, MAT.missile);
  g.add(body);
  var tip = new THREE.Mesh(GEO.missileTip, MAT.missileTip);
  tip.position.z = 1.6;
  g.add(tip);
  g.scale.setScalar(81); /* attack props x15 with the cities */
  return g;
}
function makeTank(){
  var g = new THREE.Group();
  var hull = new THREE.Mesh(GEO.box, MAT.tank);
  hull.scale.set(0.9, 0.45, 1.7); hull.position.y = 0.35;
  g.add(hull);
  var turret = new THREE.Mesh(GEO.box, MAT.tankDark);
  turret.scale.set(0.6, 0.32, 0.85); turret.position.set(0, 0.72, -0.1);
  g.add(turret);
  var barrel = new THREE.Mesh(GEO.cyl, MAT.tankDark);
  barrel.scale.set(0.14, 0.9, 0.14);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.72, 0.75);
  g.add(barrel);
  g.scale.setScalar(81); /* attack props x15 with the cities */
  return g;
}
/* ---------------- particle explosions ----------------
   Fireball cores, ejecta sparks, debris, a swelling smoke column, a racing
   shockwave ring and pooled point-light flashes replace the old cartoon
   orange sphere. Two pooled THREE.Points systems (additive fire, normal
   smoke) with per-particle size/colour/alpha ramps; burning cities keep
   emitting through updateFx for the full 60s fire window. */
var FX_VERT = 'attribute float aSize; attribute float aAlpha; attribute vec3 aColor; varying vec3 vC; varying float vA; uniform float uScale; void main(){ vC = aColor; vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp(aSize * uScale / max(1.0, -mv.z), 1.0, 1100.0); gl_Position = projectionMatrix * mv; }';
var FX_FRAG = 'uniform sampler2D uTex; varying vec3 vC; varying float vA; void main(){ vec4 t = texture2D(uTex, gl_PointCoord); gl_FragColor = vec4(vC, vA * t.a); if (gl_FragColor.a < 0.003) discard; }';
function makeFxPoints(max, additive, tex, order){
  var geo = new THREE.BufferGeometry();
  var pos = new Float32Array(max * 3), col = new Float32Array(max * 3);
  var siz = new Float32Array(max), alp = new Float32Array(max);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alp, 1).setUsage(THREE.DynamicDrawUsage));
  var mat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: tex }, uScale: { value: 600 } },
    vertexShader: FX_VERT, fragmentShader: FX_FRAG,
    transparent: true, depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  var pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = order;
  return {
    points: pts, max: max, cursor: 0,
    pos: pos, col: col, siz: siz, alp: alp,
    vel: new Float32Array(max * 3), life: new Float32Array(max), ttl: new Float32Array(max),
    s0: new Float32Array(max), grow: new Float32Array(max), grav: new Float32Array(max),
    drag: new Float32Array(max), a0: new Float32Array(max),
    c0: new Float32Array(max * 3), c1: new Float32Array(max * 3),
  };
}
function fxSpawn(sys, x, y, z, vx, vy, vz, ttl, size, grow, grav, drag, a0, cr0, cg0, cb0, cr1, cg1, cb1){
  var i = sys.cursor; sys.cursor = (i + 1) % sys.max;
  var i3 = i * 3;
  sys.pos[i3] = x; sys.pos[i3 + 1] = y; sys.pos[i3 + 2] = z;
  sys.vel[i3] = vx; sys.vel[i3 + 1] = vy; sys.vel[i3 + 2] = vz;
  sys.life[i] = ttl; sys.ttl[i] = ttl; sys.s0[i] = size; sys.grow[i] = grow;
  sys.grav[i] = grav; sys.drag[i] = drag; sys.a0[i] = a0;
  sys.c0[i3] = cr0; sys.c0[i3 + 1] = cg0; sys.c0[i3 + 2] = cb0;
  sys.c1[i3] = cr1; sys.c1[i3 + 1] = cg1; sys.c1[i3 + 2] = cb1;
  sys.alp[i] = a0; sys.siz[i] = size;
}
function fxStep(sys, dt){
  var pos = sys.pos, vel = sys.vel, n = sys.max;
  for (var i = 0; i < n; i++){
    if (sys.life[i] <= 0){ if (sys.alp[i] !== 0) sys.alp[i] = 0; continue; }
    sys.life[i] -= dt;
    if (sys.life[i] <= 0){ sys.alp[i] = 0; continue; }
    var i3 = i * 3;
    var dr = Math.exp(-sys.drag[i] * dt);
    vel[i3] *= dr; vel[i3 + 2] *= dr;
    vel[i3 + 1] = vel[i3 + 1] * dr + sys.grav[i] * dt;
    pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
    var af = 1 - sys.life[i] / sys.ttl[i];
    var fadeIn = Math.min(1, af / 0.10);
    var fadeOut = af < 0.45 ? 1 : 1 - (af - 0.45) / 0.55;
    sys.alp[i] = sys.a0[i] * fadeIn * fadeOut;
    sys.siz[i] = Math.max(0.12, sys.s0[i] * (1 + sys.grow[i] * af));
    sys.col[i3] = sys.c0[i3] + (sys.c1[i3] - sys.c0[i3]) * af;
    sys.col[i3 + 1] = sys.c0[i3 + 1] + (sys.c1[i3 + 1] - sys.c0[i3 + 1]) * af;
    sys.col[i3 + 2] = sys.c0[i3 + 2] + (sys.c1[i3 + 2] - sys.c0[i3 + 2]) * af;
  }
  var g = sys.points.geometry;
  g.attributes.position.needsUpdate = true;
  g.attributes.aColor.needsUpdate = true;
  g.attributes.aSize.needsUpdate = true;
  g.attributes.aAlpha.needsUpdate = true;
}
function initFx(v){
  if (v.fx) return v.fx;
  var fx = {
    fire: makeFxPoints(2600, true, puffTexture('fire'), 180), /* point size x15 */
    smoke: makeFxPoints(3400, false, puffTexture('smoke'), 195),
    rings: [], flashes: [],
    _fAcc: {}, _sAcc: {},
  };
  v.scene.add(fx.fire.points); v.scene.add(fx.smoke.points);
  for (var i = 0; i < 3; i++){
    var li = new THREE.PointLight(0xffa84e, 0, 0, 1.8);
    v.scene.add(li);
    fx.flashes.push({ light: li, energy: 0 });
  }
  v.fx = fx;
  return fx;
}
function fxFlash(fx, pos, power){
  var best = null;
  for (var i = 0; i < fx.flashes.length; i++)
    if (!best || fx.flashes[i].energy < best.energy) best = fx.flashes[i];
  best.light.position.set(pos.x, pos.y + 30, pos.z);
  best.light.distance = 13500 * power;
  best.energy = 12600 * power;
  best.light.intensity = best.energy;
}
function spawnExplosion(v, pos, power){
  if (!v || !pos) return;
  var fx = initFx(v);
  power = power || 1;
  var rnd = Math.random, i, j, k2, m, th, ph, sp;
  /* fireball: bright cores rushing outward and up, cooling orange -> red */
  var nf = Math.round(64 * power);
  for (i = 0; i < nf; i++){
    th = rnd() * 6.283; ph = Math.acos(rnd() * 0.9 - 0.45);
    sp = (12 + rnd() * 42) * SCW * (0.7 + power * 0.45); /* speeds x15 */
    fxSpawn(fx.fire, pos.x, pos.y + 7.5, pos.z,
      Math.sin(ph) * Math.cos(th) * sp, Math.abs(Math.cos(ph)) * sp * 0.75 + 9 * SCW, Math.sin(ph) * Math.sin(th) * sp,
      0.45 + rnd() * 0.65, (9.6 + power * 9.0) * SCW * (0.7 + rnd() * 0.8), -0.55 * SCW, 3.2, 1.4, 0.95,
      2.2, 1.5, 0.65, 0.85, 0.22, 0.03);
  }
  /* white-hot ejecta sparks arcing under gravity */
  var ns = Math.round(52 * power);
  for (j = 0; j < ns; j++){
    th = rnd() * 6.283; sp = (30 + rnd() * 66) * SCW * (0.6 + power * 0.4);
    fxSpawn(fx.fire, pos.x, pos.y + 9, pos.z,
      Math.cos(th) * sp, (24 + rnd() * 54 * (0.5 + power * 0.3)) * SCW, Math.sin(th) * sp,
      0.7 + rnd() * 1.1, (2.1 + rnd() * 3.3) * SCW, -0.4 * SCW, -26 * SCW, 0.25, 1,
      2.4, 1.9, 1.1, 1.0, 0.38, 0.05);
  }
  /* smoke column: near-black at birth, swelling and greying as it cools */
  var nk = Math.round(42 * power);
  for (k2 = 0; k2 < nk; k2++){
    th = rnd() * 6.283;
    var rr = rnd() * (7.2 + power * 7.8) * SCW;
    fxSpawn(fx.smoke, pos.x + Math.cos(th) * rr, pos.y + 15 + rnd() * 30, pos.z + Math.sin(th) * rr,
      Math.cos(th) * (1 + rnd() * 2.4) * SCW, (21 + rnd() * 30 + power * 9) * SCW, Math.sin(th) * (1 + rnd() * 2.4) * SCW,
      2.6 + rnd() * 3.4, (12.0 + power * 10.2) * SCW * (0.7 + rnd() * 0.7), 2.4 * SCW, 1.1, 0.55, 0.5,
      0.13, 0.11, 0.10, 0.52, 0.52, 0.53);
  }
  /* debris + ground dust thrown sideways */
  var nd = Math.round(30 * power);
  for (m = 0; m < nd; m++){
    th = rnd() * 6.283; sp = (24 + rnd() * 54) * SCW * (0.6 + power * 0.35);
    fxSpawn(fx.smoke, pos.x, pos.y + 6, pos.z,
      Math.cos(th) * sp, (12 + rnd() * 36) * SCW, Math.sin(th) * sp,
      0.8 + rnd() * 0.9, (3.0 + rnd() * 5.4) * SCW, -0.25 * SCW, -24 * SCW, 0.7, 0.85,
      0.24, 0.20, 0.16, 0.45, 0.42, 0.40);
  }
  /* shockwave ring racing across the ground */
  var ringMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.8,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  var ring = new THREE.Mesh(GEO.ringFlat, ringMat);
  ring.position.set(pos.x, pos.y + 63, pos.z);
  ring.renderOrder = 11;
  v.scene.add(ring);
  fx.rings.push({ mesh: ring, t: 0, dur: 0.5 + power * 0.16, maxR: (42 + power * 78) * SCW });
  fxFlash(fx, pos, power);
  /* NO camera shake, ever (user-confirmed repeatedly): explosions are
     light, particles and sound only — the view never trembles. */
}
function spawnTrailPuff(v, pos){
  var fx = initFx(v);
  fxSpawn(fx.smoke, pos.x, pos.y, pos.z,
    (Math.random() - 0.5) * 2.1 * SCW, (2.4 + Math.random() * 3.6) * SCW, (Math.random() - 0.5) * 4.2 * SCW,
    2.2 + Math.random() * 1.8, (3.3 + Math.random() * 3.0) * SCW, 2.6 * SCW, 0.7, 0.9, 0.4,
    0.62, 0.63, 0.64, 0.78, 0.79, 0.80);
  if (Math.random() < 0.6)
    fxSpawn(fx.fire, pos.x, pos.y, pos.z, 0, 0.4 * SCW, 0,
      0.22 + Math.random() * 0.2, (3.0 + Math.random() * 2.7) * SCW, -0.4 * SCW, 1.2, 1.5, 0.9,
      2.2, 1.4, 0.5, 1.0, 0.35, 0.05);
}
function updateFx(v, dt, t){
  var fx = v.fx; if (!fx) return;
  var hPx = Math.max(2, v.renderer.domElement.height || 600);
  var uS = hPx * 0.5 * (v.camera.projectionMatrix.elements[5] || 2.4);
  fx.fire.points.material.uniforms.uScale.value = uS;
  fx.smoke.points.material.uniforms.uScale.value = uS;
  fxStep(fx.fire, dt); fxStep(fx.smoke, dt);
  for (var ri = fx.rings.length - 1; ri >= 0; ri--){
    var rg = fx.rings[ri]; rg.t += dt;
    var kf = rg.t / rg.dur;
    if (kf >= 1){
      v.scene.remove(rg.mesh);
      if (rg.mesh.material) rg.mesh.material.dispose();
      fx.rings.splice(ri, 1);
    } else {
      var e = 1 - Math.pow(1 - kf, 2.2);
      var sc = 1 + e * rg.maxR;
      rg.mesh.scale.set(sc, 1, sc);
      rg.mesh.material.opacity = 0.8 * (1 - kf) * (1 - kf);
    }
  }
  fx.flashes.forEach(function(f){
    if (f.energy > 0){
      f.energy *= Math.exp(-dt * 7);
      if (f.energy < 1){ f.energy = 0; f.light.intensity = 0; }
      else f.light.intensity = f.energy;
    }
  });
  /* continuous burning-city emission: flame tongues + rising smoke column */
  var emitAt = function(key, cx, cy, cz, rad){
    fx._fAcc[key] = (fx._fAcc[key] || 0) + dt * 30;
    fx._sAcc[key] = (fx._sAcc[key] || 0) + dt * 15;
    while (fx._fAcc[key] >= 1){
      fx._fAcc[key] -= 1;
      var a = Math.random() * 6.283, r1 = Math.random() * rad;
      fxSpawn(fx.fire, cx + Math.cos(a) * r1, cy + 9, cz + Math.sin(a) * r1,
        (Math.random() - 0.5) * 3.6 * SCW, (9.6 + Math.random() * 10.2) * SCW, (Math.random() - 0.5) * 3.6 * SCW,
        0.34 + Math.random() * 0.42, (6.6 + Math.random() * 9.0) * SCW, -0.5 * SCW, 4.5, 1.2, 0.85,
        2.2, 1.35, 0.5, 0.9, 0.24, 0.03);
    }
    while (fx._sAcc[key] >= 1){
      fx._sAcc[key] -= 1;
      var a2 = Math.random() * 6.283, r2 = Math.random() * rad * 0.9;
      fxSpawn(fx.smoke, cx + Math.cos(a2) * r2, cy + 21 + Math.random() * 15, cz + Math.sin(a2) * r2,
        (Math.random() - 0.5) * 4.2 * SCW, (12.6 + Math.random() * 9.6) * SCW, (Math.random() - 0.5) * 4.2 * SCW,
        2.8 + Math.random() * 3.0, (10.8 + Math.random() * 13.2) * SCW, 2.2 * SCW, 1.25, 0.5, 0.48,
        0.15, 0.13, 0.12, 0.55, 0.55, 0.56);
    }
  };
  var handle = function(key){
    var p = v.cityPos && (v.cityPos[key] || v.cityPos['id_' + key]);
    if (!p) return;
    var st = v.citySites && v.citySites[key];
    emitAt(String(key), p.x, p.y, p.z, st ? st.R * 0.45 : 120);
  };
  var now = Date.now(), fk;
  for (fk in (v.cityFireUntil || {})) if (v.cityFireUntil[fk] > now) handle(fk);
  if (v._pts) v._pts.forEach(function(c){
    if (c.recentHitAt && now - c.recentHitAt < 60000) handle(c.me ? 'me' : c.id);
  });
}
function arcCurve(a, b, lift){
  var mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y += Math.max(105, a.distanceTo(b) * 0.20) * (lift || 1);
  return new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone());
}
function dashedLine(curve, color, opacity){
  var pts = curve.getPoints(48);
  var geo = new THREE.BufferGeometry().setFromPoints(pts);
  var line = new THREE.Line(geo, new THREE.LineDashedMaterial({
    color: color, transparent: true, opacity: opacity, dashSize: 76.5, gapSize: 45 })); /* dashes x15 */
  line.computeLineDistances();
  return line;
}
function groundPos(v, gx, gz, lift){
  var y = v.grid ? heightAt(v.grid, gx, gz) : 80;
  return new THREE.Vector3(gx, Math.max(y, 3) + (lift || 0), gz);
}
function posFromGame(v, pos, lift){
  if (!pos) return null;
  var w = WT.gameToWorld(pos.x, pos.y);
  return groundPos(v, w.x, w.z, lift);
}
function buildAttackLayer(v, pts){
  if (v.attackGroup){ v.scene.remove(v.attackGroup); disposeGroup(v.attackGroup); }
  var group = new THREE.Group();
  var tickers = [];
  var now = Date.now();
  var byId = {};
  pts.forEach(function(c){ byId[c.me ? 'me' : c.id] = c; });
  function cityGround(idKey){
    var p = v.cityPos && (v.cityPos[idKey] || v.cityPos['id_' + idKey]);
    return p ? p.clone() : null;
  }
  pts.forEach(function(c){
    var target = cityGround(c.me ? 'me' : c.id);
    if (!target) return;
    /* persistent particle fire/smoke for 60s after a penetrating hit:
       registered here, emitted by the loop (updateFx) */
    if (c.recentHitAt && now - c.recentHitAt < 60000){
      var fkey = c.me ? 'me' : c.id;
      var funtil = c.recentHitAt + 60000;
      if (!v.cityFireUntil[fkey] || v.cityFireUntil[fkey] < funtil) v.cityFireUntil[fkey] = funtil;
    }
    /* inbound attack marching on its real timeline */
    var inbound = c._liveInbound || c.inboundAttack;
    if (inbound && inbound.attackerPosition && inbound.arriveAt > now){
      var fromP = posFromGame(v, inbound.attackerPosition, 1.4);
      if (fromP){
        var mode = inbound.mode || 'combined';
        var curve = arcCurve(fromP.clone().add(new THREE.Vector3(0, siteTopOffset(v, inbound.attackerCityId, 6), 0)),
          target.clone().add(new THREE.Vector3(0, siteTopOffset(v, c.me ? 'me' : c.id), 0)), 1);
        var line = dashedLine(curve, mode === 'missile' ? 0xffd97a : 0x7dd3fc, 0.9);
        group.add(line);
        var jets = [makeJet(), makeJet()];
        jets.forEach(function(j){ group.add(j); });
        var missiles = [];
        if (mode === 'missile' || mode === 'combined'){
          for (var mi = 0; mi < 3; mi++){ var mm = makeMissile(); group.add(mm); missiles.push(mm); }
        }
        var tanks = [];
        if (mode === 'ground' || mode === 'combined'){
          for (var ti2 = 0; ti2 < 3; ti2++){ var tk = makeTank(); group.add(tk); tanks.push(tk); }
        }
        var dep = inbound.departAt || (inbound.arriveAt - 60000);
        var arr = inbound.arriveAt;
        tickers.push(function(dt, t){
          var prog = clamp01((Date.now() - dep) / Math.max(1000, arr - dep));
          jets.forEach(function(jj, ji){
            var u = clamp01(prog + (ji ? -0.015 : 0.015));
            var p = curve.getPoint(u);
            var ahead = curve.getPoint(Math.min(1, u + 0.03));
            jj.position.copy(p); jj.lookAt(ahead);
          });
          missiles.forEach(function(mo, mi2){
            var u2 = clamp01(prog - mi2 * 0.008);
            var p2 = curve.getPoint(u2);
            var a2 = curve.getPoint(Math.min(1, u2 + 0.03));
            mo.position.copy(p2); mo.lookAt(a2);
            if (u2 > 0.01 && u2 < 0.99 && Math.random() < 0.7) spawnTrailPuff(v, p2);
          });
          tanks.forEach(function(tk2, ti3){
            var u3 = clamp01(prog - ti3 * 0.02);
            var gp = fromP.clone().lerp(target, u3);
            var gy = v.grid ? heightAt(v.grid, gp.x, gp.z) : gp.y;
            tk2.position.set(gp.x, Math.max(gy, 0.25), gp.z);
            tk2.rotation.y = Math.atan2(target.x - gp.x, target.z - gp.z);
          });
        });
      }
    }
    /* returning jets on the same dashed line, timed to the real return */
    var ret = c._liveReturning || c.returningAttack;
    /* returningAttack is reported on the ATTACKER city entry; handled below via c.attackerPosition-less lookup */
    if (ret && ret.arriveAt > now && ret.attackerPosition){
      var homeP = posFromGame(v, ret.attackerPosition, 1.4);
      if (homeP){
        var rcurve = arcCurve(target.clone().add(new THREE.Vector3(0, siteTopOffset(v, c.me ? 'me' : c.id), 0)),
          homeP.clone().add(new THREE.Vector3(0, siteTopOffset(v, ret.attackerCityId, 6), 0)), 1);
        var rline = dashedLine(rcurve, 0x86efac, 0.85);
        group.add(rline);
        var rjets = [makeJet(), makeJet()];
        rjets.forEach(function(rj){ group.add(rj); });
        var rdep = ret.departAt || (ret.arriveAt - 60000), rarr = ret.arriveAt;
        tickers.push(function(){
          var rp = clamp01((Date.now() - rdep) / Math.max(1000, rarr - rdep));
          rjets.forEach(function(rj2, ri3){
            var u4 = ri3 === 0 ? clamp01(rp * 1.12) : rp;
            var p4 = rcurve.getPoint(u4);
            var a4 = rcurve.getPoint(Math.min(1, u4 + 0.03));
            rj2.visible = u4 < 1;
            rj2.position.copy(p4); rj2.lookAt(a4);
          });
        });
      }
    }
    /* base still en route to its spot */
    if (c.isBase && c.originPosition && c.arriveAt && now < c.arriveAt){
      var oP = posFromGame(v, c.originPosition, 1.2);
      if (oP){
        var bcurve = arcCurve(oP.clone().add(new THREE.Vector3(0, 3, 0)),
          target.clone().add(new THREE.Vector3(0, siteTopOffset(v, c.me ? 'me' : c.id) * 0.7, 0)), 0.8);
        group.add(dashedLine(bcurve, 0xffd97a, 0.8));
        var bjets = [makeJet(), makeJet()];
        var btanks = [makeTank(), makeTank()];
        bjets.concat(btanks).forEach(function(bm){ group.add(bm); });
        var bdep = c.departAt || (c.arriveAt - 60000), barr = c.arriveAt;
        tickers.push(function(){
          var bp = clamp01((Date.now() - bdep) / Math.max(1000, barr - bdep));
          bjets.forEach(function(bj, bi){
            var u5 = clamp01(bp + (bi ? -0.015 : 0.015));
            bj.position.copy(bcurve.getPoint(u5));
            bj.lookAt(bcurve.getPoint(Math.min(1, u5 + 0.03)));
          });
          btanks.forEach(function(bt, bti){
            var u6 = clamp01(bp - bti * 0.025);
            var gp2 = oP.clone().lerp(target, u6);
            var gy2 = v.grid ? heightAt(v.grid, gp2.x, gp2.z) : gp2.y;
            bt.position.set(gp2.x, Math.max(gy2, 0.25), gp2.z);
            bt.rotation.y = Math.atan2(target.x - gp2.x, target.z - gp2.z);
          });
        });
      }
    }
  });
  /* returning attacks are attached to the defender entry by the server
     (attackerPosition points home) — render them from the defender side too */
  pts.forEach(function(c){
    var ret2 = c.returningAttack;
    if (!ret2 || !ret2.attackerPosition || ret2.arriveAt <= now) return;
    /* only when the home city itself is not in pts (else handled above) */
    var homeInPts = pts.some(function(x){ return x.position && ret2.attackerPosition &&
      x.position.x === ret2.attackerPosition.x && x.position.y === ret2.attackerPosition.y; });
    if (homeInPts) return;
    var target2 = cityGround(c.me ? 'me' : c.id);
    var homeP2 = posFromGame(v, ret2.attackerPosition, 1.4);
    if (!target2 || !homeP2) return;
    var rc2 = arcCurve(target2.clone().add(new THREE.Vector3(0, siteTopOffset(v, c.me ? 'me' : c.id), 0)), homeP2.clone().add(new THREE.Vector3(0, siteTopOffset(v, ret2.attackerCityId, 6), 0)), 1);
    group.add(dashedLine(rc2, 0x86efac, 0.85));
    var rj3 = [makeJet(), makeJet()];
    rj3.forEach(function(x){ group.add(x); });
    var rd2 = ret2.departAt || (ret2.arriveAt - 60000), ra2 = ret2.arriveAt;
    tickers.push(function(){
      var rp2 = clamp01((Date.now() - rd2) / Math.max(1000, ra2 - rd2));
      rj3.forEach(function(rj4, ri4){
        var u7 = ri4 === 0 ? clamp01(rp2 * 1.12) : rp2;
        rj4.visible = u7 < 1;
        rj4.position.copy(rc2.getPoint(u7));
        rj4.lookAt(rc2.getPoint(Math.min(1, u7 + 0.03)));
      });
    });
  });
  v.scene.add(group);
  v.attackGroup = group;
  v._attackTickers = tickers;
}

/* ---------------- camera rig: strategy pan / zoom / fly ---------------- */
var SUN_DIR = new THREE.Vector3(180, 260, 120).normalize();
var SUN_DAY_DIR = SUN_DIR.clone();
var MOON_DIR = new THREE.Vector3(-0.38, 0.72, -0.42).normalize();
var DUSK_DIR = new THREE.Vector3(-0.85, 0.16, 0.25).normalize();
/* Day/night cycle (user, v3.6.99): day -> sunset -> LONG night -> sunrise
   -> day. Night is now as long as the day (he loves it), and the day itself
   is stretched far beyond the old short cycle. 720s total: day plateau
   ~300s, night plateau ~260s, with sunset/sunrise glows between. The bright
   moon keeps cities, mountains and walls clearly readable all night. */
var DN_CYCLE = 720;
function dayNightAt(tSec){
  var ph = ((tSec % DN_CYCLE) + DN_CYCLE) % DN_CYCLE;
  var night = smoothstep(340, 380, ph) * (1 - smoothstep(640, 680, ph));
  var dusk = Math.max(
    smoothstep(300, 340, ph) * (1 - smoothstep(340, 380, ph)),
    smoothstep(640, 680, ph) * (1 - smoothstep(680, 720, ph)));
  return { night: night, dusk: dusk, phase: ph };
}
var _dnCol = new THREE.Color(), _dnDir = new THREE.Vector3();
var DN_DAY = { sun: new THREE.Color(0xfff2d8), hemiSky: new THREE.Color(0xcfe4ff), hemiGnd: new THREE.Color(0x66754f),
  fog: new THREE.Color(0xc2d9ec), cTop: new THREE.Color(0x2f6cb4), cMid: new THREE.Color(0x7fb0de),
  cHor: new THREE.Color(0xc2d9ec), cSun: new THREE.Color(0xffdfae) };
var DN_NIGHT = { sun: new THREE.Color(0xa9c4ee), hemiSky: new THREE.Color(0x8298c8), hemiGnd: new THREE.Color(0x25352a),
  fog: new THREE.Color(0x1b2e4e), cTop: new THREE.Color(0x081830), cMid: new THREE.Color(0x16305c),
  cHor: new THREE.Color(0x1d3a66), cSun: new THREE.Color(0xdfe9ff) };
var DN_DUSK = new THREE.Color(0xff9a3d);
function applyDayNight(v, nowMs){
  var dn = dayNightAt(nowMs / 1000), night = dn.night, dusk = dn.dusk;
  if (v.sun){
    v.sun.intensity = lerp(2.1, 1.15, night) /* bright moon: cities and peaks stay readable (user) */ * (1 - dusk * 0.22);
    v.sun.color.copy(DN_DAY.sun).lerp(DN_NIGHT.sun, night).lerp(DN_DUSK, dusk * (1 - night) * 0.65);
  }
  if (v.hemi){
    v.hemi.intensity = lerp(0.8, 0.48, night);
    v.hemi.color.copy(DN_DAY.hemiSky).lerp(DN_NIGHT.hemiSky, night);
    v.hemi.groundColor.copy(DN_DAY.hemiGnd).lerp(DN_NIGHT.hemiGnd, night);
  }
  _dnDir.copy(SUN_DAY_DIR).lerp(DUSK_DIR, dusk).lerp(MOON_DIR, night).normalize();
  SUN_DIR.copy(_dnDir); /* the sky shader's sunDir uniform references SUN_DIR: glow follows into the moon */
  if (v.scene){
    _dnCol.copy(DN_DAY.fog).lerp(DN_DUSK, dusk * (1 - night) * 0.55).lerp(DN_NIGHT.fog, night);
    if (v.scene.fog) v.scene.fog.color.copy(_dnCol);
    if (v.scene.background && v.scene.background.copy) v.scene.background.copy(_dnCol);
  }
  if (v.sky && v.sky.material && v.sky.material.uniforms){
    var U = v.sky.material.uniforms;
    U.cTop.value.copy(DN_DAY.cTop).lerp(DN_NIGHT.cTop, night);
    U.cMid.value.copy(DN_DAY.cMid).lerp(DN_NIGHT.cMid, night);
    U.cHor.value.copy(DN_DAY.cHor).lerp(DN_DUSK, dusk * (1 - night) * 0.6).lerp(DN_NIGHT.cHor, night);
    U.cSun.value.copy(DN_DAY.cSun).lerp(DN_DUSK, dusk * (1 - night) * 0.8).lerp(DN_NIGHT.cSun, night);
  }
  if (v.cloudMats) v.cloudMats.forEach(function(m){ m.opacity = lerp(0.72, 0.30, night); });
  if (MAT.cityLights) MAT.cityLights.opacity = lerp(0.16, 0.95, night); /* every city's lights wake up after dark */
  v._nightFrac = night; /* drives the real ground-glow point lights below */
  return dn;
}
/* CAMERA RESTORED (user, v3.6.100) to exactly the pre-3.6.97 model (v3.6.96):
   velocity-tracked drag with a speed-capped decaying glide on release,
   goal-chasing settle easing, wheel/pinch re-grounding datum. The user will
   refine it himself. ONLY world-distance literals carry this release's x15
   continent scale (90->1350, 13800->207000, home 2400->36000, glide floor
   720->10800, margins x15) so the old rig still fits the 432000 world. */
var CAM_MIN = 1350, CAM_MAX = 207000; /* strategy zoom range on the 432000-wide continent */
function newRig(v){
  return {
    tx: 0, tz: 0, gx: 0, gz: 0, dist: 36000, gd: 36000, dy: 30,
    vx: 0, vz: 0, fly: null, dragging: false,
    homeDist: 36000, touched: false,
  };
}
function rigClamp(v){
  var r = v.rig;
  r.gx = clamp(r.gx, -HALF + 750, HALF - 750);
  r.gz = clamp(r.gz, -HALF + 750, HALF - 750);
  r.gd = clamp(r.gd, CAM_MIN, CAM_MAX);
}
function flyTo(v, gx, gz, dist, ms){
  var r = v.rig;
  gx = clamp(gx, -HALF + 750, HALF - 750); gz = clamp(gz, -HALF + 750, HALF - 750);
  dist = clamp(dist || r.gd, CAM_MIN, CAM_MAX);
  r.touched = true;
  if (reduced || !ms || ms <= 0){
    r.gx = r.tx = gx; r.gz = r.tz = gz; r.gd = r.dist = dist; r.fly = null;
    r._dySnap = true; r._dyTarget = null; /* a flight re-grounds the datum at its destination */
    return;
  }
  r.fly = { x0: r.tx, z0: r.tz, d0: r.dist, x: gx, z: gz, d: dist, t0: performance.now(), dur: ms };
}
function rigApply(v, dt){
  if (v._phase === 'globe'){ globeApply(v, dt); return; } /* Earth mode: outer zoom lives on the globe */
  var r = v.rig, cam = v.camera;
  if (r.fly){
    var k = clamp01((performance.now() - r.fly.t0) / r.fly.dur);
    var e = k * k * k * (k * (k * 6 - 15) + 10);
    r.tx = lerp(r.fly.x0, r.fly.x, e);
    r.tz = lerp(r.fly.z0, r.fly.z, e);
    r.dist = lerp(r.fly.d0, r.fly.d, e) * (1 + Math.sin(Math.PI * e) * 0.18);
    r.gx = r.tx; r.gz = r.tz; r.gd = r.dist;
    if (k >= 1){ r.dist = r.fly.d; r.fly = null; r._dySnap = true; r._dyTarget = null; }
  } else if (dt > 0){
    /* Pan polish (the old rig snapped back): dragging already moves goal and
       camera together 1:1. On release a gentle, speed-capped glide decays
       over ~2.5s while moving BOTH goal and camera, so the view simply
       settles where the user left it. The slow settle below only eases the
       camera toward the goal after programmatic moves (wheel/pinch/fly). */
    if (!r.dragging){
      var spd = Math.hypot(r.vx, r.vz);
      var maxSpd = Math.max(10800, r.dist * 1.7);
      if (spd > maxSpd){ r.vx *= maxSpd / spd; r.vz *= maxSpd / spd; spd = maxSpd; }
      if (spd > 7.5){
        r.gx += r.vx * dt; r.gz += r.vz * dt;
        var decay = Math.exp(-dt * 1.7); r.vx *= decay; r.vz *= decay;
        rigClamp(v);
        r.tx = r.gx; r.tz = r.gz;
      }
    }
    var sp2 = 1 - Math.exp(-dt * 6.0);
    var sz2 = 1 - Math.exp(-dt * 8.0);
    r.tx += (r.gx - r.tx) * sp2; r.tz += (r.gz - r.tz) * sp2; r.dist += (r.gd - r.dist) * sz2;
    if (Math.abs(r.gx - r.tx) < 0.3) r.tx = r.gx;
    if (Math.abs(r.gz - r.tz) < 0.3) r.tz = r.gz;
    if (Math.abs(r.gd - r.dist) < 0.3) r.dist = r.gd;
  }
  var gy = v.grid ? heightAt(v.grid, r.tx, r.tz) : 4;
  /* Camera datum (user-confirmed + anti-tremble): pure panning NEVER moves
     the aim height. It re-grounds only on discrete zoom/fly/pinch-end events
     (_dySnap), and then smoothly — the raw slope sample is low-passed first
     so steep x4 faces cannot make the camera tremble cell-to-cell, and the
     continuous follow-while-zoom-settles drift is gone entirely. */
  var dts = Math.max(dt || 0, 0.001);
  if (r._gyS == null) r._gyS = gy;
  r._gyS += (gy - r._gyS) * (1 - Math.exp(-dts * 2.5));
  if (r.dy == null) r.dy = r._gyS;
  if (r._pgd == null) r._pgd = r.gd;
  if (Math.abs(r.gd - r._pgd) > 0.01){ r._dySnap = true; r._dyTarget = null; r._dyTarget = null; } /* any zoom-goal change re-grounds */
  r._pgd = r.gd;
  if (r._dySnap){
    if (r._dyTarget == null) r._dyTarget = r._gyS; /* frozen at the event: later panning can never drag the aim height */
    r.dy += (r._dyTarget - r.dy) * (1 - Math.exp(-dts * 9));
    if (Math.abs(r._dyTarget - r.dy) < 0.5){ r.dy = r._dyTarget; r._dySnap = false; r._dyTarget = null; }
  } else if (r.fly && dt > 0){
    r.dy += (r._gyS - r.dy) * (1 - Math.exp(-dts * 3.5)); /* ease along the flight path, smoothed */
  }
  var f = smoothstep(1800, CAM_MAX, r.dist);
  var el = lerp(0.97, 0.60, f); /* steep near, shallower overview */
  var ty = Math.max(r.dy, 0) + 22.5;
  cam.position.set(r.tx, ty + r.dist * Math.sin(el), r.tz + r.dist * Math.cos(el));
  cam.lookAt(r.tx, ty, r.tz);
  /* No terrain legroom anywhere (user-confirmed): the terrain must never
     raise the camera on its own. If a slope fills the view while zoomed
     flat against a peak, the player zooms out or flies — their action. */
  /* Camera shake removed for good (user-confirmed): explosions are light
     and particles only — the view itself must never tremble. */
  cam.near = Math.max(0.5, r.dist * 0.035);
  cam.far = Math.max(540000, r.dist * 7);
  cam.updateProjectionMatrix();
  v._camEl = el;
}
function groundRay(v, clientX, clientY, out, planeY){
  var rect = v.renderer.domElement.getBoundingClientRect();
  v._ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  v._ray.setFromCamera(v._ndc, v.camera);
  var plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(planeY == null ? 4 : planeY));
  return v._ray.ray.intersectPlane(plane, out);
}
function bindCamera(v){
  var el = v.renderer.domElement;
  var pointers = new Map();
  var downAt = 0, downPos = null, moved = 0, lastGround = null, pinchD = 0, lastT = 0;
  var dragPlaneY = 60, pressTimer = 0, pressFired = false; /* plane locked per drag: no pan jitter feedback */
  function groundOf(e, py){
    var r = v.rig;
    var gy = py != null ? py : (v.grid ? heightAt(v.grid, r.gx, r.gz) : 60);
    var out = new THREE.Vector3();
    return groundRay(v, e.clientX, e.clientY, out, Math.max(gy, 0.5)) ? out : null;
  }
  /* long-press feedback ring on the ground (animated in the main loop) */
  function startPressRing(){
    cancelPressRing();
    if (!lastGround) return;
    var gy2 = v.grid ? heightAt(v.grid, lastGround.x, lastGround.z) : 4;
    var mesh = new THREE.Mesh(GEO.ringFlat, new THREE.MeshBasicMaterial({
      color: 0xffd34d, transparent: true, opacity: 0.95, depthWrite: false }));
    mesh.position.set(lastGround.x, gy2 + 12, lastGround.z);
    mesh.scale.set(135, 1, 135);
    mesh.renderOrder = 9;
    v.scene.add(mesh);
    v._pressRing = { mesh: mesh, born: performance.now() };
  }
  function cancelPressRing(){
    if (!v._pressRing) return;
    v.scene.remove(v._pressRing.mesh);
    v._pressRing.mesh.material.dispose();
    v._pressRing = null;
  }
  function cancelPress(){
    clearTimeout(pressTimer);
    cancelPressRing();
  }
  el.addEventListener('pointerdown', function(e){
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    v.rig.touched = true; v.rig.dragging = true; v.rig.fly = null;
    v.rig.vx = 0; v.rig.vz = 0;
    if (pointers.size === 1){
      downAt = performance.now(); downPos = [e.clientX, e.clientY]; moved = 0;
      dragPlaneY = Math.max(v.grid ? heightAt(v.grid, v.rig.gx, v.rig.gz) : 60, 7.5); /* locked for the whole drag */
      lastGround = groundOf(e, dragPlaneY); lastT = e.timeStamp;
      /* hold still 600ms -> ground action (relocate/base menu, pick point).
         A quick tap only ever selects cities. */
      pressFired = false;
      clearTimeout(pressTimer);
      startPressRing();
      pressTimer = setTimeout(function(){
        if (pointers.size !== 1 || moved >= 9 || !downPos) return;
        pressFired = true;
        cancelPressRing();
        if (v._phase !== 'globe') handleTap(v, downPos[0], downPos[1], true);
      }, 600);
    } else { moved = 99; cancelPress(); }
    try { el.setPointerCapture(e.pointerId); } catch (err){}
  });
  el.addEventListener('pointermove', function(e){
    if (!pointers.has(e.pointerId)) return;
    var prevP = pointers.get(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (downPos) moved = Math.max(moved, Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]));
    if (moved >= 10) cancelPress(); /* sliding turns the hold into a pan */
    var r = v.rig;
    if (pointers.size === 2){
      var ps = Array.from(pointers.values());
      var d = Math.hypot(ps[0][0] - ps[1][0], ps[0][1] - ps[1][1]);
      var mid = { clientX: (ps[0][0] + ps[1][0]) / 2, clientY: (ps[0][1] + ps[1][1]) / 2 };
      if (v._phase === 'globe'){ /* pinch on the globe: zoom the planet, dive in at the floor */
        if (pinchD > 0 && v.grig){
          v.grig.gd = clamp(v.grig.gd * pinchD / Math.max(12, d), GLOBE_R * 0.6, GLOBE_R * 4.2);
          if (v.grig.gd <= GLOBE_R * 0.62 && d < pinchD) exitGlobeTo(v, v.grig.lon, v.grig.lat);
        }
        pinchD = d;
        return;
      }
      if (pinchD > 0){
        var before = groundOf(mid, dragPlaneY);
        r.gd = clamp(r.gd * pinchD / Math.max(12, d), CAM_MIN, CAM_MAX);
        r.dist = r.gd;
        if (before){
          var after = groundOf(mid, dragPlaneY);
          if (after){ r.gx += before.x - after.x; r.gz += before.z - after.z; r.tx = r.gx; r.tz = r.gz; }
        }
        rigClamp(v);
        if (r.gd >= CAM_MAX - 1 && d < pinchD){ /* pinching out past the flat limit -> Earth globe */
          v._zoomOutAcc = (v._zoomOutAcc || 0) + (pinchD - d);
          if (v._zoomOutAcc > 70){ v._zoomOutAcc = 0; enterGlobe(v); }
        } else if (d > pinchD) v._zoomOutAcc = 0;
      }
      pinchD = d;
      return;
    }
    if (moved < 5) return;
    if (v._phase === 'globe'){ /* drag spins the planet under the finger */
      if (prevP && v.grig){
        var gk = (v.grig.dist / GLOBE_R) * 0.085;
        v.grig.lon -= (e.clientX - prevP[0]) * gk;
        v.grig.lat = clamp(v.grig.lat + (e.clientY - prevP[1]) * gk, -82, 82);
        if (v.grig.lon > 180) v.grig.lon -= 360;
        if (v.grig.lon < -180) v.grig.lon += 360;
      }
      return;
    }
    var cur = groundOf(e, dragPlaneY);
    if (cur && lastGround){
      var now = e.timeStamp;
      var dtm = Math.max(8, now - lastT); lastT = now;
      var dxm = clamp(lastGround.x - cur.x, -r.dist, r.dist);
      var dzm = clamp(lastGround.z - cur.z, -r.dist, r.dist);
      r.gx += dxm; r.gz += dzm;
      r.vx = lerp(r.vx, dxm / dtm * 1000, 0.4);
      r.vz = lerp(r.vz, dzm / dtm * 1000, 0.4);
      rigClamp(v);
      r.tx = r.gx; r.tz = r.gz;
    }
    lastGround = cur;
  });
  function upHandler(e){
    var wasTap = pointers.size === 1 && moved < 9 && !pressFired && performance.now() - downAt < 600;
    clearTimeout(pressTimer); cancelPressRing();
    pointers.delete(e.pointerId);
    if (pinchD > 0 && pointers.size < 2) v.rig._dySnap = true; /* pinch end re-grounds like a zoom */
    if (pointers.size < 2) pinchD = 0;
    if (!pointers.size){
      v.rig.dragging = false;
      if (e.timeStamp - lastT > 90){ v.rig.vx = 0; v.rig.vz = 0; }
      lastGround = null;
    }
    if (wasTap){ if (v._phase === 'globe') globeTap(v, e.clientX, e.clientY); else handleTap(v, e.clientX, e.clientY, false); }
  }
  el.addEventListener('pointerup', upHandler);
  el.addEventListener('pointercancel', upHandler);
  el.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  el.addEventListener('wheel', function(e){
    e.preventDefault();
    if (v._phase === 'globe'){ /* wheel on the globe: zoom the planet, dive in at the floor */
      if (v.grig){
        if (e.deltaY < 0 && v.grig.gd <= GLOBE_R * 0.62){ exitGlobeTo(v, v.grig.lon, v.grig.lat); return; }
        v.grig.gd = clamp(v.grig.gd * Math.exp(clamp(e.deltaY, -240, 240) * 0.0011), GLOBE_R * 0.6, GLOBE_R * 4.2);
      }
      return;
    }
    var r = v.rig;
    r.touched = true; r.fly = null;
    r._dySnap = true; r._dyTarget = null; /* wheel zoom re-grounds (smoothed in rigApply) */
    var before = groundOf(e);
    var old = r.gd;
    r.gd = clamp(old * Math.exp(clamp(e.deltaY, -240, 240) * 0.0013), CAM_MIN, CAM_MAX);
    if (before){
      var k = r.gd / old;
      r.gx = before.x + (r.gx - before.x) * k;
      r.gz = before.z + (r.gz - before.z) * k;
      rigClamp(v);
    }
    if (e.deltaY > 0 && r.gd >= CAM_MAX - 1){ /* wheeling out past the flat limit -> Earth globe */
      v._zoomOutAcc = (v._zoomOutAcc || 0) + e.deltaY;
      if (v._zoomOutAcc > 280){ v._zoomOutAcc = 0; enterGlobe(v); }
    } else if (e.deltaY < 0) v._zoomOutAcc = 0;
  }, { passive: false });
  v._bindCamCleanup = function(){};
}
function handleTap(v, clientX, clientY, isLong){
  var rect = v.renderer.domElement.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  v._ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  v._ray.setFromCamera(v._ndc, v.camera);
  /* Pick mode (relocate) wins over city proxies, exactly as on the old
     globe: tapping anywhere chooses that terrain point. */
  if (v.pickMode){
    if (!isLong) return; /* pick points also need the long press */
    var ptargets = [];
    if (v.terrainMeshes) ptargets = ptargets.concat(v.terrainMeshes);
    if (v.waterMesh) ptargets.push(v.waterMesh);
    var ph = ptargets.length ? v._ray.intersectObjects(ptargets, false) : [];
    if (ph.length){
      var pg = WT.worldToGame(ph[0].point.x, ph[0].point.z);
      v.pickMode = false;
      if (v.onPickPoint){
        var pll = WT.gameToLatLon(pg.x, pg.y);
        v.onPickPoint(pg.x, pg.y, pll.lat, pll.lon);
      }
      return;
    }
  }
  var hits = v.cityProxies && v.cityProxies.length ? v._ray.intersectObjects(v.cityProxies, false) : [];
  if (hits.length){
    var id = hits[0].object.userData.cityId;
    if (id === 'me'){
      if (v.onOwn) v.onOwn();
      else {
        var sp = v.cityPos && v.cityPos.me;
        if (sp) flyTo(v, sp.x, sp.z, Math.max(9000, Math.min(v.rig.dist, 23400)), 650);
      }
      return;
    }
    if (v.onSelect) v.onSelect(id, clientX, clientY);
    return;
  }
  var targets = [];
  if (v.terrainMeshes) targets = targets.concat(v.terrainMeshes);
  if (v.waterMesh) targets.push(v.waterMesh);
  var th = targets.length ? v._ray.intersectObjects(targets, false) : [];
  if (!th.length) return;
  var pt = th[0].point;
  var g = WT.worldToGame(pt.x, pt.z);
  if (v.pickMode && isLong){
    v.pickMode = false;
    if (v.onPickPoint){
      var ll = WT.gameToLatLon(g.x, g.y);
      v.onPickPoint(g.x, g.y, ll.lat, ll.lon);
    }
    return;
  }
  if (isLong && v.onEmptyPoint) v.onEmptyPoint(g.x, g.y, clientX, clientY); /* relocate/base menu: long press only */
}

/* ---------------- tap highlight (migrated from the globe) ---------------- */
function showHighlight(v, x, y){
  var w = WT.gameToWorld(clamp(x, 0, 10000), clamp(y, 0, 10000));
  var gy = v.grid ? heightAt(v.grid, w.x, w.z) : 4;
  if (v.highlightGroup){ v.scene.remove(v.highlightGroup); disposeGroup(v.highlightGroup); }
  var group = new THREE.Group();
  var glow = new THREE.Mesh(new THREE.CircleGeometry(720, 36),
    new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.rotation.x = -Math.PI / 2;
  glow.position.set(w.x, gy + 27, w.z);
  glow.renderOrder = 7;
  group.add(glow);
  var ring = new THREE.Mesh(new THREE.TorusGeometry(540, 27, 8, 48),
    new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.95 }));
  ring.rotation.x = Math.PI / 2;
  ring.position.set(w.x, gy + 33, w.z);
  ring.renderOrder = 8;
  group.add(ring);
  var beam = new THREE.Mesh(new THREE.CylinderGeometry(22.5, 54, 1170, 10),
    new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  beam.position.set(w.x, gy + 840, w.z);
  beam.renderOrder = 8;
  group.add(beam);
  v.scene.add(group);
  v.highlightGroup = group;
  v.tapHighlight = { x: x, y: y };
  v._highlightBorn = performance.now();
  v._highlightParts = [ring, glow, beam];
}

/* ---------------- mapEffect (migrated attack scene, flat world) ---------------- */
function doMapEffect(kind, targetId, missileType, opts){
  if (!view || !view.cityPos) return false;
  var to = view.cityPos[targetId] || view.cityPos['id_' + targetId];
  var from = (opts && opts.attackerPosition && posFromGame(view, opts.attackerPosition, 1.5)) ||
    view.cityPos.me;
  if (!to || !from) return false;
  kind = kind || 'combined';
  opts = opts || {};
  var scene = view.scene;
  var group = new THREE.Group();
  scene.add(group);
  var tSite = siteByKey(view, targetId);
  var targetR = tSite ? tSite.R : 40;
  var tOff = siteTopOffset(view, targetId);
  var toTop = to.clone().add(new THREE.Vector3(0, tOff, 0));
  var fromTop = from.clone().add(new THREE.Vector3(0, siteTopOffset(view, opts.attackerCityId, 6), 0));
  var hitSpread = Math.max(6.8, targetR * 0.16);
  /* camera frames attacker + target */
  var mid = from.clone().add(to).multiplyScalar(0.5);
  var distBetween = from.distanceTo(to);
  flyTo(view, mid.x, mid.z, clamp(distBetween * 0.62, 1260, 6000), 850);
  view._attackUntil = Date.now() + 14000;
  var strongDefense = (opts.defensePct || 0) > 0.35;
  var noFire = opts.fire === false;
  var curve = arcCurve(fromTop, toTop, 1.15);
  var trail = dashedLine(curve, opts.incoming ? 0xff2222 : 0xffd97a, 0.95);
  group.add(trail);
  var missiles = [], jets = [], tanks = [], interceptors = [];
  var i;
  if (kind === 'missile' || kind === 'combined'){
    for (i = 0; i < 4; i++){ var ms = makeMissile(); ms.visible = false; group.add(ms); missiles.push(ms); }
  }
  if (kind === 'air' || kind === 'combined'){
    for (i = 0; i < 3; i++){ var jt = makeJet(); jt.visible = false; group.add(jt); jets.push(jt); }
  }
  if (kind === 'ground' || kind === 'combined'){
    for (i = 0; i < 3; i++){ var tk = makeTank(); tk.visible = false; group.add(tk); tanks.push(tk); }
  }
  if (strongDefense){
    for (i = 0; i < 2; i++){ var im = makeMissile(); im.visible = false; group.add(im); interceptors.push(im); }
  }
  /* the burning cityscape is the loop's persistent particle fire (cityFireUntil) */
  var dirTo = to.clone().sub(from).setY(0).normalize();
  if (dirTo.lengthSq() < 0.01) dirTo.set(1, 0, 0);
  var flankPos = to.clone().add(dirTo.clone().multiplyScalar(-(targetR * 1.5 + 12)));
  flankPos.y = view.grid ? Math.max(heightAt(view.grid, flankPos.x, flankPos.z), 0.3) : to.y;
  var born = performance.now();
  var launchSnd = false, hitSnd = false, cityBoomDone = false;
  var entry = { group: group, update: function(dt, t){
    var el = (performance.now() - born) / 1000;
    if (!launchSnd && el > 0.15){
      launchSnd = true;
      try { window.dispatchEvent(new CustomEvent('attack-launch-sound')); } catch (e){}
    }
    /* missiles along the high arc */
    missiles.forEach(function(mo, mi){
      var lt = el - 0.2 - mi * 0.35;
      var dur = 0.95;
      var u = clamp01(lt / dur);
      mo.visible = lt >= 0 && u < 1;
      if (mo.visible){
        mo.position.copy(curve.getPoint(u));
        mo.lookAt(curve.getPoint(Math.min(1, u + 0.04)));
        if (Math.random() < 0.85) spawnTrailPuff(view, mo.position);
      }
      if (lt >= dur && lt < dur + 0.5){
        if (!mo.userData.boomed){
          mo.userData.boomed = true;
          spawnExplosion(view, toTop, strongDefense ? 2.0 : 3.2);
          if (mi === 0 && !hitSnd){ hitSnd = true; try { window.dispatchEvent(new CustomEvent('attack-hit-sound')); } catch (e2){} }
        }
      }
    });
    /* interceptors rise to meet the salvo */
    interceptors.forEach(function(im2, ii){
      var lt2 = el - 0.7 - ii * 0.3;
      var u2 = clamp01(lt2 / 0.8);
      im2.visible = lt2 >= 0 && u2 < 1;
      if (im2.visible){
        var start = toTop.clone().add(new THREE.Vector3(0, 1.5, 0));
        var meet = curve.getPoint(0.62 - ii * 0.14);
        var p = start.clone().lerp(meet, u2 * u2);
        im2.position.copy(p);
        var ahead2 = start.clone().lerp(meet, Math.min(1, u2 + 0.05));
        im2.lookAt(ahead2);
        if (u2 >= 0.99 && !im2.userData.boomed){ im2.userData.boomed = true; spawnExplosion(view, meet, 1.35); }
      }
    });
    /* jets sweep in, orbit the target bombing, then head home */
    jets.forEach(function(jj, ji){
      var lt3 = el - 0.5 - ji * 0.4;
      var orbitR = Math.max(30, targetR * (1.3 + ji * 0.18)); /* outside the city square */
      var orbitC = to.clone().add(new THREE.Vector3(0, tOff * 1.6 + 12 + ji * 6, 0)); /* above the minarets */
      var pos = null;
      if (lt3 >= 0 && lt3 < 1.8){
        var u3 = lt3 / 1.8;
        pos = fromTop.clone().lerp(orbitC.clone().add(new THREE.Vector3(orbitR, 0, 0)), u3 * u3);
      } else if (lt3 >= 1.8 && lt3 < 5.4){
        var oa = (lt3 - 1.8) * (0.75 + ji * 0.08) + ji * 2.1;
        pos = orbitC.clone().add(new THREE.Vector3(Math.cos(oa) * orbitR, Math.sin(oa * 2.1) * 0.7, Math.sin(oa) * orbitR));
        if ((lt3 % 0.9) < 0.06 && !jj.userData['bomb' + Math.floor(lt3)]){
          jj.userData['bomb' + Math.floor(lt3)] = true;
          spawnExplosion(view, toTop.clone().add(new THREE.Vector3((ji - 1) * hitSpread, -2, (ji % 2) * hitSpread * 0.9 - hitSpread * 0.45)), 1.7);
          if (!hitSnd){ hitSnd = true; try { window.dispatchEvent(new CustomEvent('attack-hit-sound')); } catch (e3){} }
        }
      } else if (lt3 >= 5.4 && lt3 < 8.2){
        var u4 = (lt3 - 5.4) / 2.8;
        var orbitEnd = orbitC.clone().add(new THREE.Vector3(orbitR, 0, 0));
        pos = orbitEnd.lerp(fromTop, u4 * u4);
      }
      jj.visible = !!pos;
      if (pos){
        jj.position.copy(pos);
        var nextPos = pos.clone();
        if (lt3 < 1.8) nextPos = fromTop.clone().lerp(orbitC.clone().add(new THREE.Vector3(orbitR, 0, 0)), Math.min(1, (lt3 + 0.08) / 1.8));
        else if (lt3 < 5.4){ var oa2 = (lt3 + 0.08 - 1.8) * (0.75 + ji * 0.08) + ji * 2.1; nextPos = orbitC.clone().add(new THREE.Vector3(Math.cos(oa2) * orbitR, 0, Math.sin(oa2) * orbitR)); }
        else nextPos = orbitC.clone().add(new THREE.Vector3(orbitR, 0, 0)).lerp(fromTop, Math.min(1, (lt3 - 5.4 + 0.08) / 2.8));
        jj.lookAt(nextPos);
      }
    });
    /* tanks roll to the flank, fire salvos, then withdraw */
    tanks.forEach(function(tk2, ti){
      var lt4 = el - 0.8 - ti * 0.35;
      tk2.visible = lt4 >= 0 && lt4 < 10.2;
      if (!tk2.visible) return;
      var adv;
      if (lt4 < 3.6) adv = (lt4 / 3.6) * 0.92;
      else if (lt4 < 7.4) adv = 0.92;
      else adv = 0.92 * (1 - (lt4 - 7.4) / 2.8);
      var gp = flankPos.clone().lerp(to, adv);
      gp.y = view.grid ? Math.max(heightAt(view.grid, gp.x, gp.z), 0.3) : to.y;
      gp.x += (ti - 1) * 4.8 * Math.sin(adv * Math.PI);
      gp.z += (ti - 1) * 3.4;
      tk2.position.copy(gp);
      var targetDir = lt4 < 7.4 ? to : flankPos;
      tk2.rotation.y = Math.atan2(targetDir.x - gp.x, targetDir.z - gp.z);
      if (lt4 > 3.6 && lt4 < 7.4 && (lt4 % 0.55) < 0.07){
        if (!tk2.userData['shot' + Math.floor(lt4 * 2)]){
          tk2.userData['shot' + Math.floor(lt4 * 2)] = true;
          spawnExplosion(view, toTop.clone().add(new THREE.Vector3((ti - 1) * hitSpread * 1.05, -1.2, ti * hitSpread * 0.62 - hitSpread * 0.62)), 1.3);
        }
      }
    });
    /* the first penetrating hit detonates the big city explosion; the loop
       then keeps it burning and smoking for the full fire window */
    if (!noFire && !cityBoomDone && el > 1.4){
      cityBoomDone = true;
      spawnExplosion(view, toTop, strongDefense ? 1.3 : 2.0);
    }
    trail.visible = el < 8.6;
    return el < 11.2;
  } };
  view.effects.push(entry);
  if (!noFire) view.cityFireUntil[targetId] = Date.now() + 60000;
  return true;
}

/* ---------------- mounting / loop ---------------- */
function createRenderer(holder){
  var r = new THREE.WebGLRenderer({ antialias: !lowEnd, alpha: false, powerPreference: 'high-performance' });
  var q = QUALITY[qualityLevel()];
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pr));
  r.setClearColor(0x0a2242, 1);
  if (THREE.ACESFilmicToneMapping) r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.12;
  if (THREE.SRGBColorSpace) r.outputColorSpace = THREE.SRGBColorSpace;
  if (r.shadowMap){ r.shadowMap.enabled = qualityLevel() !== 'low'; r.shadowMap.type = THREE.PCFSoftShadowMap; }
  r.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;cursor:grab;background:#0a2242';
  holder.appendChild(r.domElement);
  return r;
}
function stopView(v){
  if (!v) return;
  if (v._raf) cancelAnimationFrame(v._raf);
  try { v.renderer.dispose(); } catch (e){}
  if (v.holder && v.holder.parentNode) v.holder.parentNode.removeChild(v.holder);
}
/* ==== EXPERIMENTAL GLOBE MODE (v3.6.103, user-requested trial) ====
   Zooming out past the flat world's limit dives smoothly OUT to a real
   Earth globe (same baked coastline data, textured sphere + city dots);
   zooming back in dives onto the region you were looking at. Both views
   are built ONCE at mount and simply toggled — zooming never loads. */
var GLOBE_R = 300000;
function sphereDir(lon, lat){ /* unit direction of the sphere point showing (lon,lat) — matches THREE.SphereGeometry knots */
  var phi = (lon + 180) / 360 * Math.PI * 2, th = (90 - lat) / 180 * Math.PI;
  return { x: -Math.cos(phi) * Math.sin(th), y: Math.cos(th), z: Math.sin(phi) * Math.sin(th) };
}
function lonLatOfDir(d){
  var lat = 90 - Math.acos(clamp(d.y, -1, 1)) * 180 / Math.PI;
  var lon = Math.atan2(d.z, -d.x) * 180 / Math.PI - 180;
  while (lon < -180) lon += 360; while (lon > 180) lon -= 360;
  return { lon: lon, lat: lat };
}
function lonLatOfWorld(x, z){ return { lon: x / HALF * 180, lat: -z / HALF * 90 }; }
function worldOfLonLat(lon, lat){ return { x: lon / 180 * HALF, z: -lat / 90 * HALF }; }
function buildGlobeTexture(){
  try { return buildGlobeTextureReal(); } catch (e) { return null; } /* stub canvases in tests: plain sphere still works */
}
function buildGlobeTextureReal(){
  var W2 = 640, H2 = 320;
  var cv = document.createElement('canvas'); cv.width = W2; cv.height = H2;
  var g = cv.getContext('2d');
  var img = g.createImageData(W2, H2);
  var codes = WT.earthCodes();
  for (var row = 0; row < H2; row++){
    var lat = 90 - (row + 0.5) * 180 / H2, la = Math.abs(lat);
    for (var col = 0; col < W2; col++){
      var lon = -180 + (col + 0.5) * 360 / W2;
      var c = codes[row * W2 + col];
      var e = c === 0 ? -350 : (c - 1) / 254 * 7500;
      var r, gg, b;
      if (c === 0){
        var t = clamp01((-e) / 900);
        r = 96 - t * 62; gg = 168 - t * 82; b = 214 - t * 86;
      } else if (lat < -63 || (lon > -58 && lon < -12 && lat > 59) || la > 72) { r = 238; gg = 246; b = 250; }
      else if (e > 4300 || (e > 3400 && la > 45)) { r = 232; gg = 238; b = 244; }
      else if (e > 2600) { r = 138; gg = 124; b = 110; }
      else if (la > 16 && la < 34 && e < 1700 && !(lon > 55 && lon < 145 && lat > 4 && lat < 32)) { r = 220; gg = 189; b = 130; }
      else if (la < 20) { r = 62; gg = 138; b = 76; }
      else if (e < 900) { r = 116; gg = 169; b = 96; }
      else { r = 139; gg = 154; b = 99; }
      var o = (row * W2 + col) * 4;
      img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  var big = document.createElement('canvas'); big.width = 1024; big.height = 512;
  var bg = big.getContext('2d'); bg.imageSmoothingEnabled = true;
  bg.drawImage(cv, 0, 0, 1024, 512);
  var tex = new THREE.CanvasTexture(big);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function buildGlobe(v, sites){
  if (!v.globeGroup){
    v.globeGroup = new THREE.Group();
    var gtex = buildGlobeTexture();
    var sphere = new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R, 72, 48), gtex ? new THREE.MeshLambertMaterial({ map: gtex }) : new THREE.MeshLambertMaterial({ color: 0x3d7ac2 }));
    sphere.name = 'earthGlobe';
    v.globeGroup.add(sphere);
    v.globeGroup.visible = false;
    v.scene.add(v.globeGroup);
    v._savedFog = v.scene.fog;
  }
  if (v._globeDots){ v.globeGroup.remove(v._globeDots); v._globeDots.geometry.dispose(); }
  var pos = [], cols = [];
  (sites || []).forEach(function(st){
    var ll = lonLatOfWorld(st.gx, st.gz), d = sphereDir(ll.lon, ll.lat);
    var cc = new THREE.Color((st.c && st.c.me) ? '#ffd34d' : (st.c && st.c.color) || '#ffffff');
    pos.push(d.x * GLOBE_R * 1.004, d.y * GLOBE_R * 1.004, d.z * GLOBE_R * 1.004);
    cols.push(cc.r, cc.g, cc.b);
  });
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  v._globeDots = new THREE.Points(geo, new THREE.PointsMaterial({ size: 13000, vertexColors: true, sizeAttenuation: true, transparent: true, opacity: 0.95 }));
  v.globeGroup.add(v._globeDots);
}
function setPhase(v, phase){
  v._phase = phase;
  var flat = phase !== 'globe';
  [v.terrainGroup, v.capitalGroup, v.clouds].forEach(function(o){ if (o) o.visible = flat; });
  if (v.globeGroup) v.globeGroup.visible = !flat;
  if (v.scene){
    if (!flat) v.scene.fog = null;
    else if (v._savedFog) v.scene.fog = v._savedFog;
  }
}
function swapWithFade(v, phase){
  if (!v._diveFade){ setPhase(v, phase); return; }
  var f = v._diveFade;
  f.style.opacity = '0.5';
  setTimeout(function(){ setPhase(v, phase); f.style.opacity = '0'; }, 170);
}
function enterGlobe(v){
  if (!v || v._phase === 'globe' || !v.globeGroup) return;
  var ll = lonLatOfWorld(v.rig.tx, v.rig.tz);
  v.grig = { lon: ll.lon, lat: clamp(ll.lat, -80, 80), dist: GLOBE_R * 1.07, gd: GLOBE_R * 1.85 };
  v._gDive = true; /* slow pull-back reveal of the whole planet */
  v._zoomOutAcc = 0;
  swapWithFade(v, 'globe');
}
function exitGlobeTo(v, lon, lat, dist){
  if (!v || v._phase !== 'globe') return;
  var w = worldOfLonLat(lon, lat), r = v.rig;
  r.fly = null; r.vx = 0; r.vz = 0;
  r.gx = r.tx = clamp(w.x, -HALF + 750, HALF - 750);
  r.gz = r.tz = clamp(w.z, -HALF + 750, HALF - 750);
  var td = clamp(dist || CAM_MAX * 0.92, CAM_MIN, CAM_MAX);
  r.gd = td; r.dist = Math.min(CAM_MAX, td * 1.6); /* the dive eases home */
  r._dySnap = true; r._dyTarget = null;
  v.grig = null; v._gDive = false; v._zoomOutAcc = 0;
  swapWithFade(v, 'flat');
}
function ensureFlat(v){ /* API focus calls always land on the flat world instantly */
  if (!v || v._phase !== 'globe') return;
  var lon = v.grig ? v.grig.lon : 0, lat = v.grig ? v.grig.lat : 20;
  var w = worldOfLonLat(lon, lat), r = v.rig;
  r.fly = null; r.vx = 0; r.vz = 0;
  r.gx = r.tx = clamp(w.x, -HALF + 750, HALF - 750);
  r.gz = r.tz = clamp(w.z, -HALF + 750, HALF - 750);
  r.gd = r.dist = CAM_MAX * 0.92;
  v.grig = null; v._gDive = false;
  setPhase(v, 'flat');
}
function globeApply(v, dt){
  var gr = v.grig;
  if (!gr) gr = v.grig = { lon: 0, lat: 20, dist: GLOBE_R * 1.8, gd: GLOBE_R * 1.8 };
  var rate = v._gDive ? 1.7 : 8;
  gr.dist += (gr.gd - gr.dist) * (1 - Math.exp(-Math.max(dt || 0, 0.001) * rate));
  if (Math.abs(gr.gd - gr.dist) < 1){ gr.dist = gr.gd; v._gDive = false; }
  var d = sphereDir(gr.lon, gr.lat);
  v.camera.position.set(d.x * gr.dist, d.y * gr.dist, d.z * gr.dist);
  v.camera.lookAt(d.x * GLOBE_R, d.y * GLOBE_R, d.z * GLOBE_R);
  v.camera.near = Math.max(60, gr.dist * 0.008);
  v.camera.far = gr.dist + GLOBE_R * 2.8;
  v.camera.updateProjectionMatrix();
  v._camEl = 0.8;
}
function globeTap(v, clientX, clientY){
  var rect = v.renderer.domElement.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  v._ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  v._ray.setFromCamera(v._ndc, v.camera);
  var o = v.camera.position, d = v._ray.ray.direction;
  var bq = o.dot(d), cq = o.lengthSq() - GLOBE_R * GLOBE_R;
  var disc = bq * bq - cq;
  if (disc < 0) return;
  var t = -bq - Math.sqrt(disc);
  if (t < 0) return;
  var p = d.clone().multiplyScalar(t).add(o).normalize();
  var ll = lonLatOfDir(p);
  var best = null, bestD = 1e9, sites = v.sites || [];
  for (var i = 0; i < sites.length; i++){
    var sl = lonLatOfWorld(sites[i].gx, sites[i].gz);
    var dd = Math.hypot(sl.lon - ll.lon, (sl.lat - ll.lat) * 1.6);
    if (dd < bestD){ bestD = dd; best = sites[i]; }
  }
  if (!best || bestD > 9) return;
  var sl2 = lonLatOfWorld(best.gx, best.gz);
  exitGlobeTo(v, sl2.lon, sl2.lat, 24000);
  var bid = best.id, bisMe = !!(best.c && best.c.me);
  setTimeout(function(){
    if (bisMe){ if (v.onOwn) v.onOwn(); }
    else if (v.onSelect) v.onSelect(bid, clientX, clientY);
  }, 220);
}

function mountMap(el, pts, px, py, opts){
  opts = opts || {};
  if (!pts || !pts.length) return false;
  try {
    if (!view || view.el !== el){
      if (view) stopView(view);
      var holder = document.createElement('div');
      holder.style.cssText = 'position:absolute;inset:0;z-index:0;background:#0a2242';
      el.prepend(holder);
      var diveFade = document.createElement('div');
      diveFade.style.cssText = 'position:absolute;inset:0;z-index:6;background:#0a1526;opacity:0;pointer-events:none;transition:opacity .45s ease';
      holder.appendChild(diveFade);
      var renderer = createRenderer(holder);
      var scene = new THREE.Scene();
      scene.background = new THREE.Color(0x87bfe8);
      scene.fog = new THREE.Fog(0xc2d9ec, 85500, 396000); /* aerial perspective across the x15 continent */
      var camera = new THREE.PerspectiveCamera(46, 1, 8, 540000);
      var hemi = new THREE.HemisphereLight(0xcfe4ff, 0x66754f, 0.8);
      scene.add(hemi);
      var sun = new THREE.DirectionalLight(0xfff2d8, 2.1);
      sun.castShadow = qualityLevel() !== 'low';
      if (sun.castShadow){
        var shTex = qualityLevel() === 'high' ? 2048 : 1024;
        sun.shadow.mapSize.set(shTex, shTex);
        sun.shadow.camera.left = -7800; sun.shadow.camera.right = 7800;
        sun.shadow.camera.top = 7800; sun.shadow.camera.bottom = -7800; /* x15 coverage around the pan target */
        sun.shadow.camera.near = 1500; sun.shadow.camera.far = 135000; /* covers the x20 peak heights from the fixed-height rig */
        sun.shadow.bias = -0.0004; sun.shadow.normalBias = 36;
      }
      sun.position.set(180, 260, 120);
      scene.add(sun); scene.add(sun.target);
      /* gradient sky dome with sun glow — follows the camera every frame */
      var sky = new THREE.Mesh(new THREE.SphereGeometry(189000, 32, 15), new THREE.ShaderMaterial({ /* x15 dome */
        uniforms: {
          cTop: { value: new THREE.Color(0x2f6cb4) },
          cMid: { value: new THREE.Color(0x7fb0de) },
          cHor: { value: new THREE.Color(0xc2d9ec) },
          cSun: { value: new THREE.Color(0xffdfae) },
          sunDir: { value: SUN_DIR },
        },
        vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform vec3 cTop; uniform vec3 cMid; uniform vec3 cHor; uniform vec3 cSun; uniform vec3 sunDir; varying vec3 vDir; void main(){ vec3 d = normalize(vDir); float h = clamp(d.y, -1.0, 1.0); vec3 col = mix(cHor, cMid, pow(clamp(h * 6.0, 0.0, 1.0), 0.7)); col = mix(col, cTop, pow(clamp(h * 1.6, 0.0, 1.0), 0.75)); if (h < 0.0) col = mix(cHor, cHor * 0.92, clamp(-h * 5.0, 0.0, 1.0)); float s = max(dot(d, sunDir), 0.0); col += cSun * (pow(s, 700.0) * 1.6 + pow(s, 20.0) * 0.16 + pow(s, 4.0) * 0.05); gl_FragColor = vec4(col, 1.0); }',
        side: THREE.BackSide, depthWrite: false, fog: false,
      }));
      sky.frustumCulled = false; sky.renderOrder = -10;
      scene.add(sky);
      /* soft horizontal cloud decks drifting over the continent */
      var clouds = new THREE.Group();
      var cloudRng = mulberry(4242);
      var cloudGeo = new THREE.PlaneGeometry(1, 1); cloudGeo.rotateX(-Math.PI / 2);
      var cloudMats = [0, 1, 2].map(function(k){
        return new THREE.MeshBasicMaterial({ map: cloudTexture(31 + k), transparent: true,
          opacity: 0.72, depthWrite: false, fog: true });
      });
      for (var ci2 = 0; ci2 < 10; ci2++){ /* fewer, larger decks (user request) */
        var cm = new THREE.Mesh(cloudGeo, cloudMats[ci2 % 3]);
        var cwd = 29250 + cloudRng() * 33750; /* decks x15 */
        cm.scale.set(cwd, 1, cwd * (0.40 + cloudRng() * 0.14));
        cm.position.set((cloudRng() - 0.5) * 2 * (HALF + 36000), 92000 + cloudRng() * 14000 /* decks ride above the x20 peaks */, (cloudRng() - 0.5) * 2 * (HALF + 36000));
        cm.rotation.y = cloudRng() * Math.PI;
        cm.userData.v = 157.5 + cloudRng() * 216; /* drift x15 */
        cm.renderOrder = 6;
        clouds.add(cm);
      }
      scene.add(clouds);
      /* REAL city glow on the ground (user): a pool of point lights that the
         loop assigns to the capitals nearest the camera after dark, so their
         light spills onto the surrounding land instead of only glowing. */
      var nightPool = [];
      var nightCount = qualityLevel() === 'high' ? 6 : qualityLevel() === 'medium' ? 4 : 2;
      for (var nlI = 0; nlI < nightCount; nlI++){
        var npl = new THREE.PointLight(0xffc46b, 0, 0, 2);
        scene.add(npl);
        nightPool.push(npl);
      }
      view = {
        el: el, holder: holder, renderer: renderer, scene: scene, camera: camera,
        clouds: clouds, cloudMats: cloudMats, hemi: hemi, sky: sky, sun: sun, nightPool: nightPool, effects: [], cityFireUntil: {}, sig: '', _terrainKey: '',
        cityPos: {}, cityProxies: [], terrainMeshes: [], _pulseRings: [],
        onSelect: null, onOwn: null, onPickPoint: null, onEmptyPoint: null,
        pickMode: false, tapHighlight: null, _phase: 'flat', grig: null, globeGroup: null, _globeDots: null, _diveFade: diveFade, _zoomOutAcc: 0, _gDive: false,
        rig: newRig(), _ndc: new THREE.Vector2(), _ray: new THREE.Raycaster(),
        _stats: { trees: 0, rocks: 0, bushes: 0, chunks: 0, cities: 0 },
        _sizedOnce: false, _attackTickers: [],
      };
      bindCamera(view);
      startLoop(view);
      /* context-loss recovery (same policy as the city renderer) */
      renderer.domElement.addEventListener('webglcontextlost', function(e){
        e.preventDefault();
        view._ctxLost = true;
        clearTimeout(view._ctxTimer);
        view._ctxTimer = setTimeout(function(){
          if (view && view._ctxLost && view._lastArgs){
            var now = Date.now();
            view._ctxRecoveries = (view._ctxRecoveries || []).filter(function(t){ return now - t < 60000; });
            if (view._ctxRecoveries.length < 4){
              view._ctxRecoveries.push(now);
              var a = view._lastArgs;
              try { stopView(view); } catch (err){}
              view = null;
              mountMap(a[0], a[1], a[2], a[3], a[4]);
            }
          }
        }, 900);
      });
      renderer.domElement.addEventListener('webglcontextrestored', function(){
        if (view){ view._ctxLost = false; view._terrainKey = ''; view.sig = ''; }
      });
    } else if (view.holder.parentNode !== el){
      el.prepend(view.holder);
    }
    view.onSelect = opts.onSelect || null;
    view.onOwn = opts.onOwn || null;
    view.onPickPoint = opts.onPickPoint || null;
    view.onEmptyPoint = opts.onEmptyPoint || null;
    view._lastArgs = [el, pts, px, py, opts];
    view._pts = pts;
    /* march times (live) for attack-layer sync */
    view._marchTimes = {};
    pts.forEach(function(c){
      view._marchTimes[c.id] = {
        inbound: c.inboundAttack || null, returning: c.returningAttack || null,
        recentHitAt: c.recentHitAt || null, baseDepart: c.departAt || null, baseArrive: c.arriveAt || null,
      };
      var end = Math.max(c.inboundAttack && c.inboundAttack.arriveAt || 0,
        c.returningAttack && c.returningAttack.arriveAt || 0,
        (c.isBase && c.arriveAt) || 0, (c.recentHitAt || 0) + 90000);
      if (end > Date.now()) view._attackUntil = Math.max(view._attackUntil || 0, end + 5000);
    });
    /* terrain only rebuilds when nation sites move */
    var sites = citySites(pts);
    var terrainKey = sites.map(function(s){ return s.id + '@' + s.c.position.x + ',' + s.c.position.y; }).join('|');
    var firstMount = !view._terrainKey;
    if (terrainKey !== view._terrainKey){
      view._terrainKey = terrainKey;
      buildTerrainAndVegetation(view, sites);
      buildGlobe(view, sites);
      view.sig = '';
    }
    var sig = JSON.stringify([opts.selectedId, sites.map(function(s){
      var c = s.c;
      return [s.id, c.name, c.color, c.theme, c.palaceLevel, c.population, c.warPowerApprox,
        c.damagePct, !!c.me, !!c.isBase, c.status, c.radar && c.radar.tier, c.underPeace];
    })]);
    if (sig !== view.sig){
      view.sig = sig;
      buildCapitals(view, sites, opts);
    }
    var attackSig = JSON.stringify(pts.map(function(c){
      return [c.id, c.inboundAttack && [c.inboundAttack.departAt, c.inboundAttack.arriveAt, c.inboundAttack.mode, c.inboundAttack.attackerPosition],
        c.returningAttack && [c.returningAttack.departAt, c.returningAttack.arriveAt, c.returningAttack.attackerPosition],
        c.recentHitAt, c.isBase && c.status, c.isBase && c.arriveAt, c.isBase && c.originPosition];
    }));
    if (attackSig !== view._attackSig){
      view._attackSig = attackSig;
      buildAttackLayer(view, pts);
    }
    if (firstMount){
      var self = sites.filter(function(s){ return s.c.me; })[0];
      var aspect = (el.clientWidth || 390) / Math.max(1, el.clientHeight || 600);
      view.rig.homeDist = aspect < 0.75 ? 51750 : 36000;
      if (self){
        view.rig.tx = view.rig.gx = self.gx;
        view.rig.tz = view.rig.gz = self.gz;
        view.rig.dy = self.hs; /* spawn datum at the home city's ground */
      }
      view.rig.dist = view.rig.gd = view.rig.homeDist;
      view._home = { x: view.rig.gx, z: view.rig.gz, dist: view.rig.homeDist };
    } else if (!view._home){
      var self2 = sites.filter(function(s){ return s.c.me; })[0];
      if (self2) view._home = { x: self2.gx, z: self2.gz, dist: view.rig.homeDist || 36000 };
    } else {
      /* keep home tracking own capital after relocation */
      var self3 = sites.filter(function(s){ return s.c.me; })[0];
      if (self3){ view._home.x = self3.gx; view._home.z = self3.gz; }
    }
    return true;
  } catch (e){
    console.warn('ExternalWorld mount failed, globe fallback', e);
    try { if (view){ stopView(view); view = null; } } catch (err2){}
    return false;
  }
}
function startLoop(v){
  var last = performance.now(), frames = 0, fpsStart = performance.now();
  function frame(now){
    v._raf = requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (document.hidden) return;
    if (!v.el.clientWidth || !v.el.clientHeight) return;
    if (v._ctxLost) return;
    try {
      rigApply(v, dt);
      applyDayNight(v, now);
      /* assign the glow pool to the nearest capitals (rechecked periodically) */
      if (v.nightPool){
        if (v._nightFrac > 0.02 && v.citySites){
          v._nightTick = (v._nightTick || 0) + 1;
          if (v._nightTick % 20 === 0){
            var nearSites = [];
            for (var sk9 in v.citySites){
              var st9 = v.citySites[sk9];
              var ddx9 = st9.gx - v.rig.tx, ddz9 = st9.gz - v.rig.tz;
              nearSites.push({ s: st9, d2: ddx9 * ddx9 + ddz9 * ddz9 });
            }
            nearSites.sort(function(a9, b9){ return a9.d2 - b9.d2; });
            for (var ni9 = 0; ni9 < v.nightPool.length; ni9++){
              var pl9 = v.nightPool[ni9];
              if (ni9 < nearSites.length){
                var ns9 = nearSites[ni9].s;
                pl9.position.set(ns9.gx, ns9.hs + ns9.R * 0.38, ns9.gz);
                pl9.distance = ns9.R * 6.5;
                pl9.intensity = v._nightFrac * ns9.R * ns9.R * 1.15; /* readable pool at ~1 city radius */
              } else pl9.intensity = 0;
            }
          }
        } else {
          for (var ni8 = 0; ni8 < v.nightPool.length; ni8++) v.nightPool[ni8].intensity = 0;
        }
      }
      if (v._pressRing){
        var pk2 = clamp01((performance.now() - v._pressRing.born) / 600);
        var pr2 = 9 + pk2 * 48;
        v._pressRing.mesh.scale.set(pr2, 1, pr2);
        v._pressRing.mesh.material.opacity = 0.95 * (1 - pk2 * 0.55);
      }
      var t = now / 1000;
      /* the sea lives: colour map drifts one way, swell normals another */
      if (waterTexture._t){
        waterTexture._t.offset.set((t * 0.0055) % 1, (t * 0.0038) % 1);
        if (waterTexture._t._n) waterTexture._t._n.offset.set((-t * 0.0095) % 1, (t * 0.0062) % 1);
      }
      /* sky dome follows the camera; the shadow frustum follows the pan target */
      if (v.sky) v.sky.position.copy(v.camera.position);
      if (v.sun){
        var snap = 27; /* coarser shadow-follow snap: no shadow swimming shimmer (x15 land) */
        var stx = Math.round(v.rig.tx / snap) * snap, stz = Math.round(v.rig.tz / snap) * snap;
        /* ANTI-TREMBLE (user): the shadow target rides at y=0 ALWAYS. Sampling
           the slope height here made the sun jump between frames on steep
           faces — light flicker that read as the camera trembling near
           mountains. The long shadow frustum covers the x4 peak heights. */
        v.sun.target.position.set(stx, 0, stz);
        v.sun.position.set(stx + SUN_DIR.x * 39000, SUN_DIR.y * 39000, stz + SUN_DIR.z * 39000);
      }
      /* city + landmark labels keep a readable screen size at every zoom */
      if ((v._labels && v._labels.length) || (v._landmarkLabels && v._landmarkLabels.length)){
        var lk = clamp(v.rig.dist / 49500, 0.5, 3.2); /* readable-size band x15 */
        if (v._labels) v._labels.forEach(function(L){ L.sp.scale.set(L.w * lk, L.h * lk, 1); });
        if (v._landmarkLabels) v._landmarkLabels.forEach(function(L){ L.sp.scale.set(L.w * lk, L.h * lk, 1); });
      }
      /* clouds drift east across the whole continent */
      if (v.clouds){
        v.clouds.children.forEach(function(cm){
          cm.position.x += dt * (cm.userData.v || 2);
          if (cm.position.x > HALF + 36000) cm.position.x = -HALF - 36000;
        });
      }
      try { if (!v.fx) initFx(v); updateFx(v, dt, t); } catch (fxe) { /* fx must never kill the loop */ }
      /* selected-city gold ring stays STATIC (user: no pulsing yellow
         circle anywhere — selection is shown by the ring + its label) */
      /* tap highlight lifetime: one second then fade (migrated behaviour) */
      if (v.highlightGroup && v.tapHighlight){
        var age = (performance.now() - (v._highlightBorn || 0)) / 1000;
        if (age > 1){
          v.scene.remove(v.highlightGroup);
          disposeGroup(v.highlightGroup);
          v.highlightGroup = null; v.tapHighlight = null; v._highlightParts = null;
        } else {
          var fade = age < 0.55 ? 1 : Math.max(0, 1 - (age - 0.55) / 0.45);
          if (v._highlightParts){
            v._highlightParts[0].material.opacity = 0.95 * fade;
            v._highlightParts[1].material.opacity = (0.3 + Math.abs(Math.sin(t * 4.2)) * 0.2) * fade;
            v._highlightParts[2].material.opacity = 0.55 * fade;
            var pl = 1 + Math.sin(t * 4.2) * 0.12;
            v._highlightParts[0].scale.set(pl, pl, 1);
          }
        }
      }
      if (v._attackTickers) v._attackTickers.forEach(function(fn){ try { fn(dt, t); } catch (e){} });
      /* temporary mapEffect scenes */
      for (var ei = v.effects.length - 1; ei >= 0; ei--){
        var entry = v.effects[ei];
        var alive = true;
        try { alive = entry.update(dt, t); } catch (e){ alive = false; }
        if (!alive){
          v.effects.splice(ei, 1);
          v.scene.remove(entry.group);
          disposeGroup(entry.group);
        }
      }
      frames++;
      if (now - fpsStart > 1000){
        var fps = Math.round(frames * 1000 / (now - fpsStart));
        frames = 0; fpsStart = now;
        v._fps = fps;
        var atkScene = v.effects.length || Date.now() < (v._attackUntil || 0);
        if (!atkScene && measuredQualityAuto() && fps < 24 && v.renderer.getPixelRatio() > 1 &&
            now - (v._prChangedAt || 0) > 8000){
          v._prChangedAt = now;
          var npr = fps < 14 ? 1 : Math.max(1, v.renderer.getPixelRatio() - 0.35);
          v.renderer.setPixelRatio(npr);
          v._forceResize = true;
        }
      }
      var w = v.el.clientWidth || 390, h = v.el.clientHeight || 300;
      var pr = v.renderer.getPixelRatio();
      var needSize = v.renderer.domElement.width !== Math.floor(w * pr) ||
        v.renderer.domElement.height !== Math.floor(h * pr);
      var atkNow = v.effects.length || Date.now() < (v._attackUntil || 0);
      if (v._forceResize || (needSize && !(atkNow && v._sizedOnce))){
        v._forceResize = false; v._sizedOnce = true;
        v.renderer.setSize(w, h, false);
        v.camera.aspect = w / h;
        v.camera.updateProjectionMatrix();
      }
      v.renderer.render(v.scene, v.camera);
    } catch (e){
      console.warn('ExternalWorld tick', e);
    }
  }
  v._raf = requestAnimationFrame(frame);
}
function measuredQualityAuto(){ return !pendingQuality || pendingQuality === 'auto'; }

window.ExternalWorld = {
  mountMap: mountMap,
  mapEffect: function(kind, targetId, missileType, opts){
    try { return doMapEffect(kind, targetId, missileType, opts); } catch (e){ console.warn('ExternalWorld effect', e); return false; }
  },
  mounted: function(){ return !!view; },
  setPickMode: function(on){ if (view) view.pickMode = !!on; },
  highlightPoint: function(x, y){ if (view) showHighlight(view, x, y); },
  clearHighlight: function(){
    if (!view) return;
    view.tapHighlight = null;
    if (view.highlightGroup){ view.scene.remove(view.highlightGroup); disposeGroup(view.highlightGroup); view.highlightGroup = null; }
  },
  getTapHighlight: function(){ return view && view.tapHighlight ? { x: view.tapHighlight.x, y: view.tapHighlight.y } : null; },
  resetGlobeView: function(){
    if (!view) return false;
    ensureFlat(view);
    if (!view._home) return false;
    flyTo(view, view._home.x, view._home.z, view._home.dist, 800);
    return true;
  },
  focusSelf: function(){
    if (!view) return false;
    ensureFlat(view);
    if (!view.cityPos || !view.cityPos.me) return false;
    flyTo(view, view.cityPos.me.x, view.cityPos.me.z, 23400, 900);
    return true;
  },
  focusPoint: function(x, y){
    if (!view) return false;
    ensureFlat(view);
    var w = WT.gameToWorld(clamp(x, 0, 10000), clamp(y, 0, 10000));
    var d = clamp(view.rig.dist * 0.6, 16200, 67500); /* focus distance band x15 */
    flyTo(view, w.x, w.z, d, 880);
    return true;
  },
  getGlobeState: function(){
    if (!view) return null;
    return { az: 0, pol: view._camEl || 0.8, dist: view.rig.dist, tx: view.rig.tx, tz: view.rig.tz };
  },
  getActiveEffects: function(){ return view ? view.effects.length : 0; },
  getCityFires: function(){
    var out = {};
    if (!view) return out;
    var now = Date.now();
    for (var id in (view.cityFireUntil || {})){
      if (view.cityFireUntil[id] > now) out[id] = Math.ceil((view.cityFireUntil[id] - now) / 1000);
    }
    if (view._pts) view._pts.forEach(function(c){
      if (c.recentHitAt && now - c.recentHitAt < 60000){
        var key = c.me ? 'me' : c.id;
        var remain = Math.ceil((60000 - (now - c.recentHitAt)) / 1000);
        if (!out[key] || out[key] < remain) out[key] = remain;
      }
    });
    return out;
  },
  setQuality: function(q){
    pendingQuality = ['high', 'medium', 'low', 'auto'].indexOf(q) >= 0 ? q : 'auto';
    if (!view) return;
    var ql = QUALITY[qualityLevel()];
    view.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ql.pr));
    view._forceResize = true;
    view._terrainKey = ''; /* vegetation density follows quality */
  },
  invalidate: function(){ if (view){ view.sig = ''; view._terrainKey = ''; } },
  dayNightAt: dayNightAt,
  getWorldStats: function(){
    if (!view) return null;
    return { version: 'external-world-15', quality: qualityLevel(), fps: view._fps || 0,
      trees: view._stats.trees, palms: view._stats.palms || 0, frost: view._stats.frost || 0,
      lumberClusters: view._stats.lumberClusters || 0,
      caves: view._caveCount || 0, mines: view._mineCount || 0,
      landmarks: (view._landmarkLabels || []).length,
      rocks: view._stats.rocks, bushes: view._stats.bushes,
      chunks: view._stats.chunks, cities: view._stats.cities,
      effects: view.effects.length, terrainKey: view._terrainKey.slice(0, 40) };
  },
  _viewForTest: function(){ return view; },
};
})();
