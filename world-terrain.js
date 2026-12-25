/* البقاء للأقوى — External World terrain fields (pure, deterministic).
   Seeded value-noise / fBm / ridged fBm with domain warping producing
   elevation, moisture and temperature fields, then a biome classification.
   No THREE / DOM dependency: also loadable in Node for tests
   (tools/world/test-terrain.mjs). The internal player city does not use
   this module at all. */
(function (global) {
'use strict';
var GAME_W = 10000, GAME_H = 10000;
var WORLD_UNITS = 432000, HALF = WORLD_UNITS / 2; /* continent x15 over the current (28800) world, same organised map similarity-scaled: server coords 0..10000 map onto +-216000 */
var SEA_E = 0.32, HEIGHT_SCALE = 2400; /* relief x20 over the x4 peaks (user): elevation-space geography identical, every height x20 -> peaks ~78000 */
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
  { x: -129600, z: -57600, core: 27000, outer: 56700, amp: 1.00, seed: 11 },  /* NW great range */
  { x: -25200,  z: -142200, core: 26100, outer: 54000, amp: 0.95, seed: 23 },  /* north range */
  { x: 97200,  z: -124200, core: 29700, outer: 60300, amp: 1.05, seed: 37 },  /* NE great range */
  { x: 158400,  z: -16200,  core: 27000, outer: 56700, amp: 1.00, seed: 41 },  /* east range */
  { x: 77400,  z: 70200,  core: 23400, outer: 49500, amp: 0.90, seed: 53 },  /* central-east range */
  { x: 160200,  z: 113400,  core: 26100, outer: 54000, amp: 0.95, seed: 67 },  /* SE range */
  { x: 16200,   z: 149400,  core: 24300, outer: 51300, amp: 0.92, seed: 71 },  /* south range */
  { x: -100800, z: 100800,  core: 22500, outer: 47700, amp: 0.85, seed: 83 },  /* SW desert range */
  { x: -171000, z: 32400,   core: 25200, outer: 53100, amp: 0.95, seed: 97 },  /* west coastal range */
  { x: -12600,  z: -7200,  core: 17100, outer: 36900,  amp: 0.72, seed: 1545 }, /* central highland */
];
var RIVERS = []; /* no rivers (user-confirmed): inland water is lakes only; the sea is outside the continent */
var LAKES = [
  { x: 69120,  z: 40320,   r: 28080, d: 0.95 },  /* central green lake */
  { x: -30240,  z: -109440, r: 21600, d: 2.20 },  /* northern (freezes) lake — deepened: x4 peaks raised its basin floor */
  { x: -109440, z: 123840,  r: 18360, d: 3.40 },  /* desert oasis lake (deep: sits on high ground, raised again by the x4 foothills) */
  { x: 128160,  z: -63360, r: 23760, d: 0.78 },  /* eastern lake */
  { x: 54000,  z: 126000,  r: 22680, d: 0.74 },  /* southern lake */
]; /* deepened for the raised interior floor so basins still hold water */
function createField(seed){
  seed = (seed == null ? DEFAULT_SEED : seed) | 0;
  function warp(x, z){
    var qx = fbm(x * 0.000033333 + 40, z * 0.000033333 + 40, 3, seed + 5);
    var qy = fbm(x * 0.000033333 + 90, z * 0.000033333 + 90, 3, seed + 9);
    return [x + (qx - 0.5) * 36900, z + (qy - 0.5) * 36900]; /* warp reach x15 with the land */
  }
  function sample(gx, gz){
    var nx = gx / HALF, nz = gz / HALF;
    var w = warp(gx, gz), wx = w[0], wz = w[1];
    /* Rounded-square continent mask with a noise-wobbled coastline */
    var rr = Math.pow(Math.pow(Math.abs(nx), 2.6) + Math.pow(Math.abs(nz), 2.6), 1 / 2.6);
    rr += (fbm(wx * 0.00002778, wz * 0.00002778, 3, seed + 11) - 0.5) * 0.20;
    var landMask = smoothstep(1.10, 0.72, rr); /* tight coast: the interior is always full land */
    var base = fbm(wx * 0.000058333, wz * 0.000058333, 5, seed);
    var detail = fbm(wx * 0.00025555, wz * 0.00025555, 3, seed + 17);
    var hills = fbm(wx * 0.000166667, wz * 0.000166667, 4, seed + 19) * 0.13;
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
        var sig = cl.core * (b === 0 ? 0.82 : 0.60);
        var ddx = gx - bpx, ddz = gz - bpz;
        var wgt = b === 0 ? 1.0 : 0.82 - b * 0.12;
        mass += wgt * Math.exp(-(ddx * ddx + ddz * ddz) / (sig * sig));
      }
      var prof = Math.pow(clamp01(mass), 1.5);
      var ridge = clamp01(0.62 * ridgedFbm(wx * 0.000047222 + cl.seed, wz * 0.000047222, 4, seed + 1000 + cl.seed)
        + 0.38 * ridgedFbm(wx * 0.000116667, wz * 0.000116667, 3, seed + 3000 + cl.seed * 3));
      var mv = prof * cl.amp * (0.20 + 1.25 * Math.pow(ridge, 1.7));
      if (mv > mountain) mountain = mv;
    }
    mountain = clamp01(mountain);
    var e = -0.40 + landMask * (1.10 + (base - 0.48) * 0.52 + hills + (detail - 0.5) * 0.10 + mountain * 32.0); /* raised floor: interior never dips to sea — water inside is lakes only; mountain term x20 (x4 again, user) for ~4000-unit peaks */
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
    var riverDist = Infinity, riverWet = 0; /* no rivers: fields kept for API compatibility, always dry */
    /* Moisture: wet east & centre, dry south-west desert belt, wetter near
       water, drier on high ridges. */
    var moistF = fbm(wx * 0.000188889, wz * 0.000188889 + 60, 4, seed + 31);
    var dryWest = smoothstep(0.30, -0.85, nx) * smoothstep(-0.80, 0.45, nz);
    var moisture = clamp01(0.16 + moistF * 0.88 - dryWest * 0.55
      + smoothstep(-0.2, 0.85, nx) * 0.16 + lakeInf * 0.22
      - mountain * 0.10 + (1 - landMask) * 0.15);
    /* Temperature: warm at the equator band, cold toward the north pole
       (the south stays temperate longer) and with altitude; gentle
       large-scale variation. */
    /* Grove field: where the woods stand. Low-frequency patches — inside a
       grove the forest is dense, outside it the land stays clear meadow. */
    var grove = fbm(wx * 0.0000244447 + 310, wz * 0.0000244447 + 310, 3, seed + 777);
    var tempF = fbm(wx * 0.000133333, wz * 0.000133333 + 140, 3, seed + 37);
    var latCool = nz < 0 ? -nz * 1.06 : nz * 0.50;
    var temp = clamp01(1.09 - latCool - clamp01(Math.max(0, e - SEA_E) / 6.5) * 0.38 + (tempF - 0.5) * 0.20);
    /* Hard biome separation (user-confirmed): desert ONLY in the south-west
       belt, snow/tundra ONLY in the north. Zone locks are applied to the
       fields themselves, so vertex colour, classification and vegetation
       can never disagree or speckle sand/frost into green country. */
    var wnx = wx / HALF, wnz = wz / HALF;
    var desertZone = smoothstep(0.10, -0.55, wnx) * smoothstep(-0.15, 0.35, wnz);
    if (desertZone > 0.01){
      moisture = lerp(moisture, Math.min(moisture, 0.15), desertZone);
      temp = lerp(temp, Math.max(temp, 0.74), desertZone);
    }
    moisture = lerp(moisture, Math.max(moisture, 0.40), (1 - desertZone) * 0.92);
    var snowZone = smoothstep(0.05, -0.45, wnz);
    temp = lerp(temp, Math.min(temp, 0.20), snowZone);
    var southLock = smoothstep(-0.45, 0.05, wnz);
    temp = lerp(temp, Math.max(temp, 0.46), southLock);
    return {
      gx: gx, gz: gz, nx: nx, nz: nz, e: e, y: (e - SEA_E) * HEIGHT_SCALE,
      landMask: landMask, mountain: mountain, moisture: moisture, temp: temp,
      riverDist: riverDist, riverWet: riverWet, lakeInf: lakeInf, lakeDistN: lakeDistN, grove: grove,
      base: base, detail: detail,
    };
  }
  return { seed: seed, sample: sample, clusters: CLUSTERS, rivers: RIVERS, lakes: LAKES };
}
var defaultField = createField(DEFAULT_SEED);
function classifyBiome(env){
  if (!env) return 'ocean';
  var y = env.y;
  if (y < 7){ /* waterline x20 with HEIGHT_SCALE */
    if (env.temp < 0.30 && env.lakeInf > 0.35) return 'frozenLake';
    if (env.temp < 0.22) return 'frozenSea';
    return 'ocean';
  }
  if (env.temp < 0.30) return 'snow';
  if (y > 41600 || env.mountain > 0.52) return env.temp < 0.34 ? 'snow' : 'mountain'; /* snowline x4 with the peaks */
  if (env.mountain > 0.34) return 'mountain';
  if (y < 34 && env.temp > 0.38) return 'beach';
  if (env.temp > 0.50 && env.moisture < 0.30){
    return env.mountain > 0.16 || y > 18400 ? 'rockyDesert' : 'desert';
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
function capitalRadius(tier){ return (5.6 + clamp(tier, 0, 5) * 1.15) * 972; } /* x972: capitals x15 with the land (363..11025) */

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
