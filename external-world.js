/* البقاء للأقوى — External World (Stage 1-3): a massive continuous continent
   replaces the old globe as the world map. Deterministic terrain fields come
   from world-terrain.js; this file renders chunked terrain, water, rivers,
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
  var pineTop2 = new THREE.ConeGeometry(0.4, 1.2, 7); pineTop2.translate(0, 2.25, 0);
  GEO.pineTop2 = sharedGeo(pineTop2);
  var broadTop = new THREE.IcosahedronGeometry(0.78, 0); broadTop.scale(1, 0.82, 1); broadTop.translate(0, 1.65, 0);
  GEO.broadTop = sharedGeo(broadTop);
  var palmTop = new THREE.SphereGeometry(0.72, 8, 5); palmTop.scale(1.25, 0.38, 1.25); palmTop.translate(0, 2.35, 0);
  GEO.palmTop = sharedGeo(palmTop);
  var bush = new THREE.IcosahedronGeometry(0.42, 0); bush.scale(1.2, 0.7, 1.2); bush.translate(0, 0.3, 0);
  GEO.bush = sharedGeo(bush);
  var jetBody = new THREE.ConeGeometry(0.32, 2.6, 8); jetBody.rotateX(Math.PI / 2);
  GEO.jetBody = sharedGeo(jetBody);
  var missileBody = new THREE.CylinderGeometry(0.22, 0.26, 2.4, 8); missileBody.rotateX(Math.PI / 2);
  GEO.missileBody = sharedGeo(missileBody);
  var missileTip = new THREE.ConeGeometry(0.22, 0.9, 8); missileTip.rotateX(Math.PI / 2);
  GEO.missileTip = sharedGeo(missileTip);
})();
function sharedMat(m){ m.userData.shared = true; return m; }
var MAT = {
  vc: sharedMat(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })),
  vcWindow: sharedMat(new THREE.MeshBasicMaterial({ vertexColors: true })),
  trunk: sharedMat(new THREE.MeshLambertMaterial({ color: 0x6b4a2f })),
  canopy: sharedMat(new THREE.MeshLambertMaterial({ color: 0xffffff })),
  rock: sharedMat(new THREE.MeshLambertMaterial({ color: 0xffffff })),
  terrain: sharedMat(new THREE.MeshLambertMaterial({ vertexColors: true })),
  proxy: sharedMat(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true })),
  flameOuter: sharedMat(new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
  flameInner: sharedMat(new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
  smoke: sharedMat(new THREE.MeshLambertMaterial({ color: 0x4a4238, transparent: true, opacity: 0.5, depthWrite: false })),
  jet: sharedMat(new THREE.MeshLambertMaterial({ color: 0x9fb4c8 })),
  jetDark: sharedMat(new THREE.MeshLambertMaterial({ color: 0x2c4a66 })),
  missile: sharedMat(new THREE.MeshLambertMaterial({ color: 0xe8edf2 })),
  missileTip: sharedMat(new THREE.MeshLambertMaterial({ color: 0xd9481f })),
  tank: sharedMat(new THREE.MeshLambertMaterial({ color: 0x4a5a3a })),
  tankDark: sharedMat(new THREE.MeshLambertMaterial({ color: 0x2c3520 })),
  boom: sharedMat(new THREE.MeshBasicMaterial({ color: 0xff8a1e, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })),
  gold: sharedMat(new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.95 })),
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

/* ---------------- merged vertex-colour geometry batch ---------------- */
function GeoBatch(){
  this.pos = []; this.nor = []; this.col = [];
}
GeoBatch.prototype.add = function(baseGeo, x, y, z, sx, sy, sz, color, euler){
  var m = new THREE.Matrix4();
  var q = new THREE.Quaternion().setFromEuler(new THREE.Euler(euler ? euler[0] || 0 : 0, euler ? euler[1] || 0 : 0, euler ? euler[2] || 0 : 0));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
  var g = baseGeo.clone();
  g.applyMatrix4(m);
  var p = g.attributes.position.array, n = g.attributes.normal.array;
  var c = colArr(color);
  var idx = g.index ? g.index.array : null;
  var count = idx ? idx.length : p.length / 3;
  for (var i = 0; i < count; i++){
    var vi = idx ? idx[i] : i;
    this.pos.push(p[vi * 3], p[vi * 3 + 1], p[vi * 3 + 2]);
    this.nor.push(n[vi * 3], n[vi * 3 + 1], n[vi * 3 + 2]);
    this.col.push(c[0], c[1], c[2]);
  }
  g.dispose();
};
GeoBatch.prototype.build = function(material){
  var g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
  var mesh = new THREE.Mesh(g, material || MAT.vc);
  return mesh;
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
  high:   { trees: 8500, rocks: 1700, bushes: 2600, pr: 1.75 },
  medium: { trees: 5200, rocks: 1100, bushes: 1600, pr: 1.4 },
  low:    { trees: 2800, rocks: 650,  bushes: 900,  pr: 1 },
};
function qualityLevel(){
  var q = pendingQuality || 'auto';
  if (QUALITY[q]) return q;
  return lowEnd ? 'medium' : 'high';
}

/* ---------------- terrain grid (chunked, shared edges) ---------------- */
var GRID_N = 240, CHUNKS = 8, SEG = GRID_N / CHUNKS;
function buildHeightGrid(sites){
  var verts = GRID_N + 1;
  var heights = new Float32Array(verts * verts);
  var moist = new Float32Array(verts * verts);
  var temp = new Float32Array(verts * verts);
  var mtn = new Float32Array(verts * verts);
  var lake = new Float32Array(verts * verts);
  var detail = new Float32Array(verts * verts);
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
        var d = Math.sqrt(dx * dx + dz * dz);
        var R = st.R;
        if (d < R * 2.7){
          var inf = smoothstep(R * 2.7, R * 0.95, d);
          h = lerp(h, st.hs, inf * 0.97);
        }
      }
      heights[k] = h; moist[k] = env.moisture; temp[k] = env.temp;
      mtn[k] = env.mountain; lake[k] = env.lakeInf; detail[k] = env.detail;
    }
  }
  return { verts: verts, heights: heights, moist: moist, temp: temp, mtn: mtn, lake: lake, detail: detail, step: step };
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
  };
}
function slopeAt(grid, gx, gz){
  var e = 2.5;
  var hx = heightAt(grid, gx + e, gz) - heightAt(grid, gx - e, gz);
  var hz = heightAt(grid, gx, gz + e) - heightAt(grid, gx, gz - e);
  return Math.sqrt(hx * hx + hz * hz) / (2 * e);
}
/* Biome colour blending (smooth transitions, no hard biome borders) */
var _c1 = new THREE.Color(), _c2 = new THREE.Color(), _cover = new THREE.Color();
function terrainColor(env, slope, outHex){
  /* base vegetation: dry -> lush by moisture */
  _c1.set('#7d8f45'); _c2.set('#3e7a33');
  _cover.copy(_c1).lerp(_c2, smoothstep(0.25, 0.65, env.moisture));
  if (env.moisture > 0.55){ /* forest floor darkening in patches */
    _cover.lerp(_c1.set('#2c5a2b'), smoothstep(0.55, 0.8, env.moisture) * smoothstep(0.45, 0.65, env.detail) * 0.7);
  }
  /* desert sands */
  var desertAmt = smoothstep(0.52, 0.30, env.moisture) * smoothstep(0.42, 0.60, env.temp);
  if (desertAmt > 0.01){
    _c1.set('#dfc084'); _c2.set('#c7a15e');
    var dune = _c1.lerp(_c2, env.detail);
    _cover.lerp(dune, desertAmt);
  }
  /* tundra cold-warm browns */
  var tundraAmt = smoothstep(0.48, 0.34, env.temp) * smoothstep(0.65, 0.4, env.moisture);
  if (tundraAmt > 0.01) _cover.lerp(_c1.set('#8a7f63'), tundraAmt * 0.65);
  /* rock by mountain field and slope */
  var rockAmt = Math.max(smoothstep(0.22, 0.5, env.mountain), smoothstep(0.38, 0.72, slope) * 0.85);
  rockAmt *= 1 - smoothstep(0.28, 0.18, env.temp) * 0.5;
  if (rockAmt > 0.01){
    _c1.set('#8b8a84'); _c2.set('#6d6a63');
    _cover.lerp(_c1.lerp(_c2, env.detail), clamp01(rockAmt));
  }
  /* snow: cold air and high peaks */
  var snowAmt = Math.max(smoothstep(0.34, 0.22, env.temp), smoothstep(30, 42, env.y));
  if (env.y < 1.2) snowAmt *= smoothstep(0.30, 0.24, env.temp);
  if (snowAmt > 0.01) _cover.lerp(_c1.set('#eef4f8'), clamp01(snowAmt));
  /* beach & underwater soils */
  if (env.y < 2.4 && env.temp > 0.34) _cover.lerp(_c1.set('#d9bd8a'), smoothstep(2.4, 0.5, env.y) * 0.85);
  if (env.y < 0){
    var depth = clamp01(-env.y / 26);
    _c1.set('#c2b280'); _c2.set('#2e6b8a');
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
  g.fillStyle = '#2a7fb8'; g.fillRect(0, 0, 256, 256);
  var rnd = mulberry(1234);
  for (var i = 0; i < 900; i++){
    var x = rnd() * 256, y = rnd() * 256, l = 6 + rnd() * 22;
    g.strokeStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(10,60,110,0.12)';
    g.lineWidth = 1 + rnd() * 1.6;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + l, y + (rnd() - 0.5) * 3); g.stroke();
  }
  var t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(46, 46);
  t.colorSpace = THREE.SRGBColorSpace;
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
    var positions = [], colors = [], nors = [], indices = [];
    for (var sj = 0; sj <= SEG; sj++) for (var si = 0; si <= SEG; si++){
      var gi = ci * SEG + si, gj = cj * SEG + sj;
      var idx = gj * verts + gi;
      positions.push(-HALF + gi * step, grid.heights[idx], -HALF + gj * step);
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
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    var mesh = new THREE.Mesh(geo, MAT.terrain);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    v.terrainMeshes.push(mesh);
  }
  /* water */
  var waterMat = new THREE.MeshPhongMaterial({ map: waterTexture(), color: 0x9fd4f2,
    transparent: true, opacity: 0.90, shininess: 110, specular: 0xbfe6ff });
  var water = new THREE.Mesh(new THREE.PlaneGeometry(1500, 1500), waterMat);
  water.rotation.x = -Math.PI / 2; water.position.y = 0.04;
  water.name = 'water';
  group.add(water);
  v.waterMesh = water;
  /* frozen lake caps */
  WT.LAKES.forEach(function(L){
    var env = WT.field.sample(L.x, L.z);
    if (env.temp < 0.40){
      var ice = new THREE.Mesh(new THREE.CircleGeometry(L.r * 0.66, 26),
        new THREE.MeshLambertMaterial({ color: 0xdceef8 }));
      ice.rotation.x = -Math.PI / 2;
      ice.position.set(L.x, 0.14, L.z);
      group.add(ice);
    }
  });
  /* river ribbons following the carved valleys */
  var riverMat = new THREE.MeshPhongMaterial({ map: waterTexture(), color: 0x7cc4ee,
    transparent: true, opacity: 0.94, shininess: 90, specular: 0xbfe6ff, side: THREE.DoubleSide });
  WT.RIVERS.forEach(function(line){
    var pos2 = [], idxs = [], uvs = [], vi = 0, distAcc = 0;
    for (var sgi = 0; sgi < line.length - 1; sgi++){
      var ax = line[sgi][0], az = line[sgi][1], bx = line[sgi + 1][0], bz = line[sgi + 1][1];
      var segLen = Math.hypot(bx - ax, bz - az);
      var steps = Math.max(2, Math.round(segLen / 4));
      var dirx = (bx - ax) / segLen, dirz = (bz - az) / segLen;
      for (var stp = (sgi ? 1 : 0); stp <= steps; stp++){
        var t = stp / steps;
        var px = lerp(ax, bx, t), pz = lerp(az, bz, t);
        distAcc += segLen / steps;
        var h = heightAt(grid, px, pz);
        if (h < 0.25) continue;
        var wHalf = 1.15;
        var y = h + 0.28;
        pos2.push(px - dirz * wHalf, y, pz + dirx * wHalf, px + dirz * wHalf, y, pz - dirx * wHalf);
        uvs.push(distAcc / 9, 0, distAcc / 9, 1);
        if (vi >= 2){ var a2 = vi - 2; idxs.push(a2, a2 + 1, a2 + 2, a2 + 1, a2 + 3, a2 + 2); }
        vi += 2;
      }
    }
    if (idxs.length){
      var rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3));
      rg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      rg.setIndex(idxs);
      rg.computeVertexNormals();
      var rm = new THREE.Mesh(rg, riverMat);
      rm.name = 'river';
      group.add(rm);
    }
  });
  v.scene.add(group);
  v.terrainGroup = group;
  buildVegetation(v, sites);
}
function makeInstanced(baseGeo, mat, items, colorFn){
  if (!items.length) return null;
  var mesh = new THREE.InstancedMesh(baseGeo, mat, items.length);
  var m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  var col = new THREE.Color();
  items.forEach(function(it, i){
    e.set(it.tilt || 0, it.rot, it.tilt2 || 0);
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz));
    mesh.setMatrixAt(i, m);
    if (colorFn){ colorFn(it, col); mesh.setColorAt(i, col); }
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false; /* instance matrices carry the real bounds */
  return mesh;
}
function buildVegetation(v, sites){
  if (v.vegGroup){ v.scene.remove(v.vegGroup); disposeGroup(v.vegGroup); v.vegGroup = null; }
  var grid = v.grid; if (!grid) return;
  var group = new THREE.Group();
  var q = QUALITY[qualityLevel()];
  var rng = mulberry(777001);
  var pine = [], broad = [], palm = [], rocks = [], bushes = [];
  var nearSite = function(x, z){
    for (var i = 0; i < sites.length; i++){
      var dx = x - sites[i].gx, dz = z - sites[i].gz;
      if (dx * dx + dz * dz < (sites[i].R + 2.5) * (sites[i].R + 2.5)) return true;
    }
    return false;
  };
  var attempts = Math.round(q.trees * 3.4);
  for (var a = 0; a < attempts; a++){
    if (pine.length + broad.length + palm.length >= q.trees) break;
    var gx = (rng() * 2 - 1) * (HALF - 6), gz = (rng() * 2 - 1) * (HALF - 6);
    var env = envAt(grid, gx, gz);
    if (env.y < 1.3) continue;
    var biome = WT.classifyBiome(env);
    if (biome === 'ocean' || biome === 'frozenLake' || biome === 'frozenSea' || biome === 'beach') continue;
    if (nearSite(gx, gz)) continue;
    var slope = slopeAt(grid, gx, gz);
    if (slope > 0.85) continue;
    var cluster = 0.30 + 0.70 * smoothstep(0.32, 0.68, env.detail);
    var roll = rng(), item = null;
    var s = 1.5 + rng() * 1.7;
    if (biome === 'forest'){
      if (roll > cluster * 0.95) continue;
      item = rng() < 0.55 ? pine : broad;
    } else if (biome === 'grassland' || biome === 'savanna'){
      if (roll > cluster * 0.34) continue;
      item = biome === 'savanna' && rng() < 0.25 ? palm : (rng() < 0.3 ? pine : broad);
    } else if (biome === 'snow'){
      if (roll > cluster * 0.24 || env.y > 30) continue;
      item = pine; item._snow = true;
    } else if (biome === 'tundra'){
      if (roll > 0.08) continue;
      item = pine; item._snow = rng() < 0.5;
    } else if (biome === 'mountain'){
      if (roll > cluster * 0.30 || env.y > 30) continue;
      item = pine;
    } else if (biome === 'desert' || biome === 'rockyDesert'){
      var wet = envAt(grid, gx, gz).lakeInf > 0.25 || WT.field.sample(gx, gz).riverWet > 0.45;
      if (!wet && roll > 0.045) continue;
      item = wet && rng() < 0.75 ? palm : bushes;
      if (item === bushes){ item.push({ x: gx, y: env.y - 0.08, z: gz, rot: rng() * 6.28, sx: s * 0.7, sy: s * 0.55, sz: s * 0.7, dry: true }); continue; }
    } else continue;
    var it2 = { x: gx, y: env.y - 0.12, z: gz, rot: rng() * 6.28, tilt: (rng() - 0.5) * 0.05,
      sx: s, sy: s * (0.85 + rng() * 0.4), sz: s };
    if (item === pine && rng() < 0.4){ /* second canopy tier reads via same mesh scale only */ }
    item.push(it2);
    if (it2._snow === undefined && item === pine && biome === 'snow') it2._snow = true;
  }
  /* snow pines: flag items created in the snow branch */
  pine.forEach(function(it){ if (it._snow === undefined) it._snow = false; });
  var rockAttempts = q.rocks * 4;
  for (var ra = 0; ra < rockAttempts && rocks.length < q.rocks; ra++){
    var rx = (rng() * 2 - 1) * (HALF - 8), rz = (rng() * 2 - 1) * (HALF - 8);
    var renv = envAt(grid, rx, rz);
    if (renv.y < 0.9) continue;
    var rbiome = WT.classifyBiome(renv);
    var p = (rbiome === 'mountain' || rbiome === 'rockyDesert') ? 0.6 :
      (renv.mountain > 0.25 || slopeAt(grid, rx, rz) > 0.5) ? 0.4 : 0.10;
    if (rng() > p) continue;
    if (nearSite(rx, rz)) continue;
    var rs = 0.5 + rng() * 2.3;
    rocks.push({ x: rx, y: renv.y + rs * 0.18, z: rz, rot: rng() * 6.28, tilt: rng() * 0.6, tilt2: rng() * 0.6,
      sx: rs * (0.7 + rng() * 0.8), sy: rs * (0.55 + rng() * 0.7), sz: rs * (0.7 + rng() * 0.8) });
  }
  var bushAttempts = q.bushes * 3;
  for (var ba = 0; ba < bushAttempts && bushes.length < q.bushes; ba++){
    var bx = (rng() * 2 - 1) * (HALF - 6), bz = (rng() * 2 - 1) * (HALF - 6);
    var benv = envAt(grid, bx, bz);
    if (benv.y < 1.2) continue;
    var bbiome = WT.classifyBiome(benv);
    if (bbiome === 'snow' || bbiome === 'ocean' || bbiome === 'frozenLake' || bbiome === 'mountain') continue;
    if (nearSite(bx, bz)) continue;
    if (rng() > 0.55) continue;
    var bs = 0.6 + rng() * 1.1;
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
  addPairs(pine, GEO.trunk, [GEO.pineTop, GEO.pineTop2], function(it, col){
    if (it._snow) col.set('#cfe0da');
    else col.setHSL(0.32 + it.rot * 0.004, 0.42, 0.26 + (it.sy % 0.5) * 0.12);
  });
  addPairs(broad, GEO.trunk, [GEO.broadTop], function(it, col){
    col.setHSL(0.26 + (it.rot % 1) * 0.05, 0.5, 0.30 + (it.sx % 0.6) * 0.14);
  });
  addPairs(palm, GEO.trunk, [GEO.palmTop], function(it, col){
    col.setHSL(0.29, 0.48, 0.30 + (it.sy % 0.5) * 0.1);
  }, 1.35);
  var rockMesh = makeInstanced(GEO.dode, MAT.rock, rocks, function(it, col){
    col.setHSL(0.09, 0.10 + (it.sx % 0.3), 0.42 + (it.rot % 1) * 0.18);
  });
  if (rockMesh) group.add(rockMesh);
  var bushMesh = makeInstanced(GEO.bush, MAT.canopy, bushes, function(it, col){
    if (it.dry) col.set('#9a9455');
    else col.setHSL(0.27, 0.42, 0.32);
  });
  if (bushMesh) group.add(bushMesh);
  v.scene.add(group);
  v.vegGroup = group;
  v._stats = { trees: pine.length + broad.length + palm.length, rocks: rocks.length, bushes: bushes.length,
    chunks: CHUNKS * CHUNKS, cities: 0 };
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
function addWindows(winBatch, x, y, z, rotY, w, h, d, rng){
  var cols = Math.max(1, Math.floor(w / 0.55));
  var rows = Math.max(1, Math.floor(h / 0.65));
  if (cols * rows > 14) rows = Math.max(1, Math.floor(14 / cols));
  var cosY = Math.cos(rotY), sinY = Math.sin(rotY);
  for (var r = 0; r < rows; r++) for (var cix = 0; cix < cols; cix++){
    if (rng() < 0.35) continue;
    var lx = (cols === 1 ? 0 : -w / 2 + 0.35 + cix * (w - 0.7) / Math.max(1, cols - 1));
    var ly = 0.45 + r * Math.max(0.4, h - 0.7) / Math.max(1, rows);
    var lz = d / 2 + 0.03;
    var wx = x + lx * cosY + lz * sinY;
    var wz = z - lx * sinY + lz * cosY;
    winBatch.box(wx, y + ly, wz, 0.20, 0.26, 0.05, rotY, rng() < 0.72 ? '#ffd97a' : '#bfe9ff');
  }
}
function roofForBatch(b, style, x, y, z, w, h, d, rotY, rng, pal){
  var kind = rng();
  if (style === 'snow'){
    if (kind < 0.75) b.prism(x, y + h + h * 0.06, z, w * 1.12, h * 0.55, d * 1.08, rng() < 0.6 ? pal.roof2 : pal.roof, rotY);
    else b.pyramid(x, y + h + h * 0.05, z, w * 1.12, h * 0.5, d * 1.12, pal.roof2, rotY);
  } else if (style === 'desert'){
    if (kind < 0.45) b.box(x, y + h + 0.09, z, w * 1.04, 0.18, d * 1.04, rotY, pal.roof);
    else if (kind < 0.75) b.dome(x, y + h, z, Math.min(w, d) * 0.34, pal.roof2);
    else b.prism(x, y + h, z, w * 1.08, h * 0.38, d * 1.05, pal.roof, rotY);
  } else if (style === 'mountain'){
    if (kind < 0.6) b.prism(x, y + h, z, w * 1.1, h * 0.42, d * 1.06, pal.roof2, rotY);
    else b.pyramid(x, y + h, z, w * 1.1, h * 0.45, d * 1.1, pal.roof, rotY);
  } else {
    if (kind < 0.55) b.prism(x, y + h, z, w * 1.1, h * 0.42, d * 1.05, pal.roof, rotY);
    else if (kind < 0.8) b.pyramid(x, y + h, z, w * 1.12, h * 0.5, d * 1.12, pal.roof2, rotY);
    else { b.box(x, y + h + 0.08, z, w * 1.03, 0.16, d * 1.03, rotY, pal.roof); if (rng() < 0.5) b.dome(x, y + h + 0.14, z, Math.min(w, d) * 0.30, pal.roof2); }
  }
}
function buildCapitalNear(c, site, tier, style, rng){
  var pal = STYLES[style];
  var R = site.R;
  var b = new GeoBatch(), win = new GeoBatch();
  var accent = c.color || '#b0803a';
  var wallCol = pal.wall, roofCol = pal.roof;
  /* plaza disc + roads */
  b.cyl(0, 0.09, 0, R * 1.04, 0.18, pal.plaza, true);
  b.box(0, 0.20, 0, 1.15, 0.06, R * 2.0, 0, pal.road);
  b.box(0, 0.20, 0, R * 2.0, 0.06, 1.15, 0, pal.road);
  var ringSegs = 26;
  for (var ri = 0; ri < ringSegs; ri++){
    var ra = ri / ringSegs * Math.PI * 2;
    var rr2 = R * 0.64;
    b.box(Math.cos(ra) * rr2, 0.20, Math.sin(ra) * rr2, 1.5, 0.06, 0.95, -ra + Math.PI / 2, pal.road);
  }
  /* walls with a south gate gap + towers */
  var wallH = 0.55 + tier * 0.16;
  var wallSegs = 22;
  for (var wi = 0; wi < wallSegs; wi++){
    var wa = wi / wallSegs * Math.PI * 2;
    var southness = Math.sin(wa); /* +z is south */
    if (southness > 0.93 && Math.abs(Math.cos(wa)) < 0.25) continue; /* gate */
    b.box(Math.cos(wa) * R, wallH / 2 + 0.15, Math.sin(wa) * R, R * 0.30, wallH, 0.42, -wa + Math.PI / 2, wi % 2 ? pal.wall : pal.wall2);
  }
  var towerCount = 4 + tier;
  for (var tw = 0; tw < towerCount; tw++){
    var ta = tw / towerCount * Math.PI * 2 + 0.3;
    var tx2 = Math.cos(ta) * R, tz2 = Math.sin(ta) * R;
    var th = 1.15 + tier * 0.28;
    b.cyl(tx2, th / 2 + 0.15, tz2, 0.42, th, pal.wall2, true);
    b.cone(tx2, th + 0.45 + 0.15, tz2, 0.62, 0.9, style === 'snow' ? pal.roof2 : pal.roof, ta);
  }
  /* south gate: twin towers + lintel + banner */
  b.cyl(-1.05, 1.0, R, 0.5, 2.0, pal.wall2, true);
  b.cyl(1.05, 1.0, R, 0.5, 2.0, pal.wall2, true);
  b.box(0, 1.95, R, 2.9, 0.55, 0.7, 0, pal.wall);
  b.box(0, 1.45, R + 0.40, 1.5, 0.75, 0.08, 0, accent);
  /* palace / central landmark by biome style & tier */
  var bw = 2.3 + tier * 0.55, bd = 2.3 + tier * 0.55, bh = 1.5 + tier * 0.75;
  b.box(0, 0.32, 0, bw * 1.35, 0.64, bd * 1.35, 0, pal.wall2);
  b.box(0, 0.64 + bh / 2, 0, bw, bh, bd, 0, wallCol);
  addWindows(win, 0, 0.64, bd / 2, 0, bw, bh, bd, rng);
  var topY = 0.64 + bh;
  if (style === 'desert'){
    b.box(0, topY + 0.25, 0, bw * 0.62, 0.5, bd * 0.62, 0, pal.wall2);
    b.box(0, topY + 0.72, 0, bw * 0.36, 0.44, bd * 0.36, 0, pal.wall);
    b.dome(0, topY + 0.94, 0, Math.min(bw, bd) * 0.20, pal.roof2);
    var minaretX = bw * 0.62;
    b.cyl(minaretX, topY * 0.72, -bd * 0.3, 0.20, topY * 1.45, pal.wall2, true);
    b.cyl(minaretX, topY * 1.18, -bd * 0.3, 0.34, 0.3, pal.wall, true);
    b.cone(minaretX, topY * 1.45 + 0.5, -bd * 0.3, 0.34, 1.0, pal.roof, 0);
  } else if (style === 'snow'){
    b.prism(0, topY + bh * 0.10, 0, bw * 1.16, bh * 0.55, bd * 1.10, pal.roof2, 0);
    b.box(0, topY + bh * 0.62, 0, bw * 0.4, bh * 0.4, bd * 0.4, 0, pal.wall2);
    b.pyramid(0, topY + bh * 0.95, 0, bw * 0.52, bh * 0.45, bd * 0.52, '#7fb2d9', 0);
    b.cyl(-bw * 0.55, topY * 0.62, bd * 0.42, 0.24, topY * 1.24, pal.wall2, true);
    b.cone(-bw * 0.55, topY * 1.24 + 0.4, bd * 0.42, 0.42, 0.8, pal.roof2, 0);
  } else if (style === 'mountain'){
    b.box(0, topY + 0.3, 0, bw * 0.7, 0.6, bd * 0.7, 0, pal.wall2);
    for (var cr = 0; cr < 4; cr++){ /* crenellations */
      var cxp = -bw * 0.3 + cr * bw * 0.2;
      b.box(cxp, topY + 0.72, bd * 0.33, 0.28, 0.3, 0.24, 0, pal.wall2);
      b.box(cxp, topY + 0.72, -bd * 0.33, 0.28, 0.3, 0.24, 0, pal.wall2);
    }
    b.cyl(bw * 0.5, topY * 0.7, 0, 0.3, topY * 1.4, pal.wall2, true);
    b.cone(bw * 0.5, topY * 1.4 + 0.45, 0, 0.5, 0.9, pal.roof, 0.4);
    b.pyramid(0, topY + 0.85, 0, bw * 0.5, 0.9, bd * 0.5, pal.roof2, 0);
  } else {
    b.dome(0, topY, 0, Math.min(bw, bd) * 0.34, pal.roof2);
    b.cyl(0, topY + Math.min(bw, bd) * 0.34 + 0.45, 0, 0.09, 0.9, '#d9b45c', true);
    b.ball(0, topY + Math.min(bw, bd) * 0.34 + 0.95, 0, 0.20, 1, '#d9b45c');
    if (tier >= 2){
      b.cyl(-bw * 0.58, topY * 0.6, -bd * 0.2, 0.26, topY * 1.2, pal.wall2, true);
      b.cone(-bw * 0.58, topY * 1.2 + 0.4, -bd * 0.2, 0.46, 0.85, pal.roof, 0);
      b.cyl(bw * 0.58, topY * 0.55, bd * 0.25, 0.22, topY * 1.1, pal.wall2, true);
      b.cone(bw * 0.58, topY * 1.1 + 0.35, bd * 0.25, 0.40, 0.75, pal.roof, 0);
    }
  }
  /* flagpole with city colour banner */
  b.cyl(0, topY + 0.9, bd * 0.55 + 0.8, 0.05, 1.9, '#8a8a86', true);
  b.box(0.55, topY + 1.55, bd * 0.55 + 0.8, 1.05, 0.55, 0.06, 0, accent);
  /* districts: deterministic ring layout, roads at the avenues skipped */
  var rings = [R * 0.40, R * 0.63, R * 0.86];
  var counts = [5 + tier, 7 + tier * 2, 9 + tier * 2];
  for (var rg2 = 0; rg2 < 3; rg2++){
    var slots = counts[rg2];
    var phase = rng() * Math.PI * 2;
    for (var si2 = 0; si2 < slots; si2++){
      var ang = phase + si2 / slots * Math.PI * 2 + (rng() - 0.5) * 0.22;
      var street = Math.abs(Math.sin(ang * 2)) < 0.10 || Math.abs(Math.cos(ang * 2)) < 0.10;
      if (street) continue;
      var bx2 = Math.cos(ang) * rings[rg2], bz2 = Math.sin(ang) * rings[rg2];
      var rot = -ang + Math.PI / 2 + (rng() - 0.5) * 0.14;
      var w2 = 0.9 + rng() * 1.1 + tier * 0.12;
      var d2 = 0.9 + rng() * 0.9;
      var isCommercial = rg2 === 0 && rng() < 0.55;
      var h2 = (isCommercial ? 1.5 + rng() * 1.1 : 0.75 + rng() * 1.05) * (1 + tier * 0.14);
      var colB = rng() < 0.22 ? pal.wall2 : wallCol;
      b.box(bx2, 0.18 + h2 / 2, bz2, w2, h2, d2, rot, colB);
      roofForBatch(b, style, bx2, 0.18 + h2, bz2, w2, h2, d2, rot, rng, pal);
      addWindows(win, bx2, 0.18, bz2, rot, w2, h2, d2, rng);
    }
  }
  /* market stalls near the south avenue (tier>=1) */
  if (tier >= 1){
    for (var mk = 0; mk < 4 + tier; mk++){
      var mx = -1.8 + (mk % 3) * 1.7 + (rng() - 0.5) * 0.4;
      var mz = 2.6 + Math.floor(mk / 3) * 1.6;
      b.box(mx, 0.5, mz, 0.9, 0.65, 0.8, (rng() - 0.5) * 0.4, pal.wall2);
      b.box(mx, 0.92, mz, 1.15, 0.10, 1.0, (rng() - 0.5) * 0.4, mk % 2 ? accent : pal.roof);
    }
  }
  /* parks: green/snow-patched discs with blob trees */
  var parks = 2 + Math.floor(rng() * 2);
  for (var pk = 0; pk < parks; pk++){
    var pa = rng() * Math.PI * 2, pr2 = R * (0.5 + rng() * 0.3);
    var px = Math.cos(pa) * pr2, pz = Math.sin(pa) * pr2;
    b.cyl(px, 0.24, pz, 0.9 + rng() * 0.5, 0.10, style === 'snow' ? '#9db8a8' : pal.park, true);
    for (var pt = 0; pt < 3; pt++){
      var tx3 = px + (rng() - 0.5) * 1.2, tz3 = pz + (rng() - 0.5) * 1.2;
      b.cyl(tx3, 0.55, tz3, 0.09, 0.7, '#6b4a2f', true);
      b.ball(tx3, 1.15, tz3, 0.5 + rng() * 0.25, 0.85, style === 'snow' ? '#5d7d6e' : '#3e7a33');
    }
  }
  /* visible damage: scorch patches + darkened roofs */
  var dmg = clamp(c.damagePct || 0, 0, 100);
  if (dmg >= 5){
    var scorch = Math.min(10, Math.round(dmg / 9));
    for (var sc = 0; sc < scorch; sc++){
      var sa = rng() * Math.PI * 2, sr = R * (0.3 + rng() * 0.55);
      b.box(Math.cos(sa) * sr, 0.30, Math.sin(sa) * sr, 0.9 + rng(), 0.22, 0.8 + rng(), rng() * 3, '#33302b');
    }
    b.box(bw * 0.3, topY * 0.75, bd * 0.3, bw * 0.4, bh * 0.4, bd * 0.4, 0.2, '#4a443c');
  }
  var g = new THREE.Group();
  var solid = b.build(MAT.vc);
  g.add(solid);
  if (win.pos.length){
    var wm = win.build(MAT.vcWindow);
    g.add(wm);
  }
  return { group: g, topY: topY };
}
function buildCapitalFar(c, site, tier, style, rng){
  var pal = STYLES[style];
  var R = site.R;
  var b = new GeoBatch();
  var accent = c.color || '#b0803a';
  b.cyl(0, 0.09, 0, R * 1.02, 0.18, pal.plaza, true);
  b.cyl(0, 0.55, 0, R * 0.99, 0.8, pal.wall2, true);
  var bw = 2.3 + tier * 0.55, bh = 1.6 + tier * 0.8;
  b.box(0, 0.3 + bh / 2, 0, bw, bh, bw, 0, pal.wall);
  if (style === 'desert') b.dome(0, 0.3 + bh, 0, bw * 0.3, pal.roof2);
  else if (style === 'snow') b.prism(0, 0.3 + bh, 0, bw * 1.1, bh * 0.5, bw * 1.05, pal.roof2, 0);
  else if (style === 'mountain') b.pyramid(0, 0.3 + bh + 0.3, 0, bw * 0.7, 1.0, bw * 0.7, pal.roof, 0);
  else b.dome(0, 0.3 + bh, 0, bw * 0.32, pal.roof2);
  b.cone(0, 0.3 + bh + 1.15, 0, 0.28, 1.1, accent, 0);
  var blocks = 7 + tier * 3;
  for (var i = 0; i < blocks; i++){
    var a = rng() * Math.PI * 2, rr3 = R * (0.35 + rng() * 0.5);
    var h3 = 0.7 + rng() * (0.8 + tier * 0.3);
    var w3 = 0.9 + rng() * 1.0;
    b.box(Math.cos(a) * rr3, 0.2 + h3 / 2, Math.sin(a) * rr3, w3, h3, w3, rng() * 3, rng() < 0.3 ? pal.wall2 : pal.wall);
    b.pyramid(Math.cos(a) * rr3, 0.2 + h3 + 0.22, Math.sin(a) * rr3, w3 * 1.1, 0.45, w3 * 1.1, pal.roof, rng() * 3);
  }
  var g = new THREE.Group();
  g.add(b.build(MAT.vc));
  return g;
}
function buildBaseCamp(c, site, rng){
  var b = new GeoBatch();
  var R = site.R * 0.62;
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
  var g = new THREE.Group();
  g.add(b.build(MAT.vc));
  return { group: g, topY: 2.6 };
}
function citySites(pts){
  return pts.map(function(c){
    var w = WT.gameToWorld(c.position.x, c.position.y);
    var tier = WT.capitalTier(c);
    var R = c.isBase ? WT.capitalRadius(tier) * 0.62 : WT.capitalRadius(tier);
    var env = WT.field.sample(w.x, w.z);
    var hs = Math.max(env.y, 3.6);
    if (env.y < 0.35) hs = 5.2;
    return { c: c, gx: w.x, gz: w.z, tier: tier, R: R, hs: hs, env: env,
      id: c.me ? 'me' : c.id };
  });
}
function buildCapitals(v, sites, opts){
  if (v.capitalGroup){ v.scene.remove(v.capitalGroup); disposeGroup(v.capitalGroup); }
  var group = new THREE.Group();
  v.cityPos = {}; v.citySites = {}; v.cityProxies = []; v._pulseRings = [];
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
      lod2.addLevel(far, 92);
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
    /* label */
    var label = labelSprite(c, !!c.isBase);
    label.position.set(site.gx, gy + topY + 4.6, site.gz);
    group.add(label);
    /* selected gold ring */
    if (opts && String(opts.selectedId) === String(site.id)){
      var ring = new THREE.Mesh(new THREE.TorusGeometry(site.R * 1.18, 0.16, 8, 48), MAT.gold);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(site.gx, gy + 0.35, site.gz);
      group.add(ring);
      v._pulseRings.push(ring);
    }
    /* ground shadow blob (cheap AO under the capital) */
    var blob = new THREE.Mesh(new THREE.CircleGeometry(site.R * 1.12, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.16, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    blob.position.set(site.gx, gy + 0.06, site.gz);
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
        ptsRing.push(new THREE.Vector3(px2, (v.grid ? heightAt(v.grid, px2, pz2) : selfSite.hs) + 0.5, pz2));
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
  return g;
}
function makeMissile(){
  var g = new THREE.Group();
  var body = new THREE.Mesh(GEO.missileBody, MAT.missile);
  g.add(body);
  var tip = new THREE.Mesh(GEO.missileTip, MAT.missileTip);
  tip.position.z = 1.6;
  g.add(tip);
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
  return g;
}
function makeFlame(scale){
  var g = new THREE.Group();
  var outer = new THREE.Mesh(GEO.cone, MAT.flameOuter);
  outer.scale.set(0.8 * scale, 2.4 * scale, 0.8 * scale);
  outer.position.y = 1.1 * scale;
  g.add(outer);
  var inner = new THREE.Mesh(GEO.cone, MAT.flameInner);
  inner.scale.set(0.45 * scale, 1.5 * scale, 0.45 * scale);
  inner.position.y = 0.8 * scale;
  g.add(inner);
  g.renderOrder = 8;
  return g;
}
function arcCurve(a, b, lift){
  var mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y += Math.max(7, a.distanceTo(b) * 0.20) * (lift || 1);
  return new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone());
}
function dashedLine(curve, color, opacity){
  var pts = curve.getPoints(48);
  var geo = new THREE.BufferGeometry().setFromPoints(pts);
  var line = new THREE.Line(geo, new THREE.LineDashedMaterial({
    color: color, transparent: true, opacity: opacity, dashSize: 1.7, gapSize: 1.0 }));
  line.computeLineDistances();
  return line;
}
function groundPos(v, gx, gz, lift){
  var y = v.grid ? heightAt(v.grid, gx, gz) : 4;
  return new THREE.Vector3(gx, Math.max(y, 0.2) + (lift || 0), gz);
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
    /* persistent fire/smoke for 60s after a penetrating hit */
    if (c.recentHitAt && now - c.recentHitAt < 60000){
      var flames = [];
      for (var fi = 0; fi < 3; fi++){
        var fl = makeFlame(fi === 1 ? 1.25 : 0.95);
        var ang = fi / 3 * Math.PI * 2;
        fl.position.set(target.x + Math.cos(ang) * 1.6, target.y + 0.3, target.z + Math.sin(ang) * 1.6);
        group.add(fl); flames.push(fl);
      }
      var smokes = [];
      for (var sj2 = 0; sj2 < 9; sj2++){
        var puff = new THREE.Mesh(GEO.sphere, MAT.smoke);
        puff.scale.setScalar(1.1 + sj2 * 0.16);
        puff.position.copy(target).add(new THREE.Vector3((sj2 % 3 - 1) * 1.4, 2.5 + sj2 * 1.1, (sj2 % 2) * 1.6 - 0.8));
        group.add(puff); smokes.push(puff);
      }
      var hitAt = c.recentHitAt;
      tickers.push(function(dt, t){
        var age = (Date.now() - hitAt) / 1000;
        flames.forEach(function(f2, i2){
          var fl2 = 1 + Math.sin(t * 11 + i2 * 1.9) * 0.22;
          f2.scale.set(fl2, fl2 * (1 + Math.sin(t * 13 + i2) * 0.25), fl2);
        });
        smokes.forEach(function(pf3, i3){
          var ph = ((age * 0.9 + i3 * 1.35) % 11);
          pf3.position.y = target.y + 2.4 + ph * 1.15;
          pf3.material = MAT.smoke;
        });
      });
    }
    /* inbound attack marching on its real timeline */
    var inbound = c._liveInbound || c.inboundAttack;
    if (inbound && inbound.attackerPosition && inbound.arriveAt > now){
      var fromP = posFromGame(v, inbound.attackerPosition, 1.4);
      if (fromP){
        var mode = inbound.mode || 'combined';
        var curve = arcCurve(fromP.clone().add(new THREE.Vector3(0, 2.5, 0)),
          target.clone().add(new THREE.Vector3(0, 2.5, 0)), 1);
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
        var rcurve = arcCurve(target.clone().add(new THREE.Vector3(0, 2.5, 0)),
          homeP.clone().add(new THREE.Vector3(0, 2.5, 0)), 1);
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
          target.clone().add(new THREE.Vector3(0, 2.2, 0)), 0.8);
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
    var rc2 = arcCurve(target2.clone().add(new THREE.Vector3(0, 2.5, 0)), homeP2.clone().add(new THREE.Vector3(0, 2.5, 0)), 1);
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
function newRig(v){
  return {
    tx: 0, tz: 0, gx: 0, gz: 0, dist: 190, gd: 190,
    vx: 0, vz: 0, fly: null, dragging: false,
    homeDist: 190, touched: false,
  };
}
function rigClamp(v){
  var r = v.rig;
  r.gx = clamp(r.gx, -HALF + 14, HALF - 14);
  r.gz = clamp(r.gz, -HALF + 14, HALF - 14);
  r.gd = clamp(r.gd, 16, 430);
}
function flyTo(v, gx, gz, dist, ms){
  var r = v.rig;
  gx = clamp(gx, -HALF + 14, HALF - 14); gz = clamp(gz, -HALF + 14, HALF - 14);
  dist = clamp(dist || r.gd, 16, 430);
  r.touched = true;
  if (reduced || !ms || ms <= 0){
    r.gx = r.tx = gx; r.gz = r.tz = gz; r.gd = r.dist = dist; r.fly = null;
    return;
  }
  r.fly = { x0: r.tx, z0: r.tz, d0: r.dist, x: gx, z: gz, d: dist, t0: performance.now(), dur: ms };
}
function rigApply(v, dt){
  var r = v.rig, cam = v.camera;
  if (r.fly){
    var k = clamp01((performance.now() - r.fly.t0) / r.fly.dur);
    var e = k * k * k * (k * (k * 6 - 15) + 10);
    r.tx = lerp(r.fly.x0, r.fly.x, e);
    r.tz = lerp(r.fly.z0, r.fly.z, e);
    r.dist = lerp(r.fly.d0, r.fly.d, e) * (1 + Math.sin(Math.PI * e) * 0.18);
    r.gx = r.tx; r.gz = r.tz; r.gd = r.dist;
    if (k >= 1){ r.dist = r.fly.d; r.fly = null; }
  } else if (dt > 0){
    if (!r.dragging && (Math.abs(r.vx) > 0.4 || Math.abs(r.vz) > 0.4)){
      r.gx += r.vx * dt; r.gz += r.vz * dt;
      var decay = Math.exp(-dt * 3.4); r.vx *= decay; r.vz *= decay;
      rigClamp(v);
    }
    var s = 1 - Math.exp(-dt * 11);
    r.tx += (r.gx - r.tx) * s; r.tz += (r.gz - r.tz) * s; r.dist += (r.gd - r.dist) * s;
    if (Math.abs(r.gx - r.tx) < 0.02) r.tx = r.gx;
    if (Math.abs(r.gz - r.tz) < 0.02) r.tz = r.gz;
    if (Math.abs(r.gd - r.dist) < 0.02) r.dist = r.gd;
  }
  var gy = v.grid ? heightAt(v.grid, r.tx, r.tz) : 4;
  var f = smoothstep(18, 430, r.dist);
  var el = lerp(0.97, 0.60, f); /* steep near, shallower overview */
  var ty = Math.max(gy, 0) * 0.55 + 1.5;
  cam.position.set(r.tx, ty + r.dist * Math.sin(el), r.tz + r.dist * Math.cos(el));
  cam.lookAt(r.tx, ty, r.tz);
  cam.near = Math.max(0.4, r.dist * 0.03);
  cam.far = Math.max(1400, r.dist * 6);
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
  function groundOf(e){
    var r = v.rig;
    var gy = v.grid ? heightAt(v.grid, r.gx, r.gz) : 4;
    var out = new THREE.Vector3();
    return groundRay(v, e.clientX, e.clientY, out, Math.max(gy, 0.5)) ? out : null;
  }
  el.addEventListener('pointerdown', function(e){
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    v.rig.touched = true; v.rig.dragging = true; v.rig.fly = null;
    v.rig.vx = 0; v.rig.vz = 0;
    if (pointers.size === 1){
      downAt = performance.now(); downPos = [e.clientX, e.clientY]; moved = 0;
      lastGround = groundOf(e); lastT = e.timeStamp;
    } else moved = 99;
    try { el.setPointerCapture(e.pointerId); } catch (err){}
  });
  el.addEventListener('pointermove', function(e){
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (downPos) moved = Math.max(moved, Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]));
    var r = v.rig;
    if (pointers.size === 2){
      var ps = Array.from(pointers.values());
      var d = Math.hypot(ps[0][0] - ps[1][0], ps[0][1] - ps[1][1]);
      var mid = { clientX: (ps[0][0] + ps[1][0]) / 2, clientY: (ps[0][1] + ps[1][1]) / 2 };
      if (pinchD > 0){
        var before = groundOf(mid);
        r.gd = clamp(r.gd * pinchD / Math.max(12, d), 16, 430);
        r.dist = r.gd;
        if (before){
          var after = groundOf(mid);
          if (after){ r.gx += before.x - after.x; r.gz += before.z - after.z; r.tx = r.gx; r.tz = r.gz; }
        }
        rigClamp(v);
      }
      pinchD = d;
      return;
    }
    if (moved < 5) return;
    var cur = groundOf(e);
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
    var wasTap = pointers.size === 1 && moved < 9 && performance.now() - downAt < 650;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchD = 0;
    if (!pointers.size){
      v.rig.dragging = false;
      if (e.timeStamp - lastT > 90){ v.rig.vx = 0; v.rig.vz = 0; }
      lastGround = null;
    }
    if (wasTap) handleTap(v, e.clientX, e.clientY);
  }
  el.addEventListener('pointerup', upHandler);
  el.addEventListener('pointercancel', upHandler);
  el.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  el.addEventListener('wheel', function(e){
    e.preventDefault();
    var r = v.rig;
    r.touched = true; r.fly = null;
    var before = groundOf(e);
    var old = r.gd;
    r.gd = clamp(old * Math.exp(clamp(e.deltaY, -240, 240) * 0.0013), 16, 430);
    if (before){
      var k = r.gd / old;
      r.gx = before.x + (r.gx - before.x) * k;
      r.gz = before.z + (r.gz - before.z) * k;
      rigClamp(v);
    }
  }, { passive: false });
  v._bindCamCleanup = function(){};
}
function handleTap(v, clientX, clientY){
  var rect = v.renderer.domElement.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  v._ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  v._ray.setFromCamera(v._ndc, v.camera);
  /* Pick mode (relocate) wins over city proxies, exactly as on the old
     globe: tapping anywhere chooses that terrain point. */
  if (v.pickMode){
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
        if (sp) flyTo(v, sp.x, sp.z, Math.max(48, Math.min(v.rig.dist, 110)), 650);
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
  if (v.pickMode){
    v.pickMode = false;
    if (v.onPickPoint){
      var ll = WT.gameToLatLon(g.x, g.y);
      v.onPickPoint(g.x, g.y, ll.lat, ll.lon);
    }
    return;
  }
  if (v.onEmptyPoint) v.onEmptyPoint(g.x, g.y, clientX, clientY);
}

/* ---------------- tap highlight (migrated from the globe) ---------------- */
function showHighlight(v, x, y){
  var w = WT.gameToWorld(clamp(x, 0, 10000), clamp(y, 0, 10000));
  var gy = v.grid ? heightAt(v.grid, w.x, w.z) : 4;
  if (v.highlightGroup){ v.scene.remove(v.highlightGroup); disposeGroup(v.highlightGroup); }
  var group = new THREE.Group();
  var glow = new THREE.Mesh(new THREE.CircleGeometry(5.2, 36),
    new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.rotation.x = -Math.PI / 2;
  glow.position.set(w.x, gy + 0.45, w.z);
  glow.renderOrder = 7;
  group.add(glow);
  var ring = new THREE.Mesh(new THREE.TorusGeometry(3.9, 0.22, 8, 48),
    new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.95 }));
  ring.rotation.x = Math.PI / 2;
  ring.position.set(w.x, gy + 0.55, w.z);
  ring.renderOrder = 8;
  group.add(ring);
  var beam = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.42, 9, 10),
    new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  beam.position.set(w.x, gy + 4.8, w.z);
  beam.renderOrder = 8;
  group.add(beam);
  v.scene.add(group);
  v.highlightGroup = group;
  v.tapHighlight = { x: x, y: y };
  v._highlightBorn = performance.now();
  v._highlightParts = [ring, glow, beam];
}

/* ---------------- mapEffect (migrated attack scene, flat world) ---------------- */
function effectBoom(pos, scale){
  var b = new THREE.Mesh(GEO.sphere, MAT.boom.clone());
  b.material.userData.shared = false;
  b.position.copy(pos);
  b.scale.setScalar(0.4);
  b.renderOrder = 9;
  b.userData.scale = scale || 3;
  return b;
}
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
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));
  var toTop = to.clone().add(new THREE.Vector3(0, 2.2, 0));
  var fromTop = from.clone().add(new THREE.Vector3(0, 2.5, 0));
  /* camera frames attacker + target */
  var mid = from.clone().add(to).multiplyScalar(0.5);
  var distBetween = from.distanceTo(to);
  flyTo(view, mid.x, mid.z, clamp(distBetween * 0.78, 52, 235), 850);
  view._attackUntil = Date.now() + 14000;
  var strongDefense = (opts.defensePct || 0) > 0.35;
  var noFire = opts.fire === false;
  var curve = arcCurve(fromTop, toTop, 1.15);
  var trail = dashedLine(curve, opts.incoming ? 0xff2222 : 0xffd97a, 0.95);
  group.add(trail);
  var missiles = [], jets = [], tanks = [], booms = [], flashes = [], interceptors = [];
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
  var flames = [];
  if (!noFire){
    for (i = 0; i < (strongDefense ? 3 : 6); i++){
      var fl3 = makeFlame(strongDefense ? 0.8 : 1.15);
      var fa = i / 6 * Math.PI * 2 + i;
      fl3.position.set(to.x + Math.cos(fa) * 1.8, to.y + 0.3, to.z + Math.sin(fa) * 1.8);
      fl3.visible = false;
      group.add(fl3); flames.push(fl3);
    }
  }
  var dirTo = to.clone().sub(from).setY(0).normalize();
  if (dirTo.lengthSq() < 0.01) dirTo.set(1, 0, 0);
  var flankPos = to.clone().add(dirTo.clone().multiplyScalar(-14));
  flankPos.y = view.grid ? Math.max(heightAt(view.grid, flankPos.x, flankPos.z), 0.3) : to.y;
  var born = performance.now();
  var launchSnd = false, hitSnd = false;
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
      }
      if (lt >= dur && lt < dur + 0.5){
        if (!mo.userData.boomed){
          mo.userData.boomed = true;
          var bk = effectBoom(toTop, strongDefense ? 2.2 : 3.4);
          bk.userData.t0 = el;
          group.add(bk); booms.push(bk);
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
      }
    });
    /* jets sweep in, orbit the target bombing, then head home */
    jets.forEach(function(jj, ji){
      var lt3 = el - 0.5 - ji * 0.4;
      var orbitR = 7 + ji * 1.8;
      var orbitC = to.clone().add(new THREE.Vector3(0, 5.5 + ji, 0));
      var pos = null;
      if (lt3 >= 0 && lt3 < 1.8){
        var u3 = lt3 / 1.8;
        pos = fromTop.clone().lerp(orbitC.clone().add(new THREE.Vector3(orbitR, 0, 0)), u3 * u3);
      } else if (lt3 >= 1.8 && lt3 < 5.4){
        var oa = (lt3 - 1.8) * (0.75 + ji * 0.08) + ji * 2.1;
        pos = orbitC.clone().add(new THREE.Vector3(Math.cos(oa) * orbitR, Math.sin(oa * 2.1) * 0.7, Math.sin(oa) * orbitR));
        if ((lt3 % 0.9) < 0.06 && !jj.userData['bomb' + Math.floor(lt3)]){
          jj.userData['bomb' + Math.floor(lt3)] = true;
          var bb = effectBoom(toTop.clone().add(new THREE.Vector3((ji - 1) * 2.2, -1, (ji % 2) * 2 - 1)), 1.7);
          bb.userData.t0 = el;
          group.add(bb); booms.push(bb);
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
      gp.x += (ti - 1) * 1.6 * Math.sin(adv * Math.PI);
      gp.z += (ti - 1) * 1.1;
      tk2.position.copy(gp);
      var targetDir = lt4 < 7.4 ? to : flankPos;
      tk2.rotation.y = Math.atan2(targetDir.x - gp.x, targetDir.z - gp.z);
      if (lt4 > 3.6 && lt4 < 7.4 && (lt4 % 0.55) < 0.07){
        if (!tk2.userData['shot' + Math.floor(lt4 * 2)]){
          tk2.userData['shot' + Math.floor(lt4 * 2)] = true;
          var fb = effectBoom(toTop.clone().add(new THREE.Vector3((ti - 1) * 2.4, -0.6, ti * 1.4 - 1.4)), 1.5);
          fb.userData.t0 = el;
          group.add(fb); booms.push(fb);
        }
      }
    });
    /* explosion spheres expand + fade */
    for (var bi = booms.length - 1; bi >= 0; bi--){
      var bk2 = booms[bi];
      var bt = el - (bk2.userData.t0 || 0);
      var sc3 = bk2.userData.scale || 3;
      if (bt < 0 || bt > 0.55){ bk2.visible = false; continue; }
      bk2.visible = true;
      bk2.scale.setScalar(0.5 + bt * sc3 * 2.4);
      bk2.material.opacity = 0.92 * (1 - bt / 0.55);
    }
    /* impact flames after the first hit, persistent handled by attack layer */
    var showFlames = !noFire && el > 1.4;
    flames.forEach(function(f4, fi2){
      f4.visible = showFlames;
      if (showFlames){
        var fl4 = 1 + Math.sin(t * 12 + fi2 * 1.7) * 0.25;
        f4.scale.set(fl4, fl4 * (1 + Math.sin(t * 15 + fi2) * 0.3), fl4);
      }
    });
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
function mountMap(el, pts, px, py, opts){
  opts = opts || {};
  if (!pts || !pts.length) return false;
  try {
    if (!view || view.el !== el){
      if (view) stopView(view);
      var holder = document.createElement('div');
      holder.style.cssText = 'position:absolute;inset:0;z-index:0;background:#0a2242';
      el.prepend(holder);
      var renderer = createRenderer(holder);
      var scene = new THREE.Scene();
      scene.background = new THREE.Color(0x87bfe8);
      scene.fog = new THREE.Fog(0xa9d2f0, 280, 980);
      var camera = new THREE.PerspectiveCamera(46, 1, 0.5, 1600);
      scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x5a6b4a, 0.95));
      var sun = new THREE.DirectionalLight(0xfff2d8, 1.75);
      sun.position.set(180, 260, 120);
      scene.add(sun);
      var clouds = new THREE.Group();
      var cloudRng = mulberry(4242);
      for (var ci2 = 0; ci2 < 12; ci2++){
        var cm = new THREE.Mesh(GEO.sphere, new THREE.MeshLambertMaterial({
          color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }));
        cm.scale.set(26 + cloudRng() * 30, 4.5 + cloudRng() * 3, 12 + cloudRng() * 10);
        cm.position.set((cloudRng() - 0.5) * 560, 78 + cloudRng() * 26, (cloudRng() - 0.5) * 560);
        cm.renderOrder = 4;
        clouds.add(cm);
      }
      scene.add(clouds);
      view = {
        el: el, holder: holder, renderer: renderer, scene: scene, camera: camera,
        clouds: clouds, effects: [], cityFireUntil: {}, sig: '', _terrainKey: '',
        cityPos: {}, cityProxies: [], terrainMeshes: [], _pulseRings: [],
        onSelect: null, onOwn: null, onPickPoint: null, onEmptyPoint: null,
        pickMode: false, tapHighlight: null,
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
      view.rig.homeDist = aspect < 0.75 ? 255 : 185;
      if (self){
        view.rig.tx = view.rig.gx = self.gx;
        view.rig.tz = view.rig.gz = self.gz;
      }
      view.rig.dist = view.rig.gd = view.rig.homeDist;
      view._home = { x: view.rig.gx, z: view.rig.gz, dist: view.rig.homeDist };
    } else if (!view._home){
      var self2 = sites.filter(function(s){ return s.c.me; })[0];
      if (self2) view._home = { x: self2.gx, z: self2.gz, dist: view.rig.homeDist || 190 };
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
      var t = now / 1000;
      /* water drift */
      if (waterTexture._t) waterTexture._t.offset.set((t * 0.004) % 1, (t * 0.0026) % 1);
      /* clouds drift */
      if (v.clouds){
        v.clouds.children.forEach(function(cm, i){
          cm.position.x += dt * (1.1 + (i % 4) * 0.25);
          if (cm.position.x > 320) cm.position.x = -320;
        });
      }
      /* capital pulses */
      if (v._pulseRings) v._pulseRings.forEach(function(rg3){
        var ps = 1 + Math.sin(t * 3.2) * 0.05;
        rg3.scale.set(ps, ps, 1);
      });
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
    if (!view || !view._home) return false;
    flyTo(view, view._home.x, view._home.z, view._home.dist, 800);
    return true;
  },
  focusSelf: function(){
    if (!view || !view.cityPos || !view.cityPos.me) return false;
    flyTo(view, view.cityPos.me.x, view.cityPos.me.z, 150, 900);
    return true;
  },
  focusPoint: function(x, y){
    if (!view) return false;
    var w = WT.gameToWorld(clamp(x, 0, 10000), clamp(y, 0, 10000));
    var d = clamp(view.rig.dist * 0.65, 58, 135);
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
  getWorldStats: function(){
    if (!view) return null;
    return { version: 'external-world-1', quality: qualityLevel(), fps: view._fps || 0,
      trees: view._stats.trees, rocks: view._stats.rocks, bushes: view._stats.bushes,
      chunks: view._stats.chunks, cities: view._stats.cities,
      effects: view.effects.length, terrainKey: view._terrainKey.slice(0, 40) };
  },
  _viewForTest: function(){ return view; },
};
})();
