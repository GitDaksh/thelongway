# The Long Way - working notes

Single-player open-world driving game for the browser. Custom WebGPU engine, no framework, static site in `public/`.
Everything the site serves is already built and committed, so Vercel only copies files (no build minutes, no keys, no database).

## Commands
- `npm i` once, then `node tools/build.mjs` -> `public/game.js`, `public/worker.js` (`--dev` for readable output)
- `tools/t.sh name "query" w h` -> one picture from the real game in headless Chrome (software WebGPU, slow, fine for looks and errors)
  - useful query keys: `road=Kumanami Pass&at=6300&sec=6&dir=1&t=6.6&w=rain&s=autumn&cam=0&scale=1&n=6`, `slide=1` for a drift, `park=1` to stand still
- `node tools/physics.mjs [road|all]` -> robot drives the real physics on the real map without graphics
- Map: `python3 tools/world/terrain.py`, `roads.py`, `finish.py` (in that order; scratch files in ~/work)
- Textures: `python3 tools/tex/build.py [names]`; twigs `tools/trees/twigs.py` (Blender), trees `tools/trees/build.py`; cars `tools/cars/export.py coupe`

## How it fits together
- `src/core` maths, WebGPU helpers. `src/gfx` renderer: sky -> shadows -> g-buffer -> AO -> fog volume -> light -> forward (coat, glass) -> temporal upscale -> film.
- `src/world` map data, the builder (runs in `worker.js`) that makes 256 m squares of road, verge, rails, trees.
- `src/car/physics.js` 120 Hz car. `src/game` controls, camera, robot driver, game loop.
- Never more than 16 sampled textures in one shader stage.
- Car space and camera space: x right, y up, z back. World: x east, y up, z south. Traffic keeps left.
