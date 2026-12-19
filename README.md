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
- `build_3d_riders.py` — Blender 5.3 + MPFB2 script that builds, rigs, animates, and exports the 3D surfer `.glb` files and matching EEVEE bust thumbnails
- `capture_review.mjs` — Headless Chrome WebGL2 screenshot & telemetry verification harness
- `publish.mjs` — Local preview server and NiviPlay SDK v1 bundle validator/publisher
