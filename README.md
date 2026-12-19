# Ride on Waters

A first-person WebGL2 surfing game built with zero external runtime frameworks. Carve across rolling ocean swells, launch off wave crests, and dodge sea rocks and leaping fish as conditions shift from sunlit turquoise water to storm swells.

**Play live:** https://niviplay.com/?game=ride-on-waters

![Ride on Waters gameplay demo](docs/demo.gif)

[Watch full HD demo video (MP4)](docs/demo.mp4)

## Features
- **Pure WebGL2 Ocean & Atmosphere:** Real-time layered wave simulation, dynamic ripples, Fresnel reflections, underwater caustics, volumetric-style spray/lens droplets, and dynamic weather moods.
- **Rigged 3D Surfers:** Three selectable 3D surfers (**Brock**, **Marcus**, **Maya**) exported as self-contained WebP-textured `.glb` assets with 53-bone GPU skeletal skinning, real 3D eyelid blink morph targets, interactive head/neck look-at, and a 3D orbitable title pier.
- **Sculpted 3D Surfboards & Props:** Shortboard hulls with diamond-groove EVA traction pads, rear thruster fins, weathered cedar pier planks, live directional cast shadows, coastal rocks, buoys, and animated leaping fish.
- **Procedural Audio:** Synthesized ocean surf, carve spray, and impact audio via Web Audio API.

## Controls
- **Carve:** Drag left/right (touch or mouse) or `A` / `D` / Arrow keys
- **Jump wave crests:** `Space` (or tap jump button on mobile)

## Run Locally
Requires **Node 24+** (uses `publish.mjs`, zero npm install required):

```bash
node publish.mjs preview ./game
```

To validate the bundle:

```bash
node publish.mjs check ./game
```

## Project Layout
- `game/` — Shippable web/mobile game bundle (`index.html`, `manifest.json`, shaders, physics, audio, `assets/riders/*.glb`, thumbnails, and cover art)
- `build_3d_riders.py` — Original Blender 5.3 + MPFB2 base rig and mesh generator. The checked-in riders include additional look development and posing after export.
- `capture_review.mjs` — Headless Chrome WebGL2 screenshot & telemetry verification harness
- `publish.mjs` — Local preview server and NiviPlay SDK v1 bundle validator/publisher

## Opening riders

![Brock, Marcus and Maya in the opening scene](docs/riders-after.webp)

The three GLBs in `game/assets/riders/` are the master assets for the opening scene. They retain the original animated skeletons and eyelid morphs. The faces use original generated skin detail projected onto the existing heads. Each model also contains fitted suit panels, hair cards, its own idle stance and ambient occlusion in the body and clothing vertex colors. The selector portraits come from the in-game WebGL renderer.

When editing a rider, preserve the skin UVs, joint names, blink target and normalized `COLOR_0` attributes. Export the base Blender generator to a scratch directory if you need the unmodified mesh. Replacing the finished GLBs with its output would discard the additional work. After editing, update the corresponding portrait and byte and vertex counts in `riders_meta.json`, then run `node --test test/*.test.mjs` and `node publish.mjs check ./game`.
