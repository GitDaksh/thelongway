# The Long Way - working notes

Single-player open-world driving game for the browser, made for Daksh (title screen says "Created by Daksh").
Own WebGPU engine, no framework, static site in `public/`. Live: https://thelongway-eta.vercel.app
Everything the site serves is already built and committed, so Vercel only copies files: no build, no keys, no database, nothing that can cost money.

## Commands
- `npm i` once, then `node tools/build.mjs` makes `public/game.js` and `public/worker.js` (`--dev` for readable output)
- `tools/push.sh "message" ["query"]` builds, runs the real game in headless Chrome, refuses to push if anything errors, then commits and pushes
- `node tools/run.mjs "query" seconds [out.png] ["KeyW:500,KeyC"]` the real game in headless Chrome (software graphics: slow, only for errors and looks)
- Robots, without graphics, real physics on the real map: `node tools/robot.mjs roads|events|acts|keys 600|solids` (`CAR=fjell` chooses the car)
- Every button of every screen: `node tools/menus.mjs` (`GL=1` for the WebGL2 version). Memory while jumping around the map: `node tools/leak.mjs 40`. Random keys, clicks and window sizes in the real page: `node tools/monkey.mjs 120 7` (seconds, seed). First download: `node tools/size.mjs`
  - roads: every road both ways; events: every race, rally and duel; acts: every trap, drift zone, jump, board, garage, meet, photo spot, delivery and a challenge by flashing; keys: random keys; solids: nothing may stand on a road
- Map, in this order: `python3 tools/world/terrain.py`, `roads.py`, `finish.py` (scratch files in ~/work). Textures `tools/tex/build.py`, plants `tools/trees/build.py --drawn`, cars `tools/cars/export.py name`
- Sound: `tools/sound.mjs` renders radio songs offline and prints loudness (needs an esbuild bundle that exposes `renderSong`)

## Test mode in the browser
`?auto=1` starts with a practice player that never saves, and a robot at the wheel. Useful: `&fps=1` (or 2 for every pass), `&road=Neon Loop&at=980&t=21.5&w=rain&s=summer&cam=0`, `&scale=.5&out=.8` fixes the quality.
In the console: `await tp('Road name', metres, {t, w, s, cam, park, v, look, fov})`, `await bench(['', 'shadow', 'trees'], 24)` (milliseconds per frame with parts switched off), `await scan(10)` (looks for flashes and dead pixels), `stats.log` (every frame over 45 ms: time, length, processor time, squares waiting).

## How it fits together
- `src/core` maths and WebGPU helpers. `src/gfx` renderer. Order of a frame: plants and grass are chosen on the graphics card -> sky -> shadows (4 slices) -> g-buffer -> ambient occlusion -> fog volume -> wet reflections -> light -> forward (clear coat, glass, particles) -> temporal upscale -> bloom, exposure, film.
- `src/world` map data, the builder (runs in `worker.js`) that makes 256 m squares of road, verge, rails, houses and trees; `marks.js` landmarks, `rail.js` railway, `towns.js` houses, `spots.js` ramps, garages and boards, `weather.js` time, season, weather.
- `src/car/physics.js` 120 steps a second. `src/game` controls, camera, AI drivers, traffic, activities (`play.js`), people and festival (`life.js`), profile (`save.js`).
- `src/audio` engine.js (live engine, tyres, wind), radio.js (songs are written as notes; `MIX` and `FIN` hold the mix).
- `src/app.js` ties menus, radio, tutorial, title and garage together. `safe(name, f)`: a part that fails rests 3 seconds instead of stopping the game.

## Rules learned the hard way
- Never more than 16 sampled textures in one shader stage. In WGSL put brackets when mixing && and ||.
- Car and camera space: x right, y up, z back. World: x east, y up, z south. Traffic keeps left. Boxes need right-handed frames.
- `v.m.y` on a road: 0 normal, 60 tunnel, 120 bridge. Only tunnels stay dry.
- Paint with roughness 0 and glow = a light that only shows after dark. Lamp kind +4 = night only.
- Quality is automatic (`src/gfx/auto.js`): steps of [finished picture, drawn picture]. The two lowest are the reserve for a hot laptop.
- On a MacBook Air M1 in Brave: 60 fps, 9 to 14 ms of graphics work, 600 to 660 MB graphics memory, 2 to 4 ms processor.

## Decisions
- WebGPU is the real thing. Browsers without it get the same game with simple WebGL2 pictures (`src/gl/basic.js`, one file, no shadows or reflections). `?gl=1` shows it in any browser. It pretends to be a WebGPU device for the code that builds roads and cars, so new geometry appears there by itself.
- Practice mode never writes to the player's storage. Own songs stay in the browser (IndexedDB `tlw-songs`), profiles in localStorage `tlw-profiles-1`.
- Licences: `public/licences.txt` and the credits screen.

## Ideas for next time
- Real shadows from headlights, leaves with more small detail close up, a cockpit per car, more songs.

## State on 1 Jan 2027, 07:45
- Passed in the sandbox with the last version: all 18 events, every trap, drift zone, jump, delivery, meet, photo spot, garage and all 56 boards, 15 minutes of random keys on the real physics, random keys and clicks in the real page, every button of every screen, own songs, route planning, gamepad, a connection that keeps failing, a lost graphics card, no flash while the quality changes. First download 23.3 MB, whole game 31 MB.
- Every road was driven both ways with a drift coupe, a hypercar and a rally car. The rally car and the hypercar finish all of them; the drift coupe slides off the Slot Canyon Trail (a dirt road) in one direction.
- Seen on the real Mac until 06:03: all regions, 9 to 13 ms of graphics per frame in most of them, about 690 MB at most.
- Still to do on the real Mac: speed in every region by day, night and rain, 20 minutes without a break, `scan(30)` for flashes, and a look at everything changed after 06:03 (far mountains, snow line, browner road edges).
