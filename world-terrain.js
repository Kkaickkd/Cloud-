/* البقاء للأقوى — External World terrain fields (pure, deterministic).
   Seeded value-noise / fBm / ridged fBm with domain warping producing
   elevation, moisture and temperature fields, then a biome classification.
   No THREE / DOM dependency: also loadable in Node for tests
   (tools/world/test-terrain.mjs). The internal player city does not use
   this module at all. */
(function (global) {
'use strict';
var GAME_W = 10000, GAME_H = 10000;
var WORLD_UNITS = 28800, HALF = WORLD_UNITS / 2; /* continent x3 again: server coords 0..10000 map onto +-14400 world units — the SAME organised map, scaled */
var SEA_E = 0.32, HEIGHT_SCALE = 120; /* relief inflated for genuinely tall, sharp massifs (peaks ~1000 units, x5) */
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
  { x: -8640, z: -3840, core: 1800, outer: 3780, amp: 1.00, seed: 11 },  /* NW great range */
  { x: -1680,  z: -9480, core: 1740, outer: 3600, amp: 0.95, seed: 23 },  /* north range */
  { x: 6480,  z: -8280, core: 1980, outer: 4020, amp: 1.05, seed: 37 },  /* NE great range */
  { x: 10560,  z: -1080,  core: 1800, outer: 3780, amp: 1.00, seed: 41 },  /* east range */
  { x: 5160,  z: 4680,  core: 1560, outer: 3300, amp: 0.90, seed: 53 },  /* central-east range */
  { x: 10680,  z: 7560,  core: 1740, outer: 3600, amp: 0.95, seed: 67 },  /* SE range */
  { x: 1080,   z: 9960,  core: 1620, outer: 3420, amp: 0.92, seed: 71 },  /* south range */
  { x: -6720, z: 6720,  core: 1500, outer: 3180, amp: 0.85, seed: 83 },  /* SW desert range */
  { x: -11400, z: 2160,   core: 1680, outer: 3540, amp: 0.95, seed: 97 },  /* west coastal range */
  { x: -840,  z: -480,  core: 1140, outer: 2460,  amp: 0.72, seed: 103 }, /* central highland */
];
var RIVERS = [
  [[-7200,-1200],[-3120,864],[384,1632],[3456,2784],[6960,4512],[11136,5856],[14400,6816]],
  [[-9600,-6000],[-6000,-7296],[-2496,-6816],[-1056,-10176],[-1632,-14400]],
  [[8736,-5856],[7776,-1536],[9216,2784],[10176,7296],[11136,14400]],
  [[-10272,5664],[-8256,7584],[-6816,9504],[-5856,12384],[-5376,14400]],
  [[-576,-11616],[96,-7296],[768,-2976],[288,1824],[-768,6624],[-288,11424],[480,14400]],
  [[5160,4680],[4620,6540],[3900,7980],[3600,8400],[4260,10380],[3960,12720],[4200,14400]],
];
var LAKES = [
  { x: 4608,  z: 2688,   r: 1872, d: 0.95 },  /* central green lake */
  { x: -2016,  z: -7296, r: 1440, d: 0.82 },  /* northern (freezes) lake */
  { x: -7296, z: 8256,  r: 1224, d: 1.30 },  /* desert oasis lake (deep: sits on high ground) */
  { x: 8544,  z: -4224, r: 1584, d: 0.78 },  /* eastern lake */
  { x: 3600,  z: 8400,  r: 1512, d: 0.74 },  /* southern lake */
]; /* deepened for the raised interior floor so basins still hold water */
function createField(seed){
  seed = (seed == null ? DEFAULT_SEED : seed) | 0;
  /* river bounding boxes (+wet band) keep sampling cheap on the huge world */
  var riverBoxes = RIVERS.map(function(line){
    var mnx = 1e9, mnz = 1e9, mxx = -1e9, mxz = -1e9;
    line.forEach(function(p){
      if (p[0] < mnx) mnx = p[0]; if (p[0] > mxx) mxx = p[0];
      if (p[1] < mnz) mnz = p[1]; if (p[1] > mxz) mxz = p[1];
    });
    return { line: line, mnx: mnx - 2400, mnz: mnz - 2400, mxx: mxx + 2400, mxz: mxz + 2400 };
  });
  function warp(x, z){
    var qx = fbm(x * 0.0005 + 40, z * 0.0005 + 40, 3, seed + 5);
    var qy = fbm(x * 0.0005 + 90, z * 0.0005 + 90, 3, seed + 9);
    return [x + (qx - 0.5) * 2460, z + (qy - 0.5) * 2460];
  }
  function sample(gx, gz){
    var nx = gx / HALF, nz = gz / HALF;
    var w = warp(gx, gz), wx = w[0], wz = w[1];
    /* Rounded-square continent mask with a noise-wobbled coastline */
    var rr = Math.pow(Math.pow(Math.abs(nx), 2.6) + Math.pow(Math.abs(nz), 2.6), 1 / 2.6);
    rr += (fbm(wx * 0.0004167, wz * 0.0004167, 3, seed + 11) - 0.5) * 0.20;
    var landMask = smoothstep(1.10, 0.72, rr); /* tight coast: the interior is always full land */
    var base = fbm(wx * 0.000875, wz * 0.000875, 5, seed);
    var detail = fbm(wx * 0.0038333, wz * 0.0038333, 3, seed + 17);
    var hills = fbm(wx * 0.0025, wz * 0.0025, 4, seed + 19) * 0.13;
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
      var ridge = clamp01(0.62 * ridgedFbm(wx * 0.00070833 + cl.seed, wz * 0.00070833, 4, seed + 1000 + cl.seed)
        + 0.38 * ridgedFbm(wx * 0.00175, wz * 0.00175, 3, seed + 3000 + cl.seed * 3));
      var mv = prof * cl.amp * (0.20 + 1.25 * Math.pow(ridge, 1.7));
      if (mv > mountain) mountain = mv;
    }
    mountain = clamp01(mountain);
    var e = -0.40 + landMask * (1.10 + (base - 0.48) * 0.52 + hills + (detail - 0.5) * 0.10 + mountain * 8.0); /* raised floor: interior never dips to sea — water inside is lakes/rivers only; mountain term x5 for ~1000-unit peaks */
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
    var riverWet = Math.exp(-Math.pow(riverDist / 660, 2));
    e -= 0.13 * Math.exp(-Math.pow(riverDist / 456, 2)) * landMask;
    /* Moisture: wet east & centre, dry south-west desert belt, wetter near
       water, drier on high ridges. */
    var moistF = fbm(wx * 0.0028333, wz * 0.0028333 + 60, 4, seed + 31);
    var dryWest = smoothstep(0.30, -0.85, nx) * smoothstep(-0.80, 0.45, nz);
    var moisture = clamp01(0.16 + moistF * 0.88 - dryWest * 0.55
      + smoothstep(-0.2, 0.85, nx) * 0.16 + riverWet * 0.28 + lakeInf * 0.22
      - mountain * 0.10 + (1 - landMask) * 0.15);
    /* Temperature: warm at the equator band, cold toward the north pole
       (the south stays temperate longer) and with altitude; gentle
       large-scale variation. */
    /* Grove field: where the woods stand. Low-frequency patches — inside a
       grove the forest is dense, outside it the land stays clear meadow. */
    var grove = fbm(wx * 0.00036667 + 310, wz * 0.00036667 + 310, 3, seed + 777);
    var tempF = fbm(wx * 0.002, wz * 0.002 + 140, 3, seed + 37);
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
  if (y < 0.35){
    if (env.temp < 0.30 && env.lakeInf > 0.35) return 'frozenLake';
    if (env.temp < 0.22) return 'frozenSea';
    return 'ocean';
  }
  if (env.temp < 0.30) return 'snow';
  if (y > 520 || env.mountain > 0.52) return env.temp < 0.34 ? 'snow' : 'mountain';
  if (env.mountain > 0.34) return 'mountain';
  if (y < 1.7 && env.temp > 0.38) return 'beach';
  if (env.temp > 0.50 && env.moisture < 0.30){
    return env.mountain > 0.16 || y > 230 ? 'rockyDesert' : 'desert';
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
function capitalRadius(tier){ return (5.6 + clamp(tier, 0, 5) * 1.15) * 32.4; } /* x32.4: capitals scale with the x3 continent (double the x5.4 grand cities) */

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
