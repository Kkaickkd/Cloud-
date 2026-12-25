# External World Transformation — Migration Checklist (Stage 2)

The old external world was the rotating globe (`buildGlobe`/`mountMap`/`mapEffect`
in `city3d.js`, lines 2209+). It is replaced as the primary world map by a
continuous continent (`world-terrain.js` + `external-world.js`). The globe code
is **kept intact as an automatic fallback**: `City3D.mountMap` tries
`ExternalWorld.mountMap` first and falls back to the globe on any failure.
No server/API change was needed — positions (0..10000), `coords` lat/lon,
palace levels, attacks and bases are the same data, re-projected.

## Stage 1 — New external world

- `world-terrain.js` (new, pure/deterministic, no THREE/DOM): seeded value-noise
  fBm + ridged fBm with domain warping; elevation / moisture / temperature fields;
  continent mask with noise-wobbled coast; ten widely-spaced mountain massifs, six carved river
  valleys, five lake basins (incl. a desert oasis lake and a freezing north lake);
  biome classification (`ocean, frozenSea, beach, desert, rockyDesert, grassland,
  forest, savanna, tundra, mountain, snow, frozenLake`) driven by elevation,
  temperature, moisture and latitude — coherent by design (frozen north + high
  peaks, dry south-west desert belt, wet centre/east, temperate south).
- `external-world.js` (new): chunked terrain (8×8 chunks over a shared 769×769
  height grid, global normals → no seams/gaps), biome-led vertex colours with
  only short transitions (sand stays in the desert belt and on warm shores,
  snow stays in the frozen north and on high peaks — never inside green
  country), animated sea, river ribbons following the carved valleys,
  frozen-lake caps, drifting clouds, fog sky.
- Overhaul (2026-12-25): continent scaled 600 → 2400 world units (server coords
  unchanged), mountains reorganised into ten isolated massifs with long open
  plains between them, tree counts cut several-fold, capitals rebuilt with a
  canvas facade atlas (the internal-city texture technique, merged per city),
  gradient sky + soft cloud decks, moving shadow frustum, animated normal-map
  sea, pooled particle explosions (fireball/smoke/sparks/shockwave/flash) and a
  pan rig that stays where the user leaves it (1:1 drag, gentle capped glide).
- Second expansion (2026-12-25): continent scaled again 2400 → 9600 world units
  (16× the area; server coords still 0..10000, mapped linearly). Relief inflated
  (HEIGHT_SCALE 46 → 120, tallest summits ≈200 units) with narrower sub-peaks,
  a steeper massif profile and crest-boosted ridged noise, so the ranges read as
  sharp real peaks. Settlement rule (server-side, using the same terrain field):
  no city may be founded, advanced/random-relocated onto ocean or onto a
  mountain core (`mountain ≥ 0.30`); directional relocation walks along/around
  its ray to the nearest settleable land. Vegetation is lush again (34k tree
  targets on high quality) via cell-chunked `InstancedMesh` buckets with real
  frustum culling; cloud decks reduced to ten larger, higher planes; camera
  range 30–4600, fog 1900–8800 and the shadow frustum rescaled to match.
  Grand capitals (v3.6.91): footprints raised to ×5.4 of builder units and
  rebuilt as complete walled cities with the internal city's own technique
  (canvas facade atlas + merged batches): battered crenellated curtain walls,
  beacon wall towers, a grand south gate, a three-terrace palace with gold
  trim, corner turrets, side wings and four lit minaret-beacons, a fountain
  plaza and larger districts — in both near and far LOD (far now switches at
  260). Attack staging (impact heights, jet orbits, tank flank) scales with
  the target's radius. The internal city is untouched.
- Steady camera + strict separation (v3.6.92): explosion camera shake removed
  entirely and the pan plane is locked per drag (no feedback jitter over
  slopes; shadow-follow snap coarsened). Biome zone locks in the field:
  desert only in the south-west belt, snow/tundra only in the north (plus
  extreme peak caps), enforced on moisture/temperature themselves. The
  interior elevation floor is raised so no sea can form inside the continent
  — inland water is lakes and rivers only; lake basins deepened to match.
  Mountain term ×5 again (summits ≈1000 units; snowline/treeline rescaled).
  Settlement ban extended to military bases (checked before the base card is
  consumed). Ground actions (relocate/base menu, advanced pick) now require
  a 600ms long press with a shrinking ground ring; quick taps only select
  cities.
- Square double capitals + organised woods (v3.6.93): cities doubled again
  (radius ×10.8) with SQUARE curtain walls — corner bastions, side and
  quarter towers, wall-walk and merlons — in both LODs, districts clipped to
  the square; the near LOD now renders at every practical zoom (far switches
  at 7000) so full detail reads from afar. New placements and advanced
  relocations keep capitals from overlapping. Trees are far larger and stand
  in organised grove regions (new `grove` field) with clear meadows between
  groves — no more uniform random scatter.
- Triple continent + frozen camera datum (v3.6.94): the continent is scaled
  ×3 again (9600 → 28800 world units; ×9 area) WITHOUT changing its organised
  form — every cluster, lake and river coordinate is multiplied by 3 and every
  noise frequency divided by 3, so the same massifs, lakes, rivers and biome
  belts reappear at exactly 3× their old positions with the same heights and
  the same distribution. Capital radii ×32.4 ride along with the scale; mesh
  resolution (768²), tree counts and draw calls are unchanged (trees/rocks are
  ×3 larger, preserving grove coverage). Camera: the aim height (`dy` datum)
  is now frozen during ordinary panning — it re-grounds ONLY on wheel/pinch
  zoom and on fly-to (including instant flights and pinch-end), so gliding
  across mountains never lifts the camera by itself; the terrain anti-burial
  lift was removed entirely.
- No rivers, organised woods, border wall, richer capitals (v3.6.95): river
  polylines, valley carving and ribbons are gone entirely — inland water is
  lakes only, the sea stays outside the continent. The pulsing tap highlight
  no longer shows on screen taps (city/base selection and relocate-pick are
  gated to programmatic focus only); it appears solely with the long-press
  ground options. Trees are fewer (34k→13k high) and organised by zone:
  conifer RINGS circling every massif, a very light fringe around lakes,
  medium spaced trees (minimum-distance hash) in groves elsewhere, white
  crystalline frost-pines in the frozen north, and palms only in the desert.
  A great grey castle wall now rings the whole map edge (battered plinth,
  curtain, wall-walk, merlons, mural towers, round corner bastions). Capitals
  rebuilt richer after the reference image: twisted silver spires, a rear
  keep, a slate spire crown, warm lit windows, flower-bed courtyards,
  autumn-tinted park trees and a 2× facade atlas — in both LODs; the square
  walls and all prior contracts are unchanged.
- Peaks x4, cities x2, day/night, decorations, phantom pulse removed
  (v3.6.96): mountain term x20 over the original (peaks ~3900 units; snowline
  and treeline quadrupled with them, lake basins deepened where the higher
  foothills lifted them). Camera tremble near mountains fixed at the root:
  the shadow target no longer samples slope height every frame (it rides at
  y=0 under a long frustum), and the aim-height datum re-grounds only on
  discrete zoom/fly/pinch events against a frozen, low-passed target — pure
  panning never moves it. Capitals doubled again (radius x64.8 → 363..735).
  A 300s day/night cycle runs sunset -> SHORT night (~45s, bright moon keeps
  cities/peaks/walls readable) -> sunrise -> the familiar daylight; every
  capital and camp carries shared-material night lights that ramp up after
  dark. Trees cut to a third (4300/2800/1400) keeping the organised layout;
  desert palms now grow in oasis groves at desert lakes instead of a lone
  uniform scatter. Decorative-only set dressing (no people, no function):
  mines at the massifs, cave mouths in steep faces, wells on lake shores,
  lumberjack huts in the groves, fishermen's huts with jetties/boats on lake
  shores and the sea coast, and exactly FIVE great boulders each with its
  stonecutter's shed. The yellow pulsing circle that appeared with no reason
  (a permanent HTML ring on the 2D dot layer, visible over the 3D globe) is
  removed everywhere — it now exists only at the long-press ground options.
  Name + power labels restored with the old rule: your own city always shows
  them; other cities only while selected; always floating above the city,
  never written on the model.
- Land x15, peaks x20, tested-smooth camera, dry-land guarantee (v3.6.97):
  the whole continent similarity-scaled to 432000 units (same organised map,
  same relative geography — field frequencies divided by 15, warp reach x15),
  relief x20 via HEIGHT_SCALE 2400 (peaks ~78000; elevation-space unchanged,
  so every shoreline/lake/border is exactly where it was, only taller).
  Capitals x15 with the land (5443..11032), camera range/home/fog/sky/sea/
  clouds/shadows/vegetation sizes/spacing all carried x15, decorations x15 in
  count and size (660 mines, 450 caves, 840 wells, 720 lumberjack huts, 330
  lake + 270 coast fishermen, exactly 75 great boulders with sheds). Camera
  drag pipeline field-tested frame by frame in the stub harness and rebuilt:
  the drag/wheel anchor plane is now the AIM plane (was terrain height at the
  target — the near-mountain tremble source), drag velocity is time-windowed
  and hard-capped (was spiking to absurd glides that read as the camera
  pushing away on its own), the zoom-goal datum watcher is deleted (it fired
  mid-flight/mid-glide and kept vertical easing alive during pans), snaps are
  explicit frozen-target eases cancelled by any new pan, and the glide stops
  dead. New stub asserts: dy bit-frozen during a 30-step drag, max per-frame
  step bounded, camera perfectly still after release. No-cities-in-the-sea is
  now boot-guaranteed: settle rejection (water y<16 at the x20 scale,
  mountain>=0.30) still guards creation/relocation/bases, and a startup
  migration moves any legacy stranded city/base to the nearest dry, uncrowded
  cell (preview DB: 7 sea cities + 1 mountain city relocated on boot).
- Profession buildings rebuilt, city walls removed, camera restructured
  (v3.6.98): exactly FIVE of each profession building, each with its own
  distinct x3-sized shape — lumberjack log lodges (stacked-log walls, porch,
  woodpile, sawbuck, axe stuck in its stump) planted at the map edges inside
  real tree groves; fishermen's stilt houses half over the water (one per
  lake) with pile foundations, an attached dock with crates and three fishing
  rods over the side, a lantern post and a boat floating beyond the dock end;
  stonecutter shelters (work slab with hammer + chisel laid out, cut-stone
  stacks, half-carved block) standing CLEAR of one huge ~7000-unit boulder
  each. All other wild stone is gone: the 75-boulder scatter, mine spoil
  heaps, cave rubble and the 6000 instanced field rocks are deleted — loose
  stone now exists only at the five stonecutter sites. The square curtain
  walls, wall towers and south gates around every capital are removed in both
  LODs (open cities; the great BORDER wall ringing the whole map stays).
  Camera rebuilt from scratch per the persistent tremble report: no inertia
  or glide at all (the camera stops dead where the finger lifts), no
  goal-chasing smoothing layers, tx==gx invariant outside flights, and every
  easing integrator substepped at a fixed 120 Hz so motion is equally smooth
  at any display refresh. Stub asserts now also pin the instant stop on
  release. (40 external checks.)
- Long night = long day, ground-glow cities, four great wells, one old
  market, coast fishermen (v3.6.99): the cycle is now 720s — day plateau
  ~300s (stretched far beyond the old cycle), sunset, night plateau ~260s
  (night as long as day, per the user, who loves it), sunrise. City lights
  now truly illuminate their surroundings: a pool of real PointLights is
  assigned to the capitals nearest the camera after dark (6/4/2 by quality),
  so warm light spills across the land around every lit city. Wells are now
  exactly FOUR (x5 size — 2250-wide stone rings with winding drum, rope and
  bucket under a timber roof), one per continent quadrant. One old market
  (exactly one) sits at the south edge on flat ground: plaza ringed by eight
  plaster shops with awnings, six goods stalls, a gate arch, central
  fountain and carpet stacks. The earlier request's map-edge fishermen are
  also honoured: two more stilt houses on the east/south sea coasts facing
  the open water (five lake houses stay). Everything else from the quoted
  request was already in: anti-tremble camera, x4->x20 peaks, x2->x15 cities,
  bright moon, trees at a third with ring/grove/palm/frost layout, mines,
  caves, lumberjack/woodcutter/stonecutter sheds (no people), desert oasis
  palms, no phantom pulse, own-always/selected-only name+power labels.
- Lumberjack clusters of a NEW tree + camera restored (v3.6.100, user): the
  map's existing trees are untouched. The old scattered lodge groves are
  gone; instead exactly FIVE tight clusters of umbrella pines (new flat-top
  tree, canopies touching) stand at the map corners/edges in wide sparse
  clearings, each with exactly ONE log-lodge beside it — no lumberjack by
  scattered trees any more (stats.lumberClusters === 5). The camera is
  restored to exactly the pre-3.6.97 model (v3.6.96): velocity-tracked drag,
  speed-capped decaying glide on release, goal-chasing settle, wheel/pinch
  re-grounding — the user will refine it himself. Only world-distance
  literals carry the x15 continent scale so the old rig fits the 432000
  world. External checks now 42 (glide asserts replace the instant-stop ones).
- One great cave per mountain, clean mountains, named landmarks
  (v3.6.101, user): WT.CLUSTERS has 10 massifs; each gets exactly ONE big
  cave (3000-wide dark mouth, rocky brow/pillars, fallen threshold rocks)
  on its flank facing downhill, with a wide dirt road (~1300 wide, tapering)
  winding down the descent gradient from the threshold (stats.caves === 10).
  Mountains stay clean: the 660 massif mines are gone — 120 quarry-mines now
  stand on flat lowland only (mountain < 0.05); the 5 stonecutters moved off
  the flanks to clean plains stones; wells require flat lowland (mountain
  < 0.05, y < 4000); lumberjack clearings and the market also reject
  mountain ground. Every landmark carries its name written above it as a
  zoom-scaled sprite: بير wells, نجار lodges, حجار stonecutters, كهف caves,
  صياد fishermen (lakes + coasts), السوق market, منجم mines
  (stats.landmarks === caves + mines + 22 = 152). External checks now 44.
- Exactly five per profession; unknown small buildings removed
  (v3.6.102, user): carpenters 5 and stonecutters 5 already matched; the
  two extra coast fishermen are removed (five lake fishermen remain). The
  120 scattered plains mine huts — the many small buildings the user did
  not recognise — are all deleted (stats.mines === 0, no منجم labels). What
  remains on the map besides the cities themselves: 4 wells, 10 caves,
  5 umbrella-pine lumberjack clusters, 5 stonecutter stones, 5 fishermen,
  the one old market, each carrying its name label
  (stats.landmarks === caves + 20 = 30).
- EXPERIMENTAL Earth globe mode (v3.6.103, user-requested trial — revert
  this single commit to return to v3.6.102 exactly): the procedural
  continent is replaced by the REAL planet in one continuous world.
  Coastlines rasterised offline from Natural Earth polygons (world-atlas
  110m) onto a 640x320 lon/lat grid (273KB base64 embedded in
  world-terrain.js; elevation = distance-to-sea rise + 34 real ranges +
  detail). One world spans lon -180..180 / lat 90..-90 at the same 432000
  units and the same 0..10000 game coords, so it is fully walkable:
  Indonesia -> Japan -> Russia -> Saudi on foot. Climate by real latitude:
  Russia/Siberia snow, Sahara/Arabia/Australia deserts, monsoon south Asia,
  equatorial rainforest belts, high ranges rocky/snowy. 24 real great
  lakes (Great Lakes, Baikal, Victoria...). The 34 real ranges carry one
  great cave each with its dirt road (stats.caves === 34); professions stay
  exactly five (fishermen capped on five spread lakes). The square border
  wall is not built over oceans/poles. OUTERMOST ZOOM = THE GLOBE: wheeling
  or pinching out past the flat limit dives smoothly out to a textured
  Earth sphere (same baked data, pre-rendered 1024x512 canvas texture +
  city dots in each city's colour, gold for yours) built once at mount
  alongside the flat world — both preloaded, toggling never loads. Drag
  spins the planet; zooming in past the floor (or tapping a city's dot)
  dives back onto that region and selects it. Terrain test now samples
  real places (Riyadh desert, Yakutsk snow, Java forest, Himalaya peaks).





- Vegetation/rocks: `InstancedMesh` sets bucketed into 8×8 world cells
  (pine/broadleaf/palm trunks + canopies, rocks, bushes) placed by
  biome/slope/cluster fields, excluded from capital footprints; per-cell
  bounding spheres make frustum culling effective at continent scale. Counts
  follow quality (`high/medium/low`, `lowEnd` → medium), with FPS-based
  pixel-ratio degradation (never during attack scenes, same policy as the
  city renderer).
- Camera: strategy pan (drag with ground-point tracking + inertia), wheel zoom
  anchored at the cursor, two-finger pinch zoom/pan, keyboard-free design,
  fly-to animations, world/target clamping, steep-near → shallow-overview
  elevation curve. Works with mouse and touch; tap-vs-drag disambiguation
  preserved (`moved < 9px`, < 650ms).

## Stage 2 — Functionality migration (old globe → continent)

| Old globe feature | New implementation | Status |
|---|---|---|
| `mountMap(el, pts, px, py, opts)` | Delegated in `city3d.js` to `ExternalWorld.mountMap`; globe retained as fallback | Verified (integration test) |
| City markers + labels (name, ⭐ palace, ⚔ power, 🕊 peace) | Canvas sprites per nation + peace flag colour; HTML dots layer untouched (`#worldMap.globe .dot` still hidden) | Verified structure |
| Tap city → `onSelect(id, x, y)` (recon/spy/message/details/attack popup in `index.html`) | Invisible raycast proxies per capital/base; same callback signature | Verified by simulated taps |
| Tap own city → `onOwn` | Same callback; default flies closer | Verified |
| Tap empty → `onEmptyPoint(x, y, tapX, tapY)` (relocate / create base sheet) | Terrain/water raycast → same game coords (0..10000) | Verified (4111,6336 in test) |
| Pick mode relocate → `onPickPoint(x, y, lat, lon)` | `setPickMode` checks terrain before proxies (old globe order) | Verified (bug found & fixed in test) |
| `focusPoint(x, y)` (coords button, world-cities list, bases list) | Flat fly-to in world coords (same 0..10000 input) | Verified |
| `focusSelf()` (locate button) | Fly to own capital | Verified |
| `resetGlobeView()` | Fly home (own capital, overview distance) | Verified |
| `getGlobeState()` | `{az, pol, dist, tx, tz}` on the flat rig | Verified |
| `highlightPoint/clearHighlight/getTapHighlight` (1s pulse at tapped point) | Gold ring + beam on terrain, same 1s fade & state shape | Verified |
| `mapEffect(kind, targetId, missileType, opts)` | Missiles on a high arc, jets orbiting/bombing, tanks firing from the flank, interceptors vs strong defence, explosion flashes, `attack-launch-sound`/`attack-hit-sound` events, fire registration (`fire:false` ⇒ no flames) | Verified (effect registers, fires recorded) |
| Inbound attacks marching (dashed line, jets/tanks by real depart→arrive timeline) | Persistent attack layer rebuilt from `inboundAttack` data, wall-clock progress | Implemented, exercised in harness |
| Returning jets on the same dashed line till real return arrival | Same, timed to `returningAttack` | Implemented |
| Base creation march (`originPosition → base`) | Same dashed line + jets/tanks while `now < arriveAt` | Implemented |
| Recent-hit fire/smoke for 60s | Persistent flames + rising smoke while `recentHitAt` < 60s; `getCityFires()` merges effect fires | Implemented |
| Radar rings around own city (`radar.tier > 0`) | Terrain-following rings at own capital | Implemented |
| Peace Dove indicator | Flag/banner + label data unchanged; attack buttons still disabled server/UI-side | Preserved (data) |
| Selected city ring | Gold pulsing ring when `opts.selectedId` matches | Implemented |
| Quality (`City3D.setQuality`), preview bust (`setPreview`), context-loss recovery, non-white canvas, resize deferral during attacks | Delegated hooks in `city3d.js`; own loop mirrors the same policies | Verified (quality rebuild in harness) |
| Multiplayer / backend | No API change: `GET /api/cities`, positions, attacks, bases consumed as before; no new server state | Preserved |
| HTML overlay buttons (locate/coords/bases/world-cities), coord entry, city search list | Untouched in `index.html`; they call the same `City3D.*` APIs | Preserved, verified by string/behaviour tests |

## Stage 3 — External capitals

- Every nation gets a procedural capital at its server position: walls with a
  south gate, corner towers, ring + avenue roads, plaza/market, parks, and a
  central palace/landmark, built from merged vertex-colour geometry
  (1–2 draw calls per capital at near LOD).
- Biome architecture: green (dome + gold finial, garden parks), desert
  (stepped ziggurat, dome, minaret, flat/domed roofs), snow (steep white prism
  roofs, ice-blue spires, warm windows), mountain (fortress keep with
  crenellations and a watchtower). City colour (`city.color`) is the banner/
  accent identity; layout is seeded per nation id so neighbours differ.
- Progression from existing data only (`WT.capitalTier`): palace level bands
  0–5 (levels <3, <6, <11, <16, <21, 21+) plus +1 for population ≥ 50,000
  (the server's "populous" threshold) and +1 for war power ≥ 25,000. Higher
  tiers: larger footprint, taller palace with more landmark elements, more
  buildings/towers, denser districts, market stalls (tier ≥ 1). Damage
  (`damagePct ≥ 5`) adds scorch/rubble.
- LOD: `THREE.LOD` near (full districts/windows/parks) ↔ far silhouette
  (palace + wall disc + block clump) switching at 92 world units; distant
  capitals stay recognisable silhouettes.
- Bases render as palisade camps (tents, watch posts, banner), selectable with
  the same `'base<id>'` ids the UI already expects.

## Protected internal city

Unchanged: `city-world.js`, `city-scene.js`, `city/**`, and **`mountCity`**
(internal-city UI/camera/economy untouched). In `city3d.js` the only edits are
delegation guards inside the *map* section (`mountMap`, `mapEffect`, and the
map-related `City3D` exports) — `git diff` hunks start at `mountMap` (line
3261+); the globe implementation below remains as fallback. Baseline hashes
(pre-change): `city-world.js a28322b9…`, `city-scene.js 25bc4620…` — both files
are byte-identical after this work.

## Files

- New: `world-terrain.js`, `external-world.js`, `tools/world/test-terrain.mjs`,
  `tools/world/test-external.mjs`, this doc.
- Modified: `index.html` (script tags + world texts), `city3d.js` (delegation
  only), `Dockerfile` (copy new files into `public/`), `sw.js` (precache new
  files), `smoke.mjs` (updated globe-label expectation + new world checks).

## Tests

- `node tools/world/test-terrain.mjs` — determinism, biome diversity/coherence,
  rivers/lakes, coordinate round-trips, capital tiers.
- `node tools/world/test-external.mjs` — loads real THREE + both modules +
  `city3d.js` with a stub DOM/WebGL renderer; mounts a 6-nation world through
  `City3D.mountMap`, pumps frames, raycast-taps own/empty/pick targets, runs
  `mapEffect`, quality rebuild. (No GPU/browser in the dev sandbox, so shader
  compilation and final visuals were not screenshot-verified there.)
- `node test/smoke.mjs` (server smoke suite) — includes new external-world
  serving/delegation checks.
