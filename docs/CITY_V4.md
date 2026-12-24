# City v4 — open 3D military city

The player's city is now an open world on the game's existing Three.js 0.160 (UMD, global `THREE`).
No engine migration, no database or API change. `window.City3D.mountCity` is still the only entry point.

![Desktop](city-v4/desktop-home.jpg)

| | |
|---|---|
| ![Naval base](city-v4/desktop-naval-base.jpg) | ![Refinery](city-v4/desktop-refinery.jpg) |
| ![Air base](city-v4/desktop-airbase.jpg) | ![Mine](city-v4/desktop-mine.jpg) |

More from the phone run: `city-v4/mobile-*.jpg`. The old city for comparison: `city-v4/before-mobile.jpg`.
All images are captures of the running game (server, login, database), not renders or mock-ups.

## How it fits together

| File | Role |
|---|---|
| `city-world.js` | Asset loader, PBR/terrain/foliage/water materials, instancing with LOD and sector culling, camera |
| `city-scene.js` | Builds the world from `city/layout.json`, applies the player's real data, labels, traffic, effects, post-processing |
| `city-worker.js` | KTX2 (Basis) and Meshopt decoding off the main thread |
| `city/` | Layout, terrain mask, sky, KTX2 textures, GLB models, licences |
| `city3d.js` | `mountCity` mounts the new city; war globe and attack effects unchanged |
| `index.html` | Building card (`showCityCard`), wide desktop layout, script tags |
| `server.js` | MIME types; relaxed CSP **only** on the response of `city-worker.js` |
| `sw.js`, `Dockerfile` | Asset cache, runtime files |
| `tools/city/` | Everything that generates the assets, plus the browser tests |

**Player data → city.** `setCity()` compares the new state with what is shown and changes only the differences
(about 0.6 ms when nothing changed; the old city was rebuilt on every refresh).

| Data | What the player sees |
|---|---|
| Building level 1-9 / 10-19 / 20-30 | A different model for each tier, downloaded when first needed |
| Level 0 | A serviced empty parcel |
| `construction[]` | Tower cranes, countdown on the label and card; the city refreshes itself when it ends |
| HP below 85% / 45% | Soot and smoke / fire |
| `landPlots[]`, `copies[]` | 36 parcels; each copy stands on its own parcel at its own level |
| `army[]` | Vehicles on the parade grounds, aircraft on the aprons and in the air, ships at the piers |
| Palace level | More of the skyline and neighbourhoods |
| Palace style, city colour, theme | Accent colours, ground tint, sunlight |
| Incoming attack | The camera frames the targets, then a raid: missiles, jets, air-defence fire from the batteries the player owns, armour |

**Selecting.** First touch: camera focus, gold outline and a card with level, HP, construction and production from the
server, and the existing actions (build, upgrade, repair, speed up). *Enter* opens the original building page.

## Quality

| | High | Medium | Low |
|---|---|---|---|
| Shadow map | 3072 | 2048 | 1024 |
| Normal maps | yes | yes | no |
| HDR, SSAO, bloom, grading | yes | grading only | grading only |
| Vegetation / traffic | 100% / 100% | 80% / 65% | 50% / 35% |
| Pixel ratio limit | 2 | 1.5 | 1 |

`auto` picks a level from the device, then only steps down after 3 slow seconds in a row, and remembers it for 7 days.
Without WebGL2, or if loading fails, the previous scene is used (without its walls).

## Measurements

Same account (level 30), same phone-size view, counted from the WebGL calls of the running game:

| Per frame | Old city | New: high | New: medium | New: low |
|---|---|---|---|---|
| Draw calls | 5,915-5,937 (3,085 on low) | 184 | 104 | 87 |
| Triangles | about 326,000 (201,000 on low) | 250,000 | 153,000 | 92,000 |

- JavaScript per frame while panning (test machine, 2 CPU cores): 0.77 / 0.49 / 0.47 ms (high / medium / low).
- GPU memory at 512 px: textures 20 MB, geometry 17 MB.
- First download (gzip): about 8.3 MB for a level-30 player (textures 4.4, shared models 1.8, buildings 1.2, sky/layout 0.6, code 0.35). Cached afterwards.
- 18 quality switches in a row: geometries 42, textures 9, heap 40 MB in every cycle.

**Not measured: frame rate on a real GPU or phone.** The test machine only has software rendering, so its fps says nothing
about real devices. Check it on phones with `City3D.getCityStats()` in the console.

## Tests

- `smoke.mjs`: 462 checks (456 existing + 6 new for the city). Two existing battle checks depend on `Math.random()` and fail
  at random: 4 of 8 runs on the **untouched** original, 2 of 8 on this version.
- `tools/city/test/e2e.mjs`: 38 checks in Chromium against the real server and SQLite: loading, selection by touch, build,
  timed upgrade and automatic refresh, copy on a parcel, repair, original building page, pan, pinch, wheel, bounds,
  quality switches, war globe, lost WebGL context, reload persistence, English. `raid.mjs` and `leak.mjs` cover the raid and
  repeated quality switching.

## Known limits

- No suitable CC0 aircraft carrier or drone model was found: carriers are shown as a frigate and drones as a jet.
- Building interiors are not modelled; *Enter* opens the existing page.
- Levels inside one tier (for example 10 and 15) share a model.

## Rebuilding the assets

`python tools/city/build_models.py <raw>` → `flora.py` → `fleet.py` → `plan.py <raw> city` → `node tools/city/pack.mjs`.
The plan uses fixed seeds, so the same input always gives the same city. `fleet.py` needs the CC0 meshes listed in
`city/ASSET-LICENSES.txt`, imported with `importer.py` (Blender's `bpy`).
