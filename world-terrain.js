/* البقاء للأقوى — External World terrain fields (pure, deterministic).
   Seeded value-noise / fBm / ridged fBm with domain warping producing
   elevation, moisture and temperature fields, then a biome classification.
   No THREE / DOM dependency: also loadable in Node for tests
   (tools/world/test-terrain.mjs). The internal player city does not use
   this module at all. */
(function (global) {
'use strict';
var GAME_W = 10000, GAME_H = 10000;
var WORLD_UNITS = 600, HALF = WORLD_UNITS / 2;
var SEA_E = 0.32, HEIGHT_SCALE = 46;
var DEFAULT_SEED = 20251225;

function clamp01(x){ return x < 0 ? 0 : x > 1 ? 1 : x; }
function clamp(x,a,b){ return x < a ? a : x > b ? b : x; }
function lerp(a,b,t){ return a + (b - a) * t; }
function smoothstep(a,b,x){
  var t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t);
}
/* Deterministic integer lattice hash -> [0,1) */
function hashInt(x, y, seed){
  var h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x, y, seed){
  var ix = Math.floor(x), iy = Math.floor(y);
  var fx = x - ix, fy = y - iy;
  var ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  var a = hashInt(ix, iy, seed), b = hashInt(ix + 1, iy, seed);
  var c = hashInt(ix, iy + 1, seed), d = hashInt(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}
function fbm(x, y, octaves, seed, lacunarity, gain){
  lacunarity = lacunarity || 2.02; gain = gain || 0.5;
  var sum = 0, amp = 0.5, norm = 0, fx = x, fy = y;
  for (var i = 0; i < octaves; i++){
    sum += amp * valueNoise(fx, fy, seed + i * 101);
    norm += amp; fx *= lacunarity; fy *= lacunarity; amp *= gain;
  }
  return norm ? sum / norm : 0;
}
function ridgedFbm(x, y, octaves, seed){
  var sum = 0, amp = 0.5, norm = 0, fx = x, fy = y;
  for (var i = 0; i < octaves; i++){
    var n = 1 - Math.abs(valueNoise(fx, fy, seed + i * 57) * 2 - 1); /* crest at noise=0.5 */
    n = n * n;
    sum += amp * n; norm += amp; fx *= 2.11; fy *= 2.11; amp *= 0.52;
  }
  return norm ? sum / norm : 0;
}
function distToSegment(px, pz, ax, az, bx, bz){
  var vx = bx - ax, vz = bz - az, wx = px - ax, wz = pz - az;
  var len2 = vx * vx + vz * vz;
  var t = len2 ? clamp01((wx * vx + wz * vz) / len2) : 0;
  var dx = wx - vx * t, dz = wz - vz * t;
  return Math.sqrt(dx * dx + dz * dz);
}
function distToPolyline(px, pz, line){
  var best = Infinity;
  for (var i = 0; i < line.length - 1; i++)
    best = Math.min(best, distToSegment(px, pz, line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]));
  return best;
}
/* Mountain spines (world units): a main NW->S range in the west-centre and a
   lower eastern range. Rivers run downhill from the ranges to lakes/sea. */
var SPINES = [
  { line: [[-300,-175],[-195,-65],[-95,65],[25,205],[85,300]], width: 95, amp: 1.0 },
  { line: [[125,-300],[175,-175],[225,-45],[262,120]], width: 68, amp: 0.55 },
];
var RIVERS = [
  [[-150,-25],[-65,18],[8,34],[72,58],[145,94],[232,122],[300,142]],
  [[-200,-125],[-125,-152],[-52,-142],[-22,-212],[-34,-300]],
  [[182,-122],[162,-32],[192,58],[212,152],[232,300]],
  [[-214,118],[-172,158],[-142,198],[-122,258],[-112,300]],
  [[-12,-242],[2,-152],[16,-62],[6,38],[-16,138],[-6,238],[10,300]],
];
var LAKES = [
  { x: 96,  z: 56,   r: 52, d: 0.52 },  /* central green lake */
  { x: -42, z: -152, r: 40, d: 0.44 },  /* northern (freezes) lake */
  { x: -152, z: 172, r: 34, d: 0.46 },  /* desert oasis lake */
  { x: 178, z: -88,  r: 44, d: 0.42 },  /* eastern lake */
  { x: 22,  z: 196,  r: 42, d: 0.38 },  /* southern lake */
];
function createField(seed){
  seed = (seed == null ? DEFAULT_SEED : seed) | 0;
  function warp(x, z){
    var qx = fbm(x * 0.006 + 40, z * 0.006 + 40, 3, seed + 5);
    var qy = fbm(x * 0.006 + 90, z * 0.006 + 90, 3, seed + 9);
    return [x + (qx - 0.5) * 95, z + (qy - 0.5) * 95];
  }
  function sample(gx, gz){
    var nx = gx / HALF, nz = gz / HALF;
    var w = warp(gx, gz), wx = w[0], wz = w[1];
    /* Rounded-square continent mask with a noise-wobbled coastline */
    var rr = Math.pow(Math.pow(Math.abs(nx), 2.6) + Math.pow(Math.abs(nz), 2.6), 1 / 2.6);
    rr += (fbm(wx * 0.005, wz * 0.005, 3, seed + 11) - 0.5) * 0.24;
    var landMask = smoothstep(1.14, 0.76, rr);
    var base = fbm(wx * 0.0105, wz * 0.0105, 5, seed);
    var detail = fbm(wx * 0.046, wz * 0.046, 3, seed + 17);
    var hills = fbm(wx * 0.030, wz * 0.030, 4, seed + 19) * 0.13;
    var mountain = 0;
    for (var s = 0; s < SPINES.length; s++){
      var sp = SPINES[s];
      var dSpine = distToPolyline(gx, gz, sp.line);
      var amt = Math.pow(clamp01(1 - dSpine / sp.width), 1.6);
      if (amt > 0.003) mountain += amt * sp.amp * (0.30 + 0.95 * ridgedFbm(wx * 0.019, wz * 0.019, 4, seed + 23 + s * 7));
    }
    mountain = clamp01(mountain);
    var e = -0.40 + landMask * (0.98 + (base - 0.48) * 0.60 + hills + (detail - 0.5) * 0.10 + mountain * 0.95);
    e -= (1 - landMask) * 0.22;
    /* Inland lake basins */
    var lakeInf = 0, lakeDistN = Infinity;
    for (var li = 0; li < LAKES.length; li++){
      var L = LAKES[li], dx = gx - L.x, dz = gz - L.z;
      var dn = Math.sqrt(dx * dx + dz * dz) / L.r;
      lakeDistN = Math.min(lakeDistN, dn);
      var inf = Math.exp(-dn * dn * 1.6);
      lakeInf = Math.max(lakeInf, inf);
      e -= L.d * inf * landMask;
    }
    /* River valleys carved toward lakes/sea */
    var riverDist = Infinity;
    for (var ri = 0; ri < RIVERS.length; ri++) riverDist = Math.min(riverDist, distToPolyline(gx, gz, RIVERS[ri]));
    var riverWet = Math.exp(-Math.pow(riverDist / 22, 2));
    e -= 0.17 * Math.exp(-Math.pow(riverDist / 15, 2)) * landMask;
    /* Moisture: wet east & centre, dry south-west desert belt, wetter near
       water, drier on high ridges. */
    var moistF = fbm(wx * 0.0085, wz * 0.0085 + 60, 4, seed + 31);
    var dryWest = smoothstep(0.30, -0.85, nx) * smoothstep(-0.80, 0.45, nz);
    var moisture = clamp01(0.16 + moistF * 0.88 - dryWest * 0.55
      + smoothstep(-0.2, 0.85, nx) * 0.16 + riverWet * 0.28 + lakeInf * 0.22
      - mountain * 0.10 + (1 - landMask) * 0.15);
    /* Temperature: warm at the equator band, cold toward the north pole
       (the south stays temperate longer) and with altitude; gentle
       large-scale variation. */
    var tempF = fbm(wx * 0.006, wz * 0.006 + 140, 3, seed + 37);
    var latCool = nz < 0 ? -nz * 1.06 : nz * 0.50;
    var temp = clamp01(1.09 - latCool - Math.max(0, e - SEA_E) * 0.34 + (tempF - 0.5) * 0.20);
    return {
      gx: gx, gz: gz, nx: nx, nz: nz, e: e, y: (e - SEA_E) * HEIGHT_SCALE,
      landMask: landMask, mountain: mountain, moisture: moisture, temp: temp,
      riverDist: riverDist, riverWet: riverWet, lakeInf: lakeInf, lakeDistN: lakeDistN,
      base: base, detail: detail,
    };
  }
  return { seed: seed, sample: sample, spines: SPINES, rivers: RIVERS, lakes: LAKES };
}
var defaultField = createField(DEFAULT_SEED);
function classifyBiome(env){
  if (!env) return 'ocean';
  var y = env.y;
  if (y < 0.35){
    if (env.temp < 0.30 && env.lakeInf > 0.35) return 'frozenLake';
    if (env.temp < 0.22) return 'frozenSea';
    return 'ocean';
  }
  if (env.temp < 0.30) return 'snow';
  if (y > 33 || env.mountain > 0.52) return env.temp < 0.48 ? 'snow' : 'mountain';
  if (env.mountain > 0.34) return 'mountain';
  if (y < 1.7 && env.temp > 0.38) return 'beach';
  if (env.temp > 0.50 && env.moisture < 0.30){
    return env.mountain > 0.16 || y > 15 ? 'rockyDesert' : 'desert';
  }
  if (env.temp < 0.44 && env.moisture < 0.52) return 'tundra';
  if (env.moisture >= 0.52) return 'forest';
  if (env.moisture < 0.40 && env.temp > 0.42) return 'savanna';
  return 'grassland';
}
function biomeAt(gx, gz, field){
  return classifyBiome((field || defaultField).sample(gx, gz));
}
/* ---- Coordinate mapping (Stage 2 migration: server positions unchanged) ---- */
function gameToWorld(x, y){
  return { x: (clamp(x, 0, GAME_W) / GAME_W - 0.5) * WORLD_UNITS,
           z: (clamp(y, 0, GAME_H) / GAME_H - 0.5) * WORLD_UNITS };
}
function worldToGame(gx, gz){
  return {
    x: Math.round(clamp((gx / WORLD_UNITS + 0.5) * GAME_W, 0, GAME_W)),
    y: Math.round(clamp((gz / WORLD_UNITS + 0.5) * GAME_H, 0, GAME_H)),
  };
}
function gameToLatLon(x, y){
  return { lat: Math.round((90 - (y / GAME_H) * 180) * 100) / 100,
           lon: Math.round(((x / GAME_W) * 360 - 180) * 100) / 100 };
}
function latLonToGame(lat, lon){
  return { x: Math.round((lon + 180) / 360 * GAME_W), y: Math.round((90 - lat) / 180 * GAME_H) };
}
/* ---- Capital progression derived from existing nation data only ---- */
function capitalTier(c){
  c = c || {};
  var L = clamp(Math.round(c.palaceLevel || 1), 1, 30);
  var tier = L < 3 ? 0 : L < 6 ? 1 : L < 11 ? 2 : L < 16 ? 3 : L < 21 ? 4 : 5;
  if ((c.population || 0) >= 50000) tier++;          /* 'populous' achievement threshold */
  if ((c.warPowerApprox || 0) >= 25000) tier++;
  return clamp(tier, 0, 5);
}
function capitalRadius(tier){ return 5.6 + clamp(tier, 0, 5) * 1.15; }

var api = {
  GAME_W: GAME_W, GAME_H: GAME_H, WORLD_UNITS: WORLD_UNITS, HALF: HALF,
  SEA_E: SEA_E, HEIGHT_SCALE: HEIGHT_SCALE, DEFAULT_SEED: DEFAULT_SEED,
  clamp: clamp, clamp01: clamp01, lerp: lerp, smoothstep: smoothstep,
  hashInt: hashInt, valueNoise: valueNoise, fbm: fbm, ridgedFbm: ridgedFbm,
  distToSegment: distToSegment, distToPolyline: distToPolyline,
  createField: createField, sample: defaultField.sample, field: defaultField,
  classifyBiome: classifyBiome, biomeAt: biomeAt,
  gameToWorld: gameToWorld, worldToGame: worldToGame,
  gameToLatLon: gameToLatLon, latLonToGame: latLonToGame,
  capitalTier: capitalTier, capitalRadius: capitalRadius,
  SPINES: SPINES, RIVERS: RIVERS, LAKES: LAKES,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.WorldTerrain = api;
})(typeof self !== 'undefined' ? self : this);
