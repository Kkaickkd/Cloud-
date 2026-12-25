/* البقاء للأقوى — External World terrain fields (pure, deterministic).
   Seeded value-noise / fBm / ridged fBm with domain warping producing
   elevation, moisture and temperature fields, then a biome classification.
   No THREE / DOM dependency: also loadable in Node for tests
   (tools/world/test-terrain.mjs). The internal player city does not use
   this module at all. */
(function (global) {
'use strict';
var GAME_W = 10000, GAME_H = 10000;
var WORLD_UNITS = 2400, HALF = WORLD_UNITS / 2; /* vast continent: server coords 0..10000 map onto +-1200 world units */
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
/* Mountain massifs (world units on the 2400-wide continent): ten widely
   spaced clusters. Each is ONE great range — a high core (radius ~130-165)
   with foothills fading out by ~300 — surrounded by hundreds of units of
   open country before the next massif: the "one big mountain, a very long
   plain, the next mountain" pattern, repeated across the continent. */
var CLUSTERS = [
  { x: -720, z: -320, core: 150, outer: 315, amp: 1.00, seed: 11 },  /* NW great range */
  { x: -140, z: -790, core: 145, outer: 300, amp: 0.95, seed: 23 },  /* north range */
  { x: 540,  z: -690, core: 165, outer: 335, amp: 1.05, seed: 37 },  /* NE great range */
  { x: 880,  z: -90,  core: 150, outer: 315, amp: 1.00, seed: 41 },  /* east range */
  { x: 430,  z: 390,  core: 130, outer: 275, amp: 0.90, seed: 53 },  /* central-east range */
  { x: 890,  z: 630,  core: 145, outer: 300, amp: 0.95, seed: 67 },  /* SE range */
  { x: 90,   z: 830,  core: 135, outer: 285, amp: 0.92, seed: 71 },  /* south range */
  { x: -560, z: 560,  core: 125, outer: 265, amp: 0.85, seed: 83 },  /* SW desert range */
  { x: -950, z: 180,  core: 140, outer: 295, amp: 0.95, seed: 97 },  /* west coastal range */
  { x: -70,  z: -40,  core: 95,  outer: 205, amp: 0.72, seed: 103 }, /* central highland */
];
var RIVERS = [
  [[-600,-100],[-260,72],[32,136],[288,232],[580,376],[928,488],[1200,568]],
  [[-800,-500],[-500,-608],[-208,-568],[-88,-848],[-136,-1200]],
  [[728,-488],[648,-128],[768,232],[848,608],[928,1200]],
  [[-856,472],[-688,632],[-568,792],[-488,1032],[-448,1200]],
  [[-48,-968],[8,-608],[64,-248],[24,152],[-64,552],[-24,952],[40,1200]],
  [[430,390],[385,545],[325,665],[300,700],[355,865],[330,1060],[350,1200]],
];
var LAKES = [
  { x: 384,  z: 224,  r: 156, d: 0.52 },  /* central green lake */
  { x: -168, z: -608, r: 120, d: 0.44 },  /* northern (freezes) lake */
  { x: -608, z: 688,  r: 102, d: 0.46 },  /* desert oasis lake */
  { x: 712,  z: -352, r: 132, d: 0.42 },  /* eastern lake */
  { x: 300,  z: 700,  r: 126, d: 0.40 },  /* southern lake */
];
function createField(seed){
  seed = (seed == null ? DEFAULT_SEED : seed) | 0;
  /* river bounding boxes (+wet band) keep sampling cheap on the huge world */
  var riverBoxes = RIVERS.map(function(line){
    var mnx = 1e9, mnz = 1e9, mxx = -1e9, mxz = -1e9;
    line.forEach(function(p){
      if (p[0] < mnx) mnx = p[0]; if (p[0] > mxx) mxx = p[0];
      if (p[1] < mnz) mnz = p[1]; if (p[1] > mxz) mxz = p[1];
    });
    return { line: line, mnx: mnx - 200, mnz: mnz - 200, mxx: mxx + 200, mxz: mxz + 200 };
  });
  function warp(x, z){
    var qx = fbm(x * 0.006 + 40, z * 0.006 + 40, 3, seed + 5);
    var qy = fbm(x * 0.006 + 90, z * 0.006 + 90, 3, seed + 9);
    return [x + (qx - 0.5) * 205, z + (qy - 0.5) * 205];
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
    for (var s = 0; s < CLUSTERS.length; s++){
      var cl = CLUSTERS[s];
      var cdx = gx - cl.x, cdz = gz - cl.z;
      if (cdx * cdx + cdz * cdz > cl.outer * cl.outer) continue;
      /* three sub-peaks per massif give an irregular, natural silhouette */
      var mass = 0;
      for (var b = 0; b < 3; b++){
        var bang = cl.seed * 1.37 + b * 2.11;
        var brad = b === 0 ? 0 : cl.core * (0.38 + 0.16 * b);
        var bpx = cl.x + Math.cos(bang) * brad, bpz = cl.z + Math.sin(bang) * brad;
        var sig = cl.core * (b === 0 ? 0.95 : 0.72);
        var ddx = gx - bpx, ddz = gz - bpz;
        var wgt = b === 0 ? 1.0 : 0.82 - b * 0.12;
        mass += wgt * Math.exp(-(ddx * ddx + ddz * ddz) / (sig * sig));
      }
      var prof = Math.pow(clamp01(mass), 1.25);
      var ridge = clamp01(0.62 * ridgedFbm(wx * 0.0085 + cl.seed, wz * 0.0085, 4, seed + 1000 + cl.seed)
        + 0.38 * ridgedFbm(wx * 0.021, wz * 0.021, 3, seed + 3000 + cl.seed * 3));
      var mv = prof * cl.amp * (0.34 + 0.88 * ridge);
      if (mv > mountain) mountain = mv;
    }
    mountain = clamp01(mountain);
    var e = -0.40 + landMask * (0.98 + (base - 0.48) * 0.60 + hills + (detail - 0.5) * 0.10 + mountain * 0.92);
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
    for (var ri = 0; ri < riverBoxes.length; ri++){
      var rb = riverBoxes[ri];
      if (gx < rb.mnx || gx > rb.mxx || gz < rb.mnz || gz > rb.mxz) continue;
      var rd2 = distToPolyline(gx, gz, rb.line);
      if (rd2 < riverDist) riverDist = rd2;
    }
    var riverWet = Math.exp(-Math.pow(riverDist / 55, 2));
    e -= 0.17 * Math.exp(-Math.pow(riverDist / 38, 2)) * landMask;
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
  return { seed: seed, sample: sample, clusters: CLUSTERS, rivers: RIVERS, lakes: LAKES };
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
function capitalRadius(tier){ return (5.6 + clamp(tier, 0, 5) * 1.15) * 1.5; } /* x1.5: cities keep a readable presence on the 4x-bigger continent */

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
  CLUSTERS: CLUSTERS, RIVERS: RIVERS, LAKES: LAKES,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.WorldTerrain = api;
})(typeof self !== 'undefined' ? self : this);
