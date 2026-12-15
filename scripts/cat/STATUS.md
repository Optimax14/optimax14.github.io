# High refresh rate pass (Dec 12, later) — owner's display is 165 Hz

Before this the busy path ran on every rAF: 165 full cat frames a second on the owner's display
(measured headless with an emulated 165 Hz rAF: 85-153 ticks/s, picture up to 6.9 px behind the cat).

- Pacing (engine.ts `frame`): while busy, every k-th browser frame, k from the display's own interval
  (min-biased EMA of rAF deltas): 60 Hz -> every frame, 120 -> 2nd, 144 -> 3rd (48/s), 165 -> 3rd (55/s),
  240 -> 4th; never later than the target interval, so a display that is itself dropping frames still
  gets ~60 ticks. dt is the real time since the last tick. At rest (2-6/s) still a timer, then one frame.
- `CAT_DRAW_HZ` is gone: the picture is redrawn on every tick, so picture lag is 0.
- Sprite origins are snapped to the glyph lattice and then to whole device pixels (`snapX/snapY`), and
  the sprite canvases are shown at exactly canvas.width / dpr css px: at DPR 1.15 / 1.25 they were
  resampled by the compositor (soft, shimmering glyphs as the sprite moved).
- brain.ts: the two per-call smoothings in the hand (`dragTo` velocity, `phiV`) are now per-second.
- lib/perf: nothing in the cat counts frames; `reportFrame` is called once per tick.

Scan (`g.mjs`, `HZ=165|240|120 DPR=1.15 CAST=1`; CAST saves every compositor frame, `cast.py` makes the
sheet). After: ticks/s 39-43 while moving at emulated 120 / 165 / 240 Hz (headless delivers frames in
uneven bursts, so the even 55-60 of a real display cannot be shown here), 55-60 at 60 Hz; sprite off
its pose, picture lag, pops, back-and-forth between cells, cat jumps: all 0, Chrome and Firefox.
NOT verified on a real 165 Hz display with GPU compositing: headless cannot do either.

---

# Firefox pass (Dec 12) — owner saw the cat "geeking" in Firefox

Headless Firefox 157 and Chrome both scan clean before and after (see below), so the cause is inferred,
not reproduced: Firefox presents a WebGL canvas on its own clock, so the sprite's new place (DOM
transform, a glyph cell at a time) and its new picture can show a frame apart. Changes:

- `blit` (engine.ts): anywhere but Chromium the page pass is drawn into a target (`glyphgpu.ts` image
  mode: top row first, straight alpha), read back at once and `putImageData`'d onto the 2D sprite in the
  same frame. The WebGL canvas is not shown. `localStorage "cat-gpu"`: `"direct"` / `"blit"` force one,
  `"0"` is the CPU path.
- `Snap` carries the shadow (`shx, shy, shr, shk`) captured when the picture is rendered; both paths
  draw the shadow from it. (The CPU path used to draw the shadow of the current pose under a picture a
  few frames old: 3-12 px apart in Firefox while walking.)
- `CAT_DRAW_HZ = 60` (a moving cat is redrawn every frame again).
- Timers only schedule a cat at rest; anything busy, at any rate, runs on rAF.
- three's async readback leaves its PIXEL_PACK_BUFFER bound until it resolves, which made a plain
  `readPixels` fail meanwhile: unbound before every sync read.
- Coat: no loose-hair rim (`FUR_LOW = FUR_TOP = 0` in glyphgpu.ts, used by both paths); on paper white
  fur is grey ink (`INK_MAX = 112`) and at least "=" on the ramp (`INK_MIN_V = 0.5`).

Scan: `scripts/cat/capture/gpu/g.mjs` (`BROWSER=firefox|chrome THEME= PATHN= CPU=1 STRIPS=1
WHAT=cmp,rest,walk,yarn,drag`, via run.sh with `SCRIPT=g.mjs`). Per state over 6-8 s: frames over
34 ms, sprite placed off its picture's pose, picture lag behind the cat (px), position pops.
All of them 0 in every run (Firefox /about dark and / light, Chrome /about dark and / light), except
picture lag on the Firefox CPU path (walking p50 4.3 px, playing max 12 px). Cat's own JS per second:

| state    | Firefox CPU path | Firefox blit | Chrome direct |
|----------|------------------|--------------|---------------|
| resting  | 3.7%             | 1.9-2.3%     | 0.6%          |
| walking  | 22.3%            | 11.9-13.4%   | 3.3-4.2%      |
| playing  | 25.8%            | 13-26%       | 3.8-5.5%      |
| dragging | 22.3%            | 12.4-15.4%   | 3.7-4.6%      |

(Firefox's clock ticks in whole ms, so its figures are coarse. Chrome TaskDuration was not re-measured
after going back to 60 Hz redraw; the earlier table's walking figure was taken at 30 Hz.)

---

# Coat revision after the owner's photos (12 Dec)

Reference photos are private, in `~/.cache/yarncat-staging/ref/` (never copy into the repo).
`cat.glb` rebuilt with `gray_live.py` from the pre-fat backup (vertices + texture only):
- Short sleek coat: no cheek ruff, pants, fringe or roughness; tail x1.12 (was x1.8), not blunted
  further; belly kept a little round (width +20%, depth +18%).
- coat.py: one solid blue-gray over head, back, sides, outer legs and tail (faint tabby / tail rings
  at 0.12); white underside, bib, chin and muzzle, front mittens and hind socks; peach-brown patches
  on the back / flank near the hindquarters and over the left brow and cheek; pink inner ears.
- NOT changed: the stray-hair outline is drawn in `toGlyphs` / glyphgpu.ts (hard-coded 24% / 34% of
  rim cells), which belongs to the GPU agent; ask there for a cleaner short-coat edge.
- Checked: 3D views beside the photos, ASCII close-ups dark + light.

# Cat status (updated 22:55, coat / yarn / entrance / petting round)

Rules: one heavy process at a time under `flock <scratchpad>/heavy.lock`, niced, headless (Vulkan).
A second agent owns the GPU glyph path in engine.ts (`renderPass`, `toGlyphs`, frame budget, glyphgpu.ts).

## "Freaks out when watched for a while" (Dec 13, late)

Reproduced with `scripts/cat/capture/gpu/r.mjs` (headless Firefox 165 Hz, DPR 1.154, a reader on
"/": wheel bursts, flings, 12-24 s idle stretches, 150 s; every frame: sprite, cat point, heading,
the DRAWN facing (hips to neck, `anim.facing()`), clip, activity) and `ra.py` (signatures).

1. **The cat spun round for a sixth of a second at rest.** `anim.ts` Spring was stepped with the
   frame's dt in one explicit step. Resting ticks are 6 a second (dt up to 0.15 s), and springs with
   damping d are unstable past dt = 2/d: the front-to-back mirror (Spring(60,14)), squash, ears,
   tail swung wider every tick, and the mirror flipped the whole cat round and back (drawn facing
   jumped by pi with the heading unchanged). Now substeps of <= 1/60 s. Drawn facing jumps in the
   reader run: 6-9 -> 0.
2. **Heading flips of pi in the telemetry** are the end of `turnAround`: the turnL/turnR clip ends
   with its root yawed 180 deg and the heading takes it over in the same tick (no crossfade). Every
   one in the owner's sessions r2ciyw/o29q9f/pxlxyz directly follows a turnL/turnR act; the DRAWN
   facing is continuous across them (measured). Not a bug: `th` is bookkeeping.
3. **Follow relocations.** Checked one by one: all happen out of sight (r2ciyw 40.67 s: sprite
   bottom above the viewport top, under the fixed header). Two real problems fixed: the first
   stride after a relocation used the resting tick's dt (0.15 s: 55-97 px in one step, into view);
   `walkTo` now steps at most 0.05 s, and the out-of-sight branch yields before walking. And the
   relocation is checked against where the cat is drawn (`pt()`, slab height and ears included),
   pushed further out if any of it would show. o29q9f 12.93 s (sprite at 0,0 then a fresh cat) is
   the engine being remounted (the dev server's hot reload), not the cat.
4. **Entrance**: starts at 0.54 L outside the edge (was 0.48 L, 0.32 L for the peek: a head that
   appeared in one frame); walks into view.
5. **Scroll and tick-frame cost.** Owner's Firefox (r2ciyw): a refresh was missed after 51% of the
   tick frames while moving (other frames 15-18%), so the tick's own output was the cost. Changes:
   - Every browser draws straight into the renderer's canvas now (`direct`). Firefox read the
     finished pixels back every tick (`readRenderTargetPixelsAsync`: PBO, fence polling, sync
     getBufferSubData, putImageData on a 2D canvas). The reason for the readback (Firefox shows a
     WebGL picture a frame late at times) no longer applies: while moving the picture's window
     moves with the cat, so a late picture is in the same place. `cat-gpu=blit` keeps the old path.
   - Thread strips are fixed to the document, only where the thread is; scrolling no longer
     re-centres and redraws them.
   - Scrolling alone no longer runs the cat at the full rate (the cat and thread are in the page).
   - `layer.style.height` is only written when it changes.

Reader run, headless Firefox (host shared with the owner's Firefox, so +-2 points of noise):

| | before | after |
|---|---|---|
| drawn facing jumps > 0.6 rad/tick (stand poses, visible) | 6-9 | 0 |
| sprite jumps > 12 px between two frames it is visible in | 7-9 (12-23 px: run steps at missed frames) | 3 (13-16 px, same) |
| into-view first strides after a relocation | up to 97 px | none |
| missed refreshes, all frames (no cat: 2.4%) | 7.9-12.0% | 3.4-5.7% |
| missed refreshes while scrolling (no cat: 11.7%) | 31-33% | 21-28% |

Quiet page (/about), 165 Hz, direct: 0.0% missed resting/walking/playing/dragging. Headless Firefox
does not reproduce the owner's scale (51% after tick frames): the owner's re-test decides.

## 165 Hz stutter, model size, late loading (Dec 13)

**Stutter (real Firefox 161, 165 Hz: every other vsync missed while the cat moves).** Reproduced
in headless Firefox with `layout.frame_rate=165` (`scripts/cat/capture/gpu/f.mjs`: every rAF
callback timed, gaps classified by "the frame after a tick"). Cause: the thread band, one canvas
1.8 viewports tall. Any touch of it (a few glyphs at the yarn's end, or the 1.2 s fade redraw)
made the frame AFTER the tick miss its refresh: the compositor takes a changed canvas whole.
The cat's own script was never the cost (tick frames p95 2-4 ms).

- The band is now strips (`placeBand`, `drawStrip`, `growBand`): ~150 px tall, cut on glyph rows,
  empty ones `display:none`. Growing touches one strip; the fade redraw does one strip a tick.
  The strips live in a div (`band`), which must stay `width:100%` (a global `max-width` on
  canvases made them 0 wide when the div was 0 wide: thread invisible, shipped once in 844f25c).
- Sprite placement is sub-pixel (1/64 px) while the cat moves or is carried, whole device pixels at
  rest (`placeCat(x, y, glide)`).
- `?catprof` extras: `__catprof.skip("band,place,render,blit,round")` leaves parts of a frame out,
  `__catprof.n` counts band/strip work.

Headless Firefox, 165 Hz, DPR 1.15, missed refreshes (gap > 1.5 intervals):

| | before | after |
|---|---|---|
| resting | 0.0% | 0.0% |
| walking (thread on the page) | 6.6-7.8% | 0.0% |
| playing with the yarn | 12.3-13.2% | 0.0-0.2% |
| dragging | 1.2% | 0.2% |

Tick frames after: p50 1-2 ms, p95 2-3 ms, max 5-6 ms (resting: one 11 ms tick in 4 s, the page
scan). Headless Chrome cannot judge this: with every bit of cat work skipped it paces worse (84
frames/s) than with it (135), so its numbers say nothing about the cat.

**Model size.** `client/public/cat/cat.glb` 1,465,580 B -> 133,792 B, plus the clips in
`client/public/cat/anim.bin`, 151,863 B: 285,655 B together. The full model (what Blender and the
scripts here read and write) is now `scripts/cat/model/cat.glb`; the shipped pair is made from it
by `scripts/cat/pack/pack.sh` (`pack.mjs` + `@gltf-transform/cli` prune, resize 256, meshopt).
NOTE: `build_cat.py`, `author_gaits.py`, `glbrig.py` still name `client/public/cat/cat.glb`: point
them at `scripts/cat/model/cat.glb` and run `pack.sh` after.

- Clips out of the glTF: its JSON spent 280 KB on 1258 channels before any key. `anim.bin` =
  small JSON header + rotations (meshopt quaternion filter, 12 bits, vertex codec v0) + positions
  (int16). Still bones are one key. Read by `yarncat/clips.ts` with three's own MeshoptDecoder.
  Read-back error: rotations <= 0.067 deg, positions 5e-6 model units.
- Mesh: meshopt + quantization; coat texture 1024 -> 256 px (the cat is drawn ~130 texels tall).
- Quantized vertices carry their size in the skin's bind matrices, so `anim.ts` measures the cat
  through the skeleton now (size 0.16835 0.35051 0.71975 vs 0.16838 0.35054 0.71975 before).

**Loading.** `YarnCat.tsx`: window `load`, then 1.5 s, then `requestIdleCallback` (timeout 4 s).
Measured: load event 460-540 ms, engine chunk at ~2.0 s, model + clips at ~2.05 s. The 148 KB
(gzip) three.js chunk (named GLTFLoader-*) is still fetched at ~0.2 s: `terminal/MarginFetch`
shares it and the index chunk asks for it; not the cat's.

## Smooth-motion pass (real-browser telemetry: Firefox 161, 165 Hz, DPR 1.154)

Telemetry showed perf level 1, ~21 position ticks/s while walking, sprite moving in 3-6 px lattice
steps on 1 frame in 7. Causes and fixes (engine.ts, glyphgpu.ts):

- Sprite placement is per display frame now: `placeNow(now)` runs on every rAF (also the frames
  that are not ticks) and carries the sprite rigidly (picture + shadow, one image) from where the
  cat was shown to where the last tick put it (`shown`/`aimShown`, linear over one tick interval,
  whole device pixels). Only the pose changes at tick rate. While moving the sprite window is no
  longer snapped to the glyph lattice (it travels with the cat); at rest it is.
- Firefox blit: the page readback is async (`readPageAsync`, PBO + fence); the pixels and the
  pose they belong to (`p.snap`) are swapped in together when they arrive, so no sync GPU wait
  per tick. Firefox cat JS walking 21.6% -> 6.3%, dragging 16.1% -> 6.3% (headless, DPR 1.15).
- `reportFrame` gets script time only (time inside the GL section beyond 2 ms is left out): the
  sync readback wait is what tripped perf level 1 (-> 30 Hz cap -> k=6 at 165 Hz -> ~21 ticks/s
  with dropped frames). `perf-level` is kept in sessionStorage: a tab opened before this change
  stays at 1 until it is closed.

Scan (headless): Firefox DPR 1.15 walking: sprite moved on 100% of walking frames (60 Hz
display), 0 pops / jumps / long frames. Chrome 165 Hz emulated DPR 1.15: moved on 73% of frames
(p50 step 1.7 px; the rest are sub-device-pixel frames in headless bursts), 0 pops / jumps.
Not verified here: a real 165 Hz display; wait for the owner's next telemetry session.

## Merged this round (tsc clean after each)

1. Coat and body (`client/public/cat/cat.glb`, rebuilt by `python3 scripts/cat/gray_live.py
   ~/.cache/yarncat-backup/cat-2026-12-11-pre-fat.glb client/public/cat/cat.glb`; bones, clips and
   clips.json untouched):
   - fatten.py: width +30%, depth +26% at mid-body, sag 16 mm; new `front` parameter keeps the belly's
     extra depth off the elbows (no flap), 20 relax rounds.
   - fluff.py: thick blunt tail (x1.8), cheek ruff, bib (only above the elbows), fringe, pants; rough 0.2.
   - coat.py: slate back / head / ear backs, gray flank paling to cream-gray low on the flank, cream
     belly and bib (the old coat's white parts), cream muzzle, tan cheek and brow marks, pink-tan ears,
     gray socks; faint tabby (0.24); UV gutters filled (no brown seam lines).
   - Checked: 3D views (capture/viewer: walk, run, sit, sleep, head) and ASCII close-ups dark + light.
   - Not done: the eyes still do not read at desk scale; no blink.
2. Yarn (engine.ts `drawBall`, `drawThread`): five great-circle wraps of three strands, strokes that
   follow the strand, dark specks between strands, three reds per wrap, core windings darker, stray
   fibres, loose end; turns with the ball's quaternion. Thread: one cell per step, weight 400.
3. Drag: `slideHeld` in pointermove (already there); `v_lag.js` median 0 px / p95 0 px at ~1000 px/s.
4. User yarn (already there): `v_user.js` passes (push without click, grab, throw, cat reacts,
   selection and links work).
5. Entrance: 5.6-5.9 s from first showing to the look at the cursor (was 7.0-7.7), three variants;
   the yawn's sit-down is hurried with it (anim.ts), variant 2 no longer starts sitting twice;
   reduced motion: no entrance, the cat is simply sitting.
6. Petting: `Cat.stroke()` from hover moves over the coat (no button) -> activity `pet`: sits (asleep,
   sleeps on), head to the hand, purr notes and hearts, tail wrap when it goes on, a pause after.
   Press still picks up (`v_pet.js`).

## Not started

Knocking an object off, loaf, peek, head tilt while typing, watching the terminal demo, slow blink.

## Capture scripts

`scripts/cat/capture/behaviour/` (run through a copy of `dbg.mjs` with SCRIPT=..., PORT=5180):
`v_coat2.js`, `ballshot.js`, `v_enter2.js`, `v_pet.js`, `v_calm.js` (REDUCE=1), `v_lag.js`, `v_user.js`.
`scripts/cat/capture/viewer/view.mjs GLB OUT.png "clip=walk,run&t=0.2,0.1&views=side,desk0"`: shaded
3D views (it loads inside the dev page on 5180; a standalone page loses its WebGL context here).

---
Older notes:

# GPU glyph pass (Dec 11, late) — CPU cost of the cat

The cat's ASCII conversion is on the GPU; nothing is read back to draw a frame.

- `client/src/components/yarncat/glyphgpu.ts` (new): model render target (2x3 texels a cell) -> "cells"
  pass, one texel a cell, run twice (colour + opacity; glyph index + flags) -> "page" pass, one fragment
  a device pixel of the renderer's own canvas, which is now the cat's sprite (`glC`, in the layer just
  under `catC`). The shader is `toGlyphs` line for line: ramp, tone stretch, light/dark gain, outline
  strokes, loose-hair fur (same integer hash), dim over words, hidden behind panes, backing, contact
  shadow. Glyphs come from an atlas drawn once per font / theme / dpr, with every glyph at each
  quarter-pixel offset so the result is texel-for-pixel what `fillText` rasterises.
- What of the page is under each cell (words, panes) is a one-byte-a-cell mask texture built on the
  CPU only when the sprite window or `world.version` changes.
- `catMask.bits`, `prof.faded`, `prof.cells` come from an async readback of the flags target: 4 Hz
  while busy, 1 Hz at rest. Never for drawing.
- `catC` (2D) now carries only the reactions (particles / emotes) and is `display:none` when empty.
- Fallback: `toGlyphs` is unchanged and still draws the jar, and the cat too when the shaders fail to
  compile, a one-off self-test finds no glyphs on the canvas, or `localStorage "cat-gpu" = "0"`.
- Frame scheduling: below 60 fps the next frame is asked for by timer when it is due (not a rAF every
  refresh); `onWake` from lib/idle ends the wait at any input. Same fps rules as before.
- `CAT_DRAW_HZ = 30` (engine.ts): on the GPU path a moving cat's picture is redrawn 30 times a second
  (world and sprite position still at 60; in the hand every frame). Set to 60 to undo.
- The band canvas is hidden while the page has no thread, and no longer redrawn every 1.2 s once the
  thread has faded as far as it goes.
- lib/perf: `reportFrame` each tick; level 1 caps busy fps at 30 and sets `env.lazy` (brain `choose`
  weights: more rest / groom / nap, less roam / yarn, no zoom); level 0: not started, or stopped.
- `?catprof` now also exposes `act, busy, ticks, freeze, gpu(), setGpu(on), force(name, arg), at()`.

Measuring: `scripts/cat/capture/gpu/{h.mjs,run.sh,cmp.py}` (copy to the scratchpad `gpucat/` dir; needs
`npm run build` first). `MODE=perf|shots`, `CPU=1` forces the old path, `THROTTLE=4`, `NOCAT=1`.
Headless Chrome here composites in software, so every canvas that changed is read back at commit
(a WebGL canvas ~1.5 ms a frame, the band ~0.45 ms a commit): real browsers do not pay that.

TaskDuration over 10 s, /about, 1440x900, dpr 1 (page without the cat: 5.0%):

| state            | before (CPU path) | after (GPU path) | cat's own JS before -> after |
|------------------|-------------------|------------------|------------------------------|
| resting (6 fps)  | 11.2%             | 7.2%             | 1.2% -> 0.6%                 |
| sleeping (2 fps) | 9.0%              | 5.7%             | 0.4% -> 0.2%                 |
| walking          | 31.4%             | 14.8%            | 11.4% -> 3.5%                |
| playing (yarn)   | 31.2%             | 20.7%            | 11.9% -> 4.4%                |
| dragging         | 34.6%             | 27.7%            | 10.7% -> 4.4%                |

At 4x CPU throttle (GPU path / CPU path / no cat): resting 17.6 / 19.9 / 12.9%; walking 49.4 / 69.1%;
wheel-scrolling 41.9 / 39.4 / 53.7 fps.

Left: yarn play and dragging. With the yarn rolling the band (viewport-and-a-half canvas) and the ball
sprite change every frame; dragging redraws the cat at 60 Hz.

---

# Cat status (updated after the 21:29 resume)

Process: small increments merged straight into the real tree (tsc clean + quick <= 60 s check), one line
to the coordinator after each. One headless browser at a time, niced, under
`flock ~/.cache/yarncat-staging/browser.lock`. The scratchpad was wiped again; keep scripts here.

## Merged in the real tree (tsc clean, npm test 13/13)

- anim.ts: bone-accumulation fix (the "gets really big" bug), honours `Ctl.actRate` for ordinary acts.
- Diorama pruned; media not climbable (no perch / hops onto media, cat / ball / jar hidden behind media,
  routes round media); yarn in motion; ASCII ball; single-glyph thin thread (ball radius 0.15 L, owner
  says keep); follow latency; no stopping over text.
- User yarn: pointer pushes the ball without clicking; grab and throw; cat watches / chases.
- Entrance on first load of a session (3 variants, about 7.0-7.7 s, cap was 6 s).
- Yarn play styles: carry in mouth, bring to the pointer ("wanna play?"), bunny-kick.

## Queue (behaviour agent)

1. Drag latency: scruff from the latest pointer event, no throttling or readback wait while dragging;
   target median pointer-to-scruff < 8 px at ~1000 px/s.
2. Liveliness re-sample on / and /about.
3. Readback perf on the production build (DPR 2, x4 CPU throttle, cat <= ~1 ms/frame).
4. Glitch detector to zero (incl. drawn size within 10%, the 46 px ball step at the bunny-kick).
5. Phase 2 merge prep (numbers from clips.json, engine tone floor for the eyes, room for the long tail),
   then drop in the staged model from `~/.cache/yarncat-staging/phase2/`.
6. Remaining yarn items (thread-end toy, dribble, bat off an edge, unravel, tangle), petting, Phase 3.

Known misses: stopped-behind-media about 0.2-1.8% (target 0); leaps 0/min on /; ball bigger than the
cat's head when carried; entrance over 6 s; eyes do not read at desk scale (staged model).

---
Older notes (pre-resume, partly superseded):

# Cat status (paused)

Paused at the coordinator's request. Desk concept only. Real tree compiles (`npx tsc --noEmit -p .` clean at pause).

## Phase

Phase 1 (STABLE) has not passed its gate. Phases 2 and 3 must not land until it does.

## What is in the real tree (and deployed, known bad)

- `client/src/components/yarncat/{brain,engine,world}.ts`, `YarnCat.tsx`, `App.tsx`: the liveliness round
  (roam / zoom / perch, watchdog, follow from the screen edge, no scaffolding drawn, diorama mapped to desk
  at the gate); the diorama code is pruned (brain.ts 1535 lines, engine.ts 1023, world.ts 273).
- `client/public/cat/{cat.glb,clips.json}` and `yarncat/anim.ts`: animation round 1 (rotary gallop for
  `run` / `chase_ball`, reworked `trot`, gait picked by ground speed with phase-synced blend, tail moods).
  GLB is 1,439,604 bytes.
- Known problems in this snapshot:
  - The cat hops onto and sits on photos / figures (covers the portrait on /about), lands half over
    media, wanders under the header. This is what reads as "giant / smeared" on the live site.
    Cat size itself is constant at DPR 1 and 2.
  - `getBufferSubData` shows in production self-time at DPR 2 (readback cost).
  - Ball in motion 9-20% (target 30%); follow latency p90 3.6 s (target 2 s).
  - One unexplained single-frame large striped patch seen in a dev capture; not reproduced.

## Only in isolated copies (NOT merged)

- Behaviour agent copy: `/tmp/claude-1000/s/556894559676/scratchpad/sitecopy` (dev server was on 5181).
  Owns brain.ts / engine.ts / world.ts. Work list: yarn in motion, follow latency, cat-occluded bug,
  ASCII ball + thick glyph thread, diorama pruning, fuzz on four routes, then (added later, top priority)
  media and cards not climbable + cat hidden behind media, then readback perf under x4 CPU throttle.
  State at pause (only the diorama pruning has been copied back):
  - Done in the copy on pre-media code, must be re-measured: yarn in motion (50-69% over 120 s, was
    0-24%), ASCII ball + glyph thread + bigger ball, follow latency (p90 0.34-0.86 s per route, one 5.2 s
    outlier on /), no stopping over text, fuzz 145 s on four routes with 0 stuck / 0 flips, drag / treats /
    nap / bat contact / scroll lock re-verified, dev perf 0.9-2.0 ms/frame.
  - Half-done: media not climbable. In: zero-height slabs, no edge hops, perch removed, resting places
    reject media, ball bounces off media, glyphs hidden inside media rects, routing round media, leaps on
    open desk. Last measured (one round before the final edits): stopped behind media 9.8% on / and 5.0%
    on /about (target 0), leaps/min 0.0 and 1.0. Final edits compile but are unmeasured. Missing: inset on
    hide rects, watchdog for "stopped behind media", strip on /, production-build check.
  - Not started: readback perf, production screenshot series at DPR 1 and 2, npm test / build.
  - Do NOT sync the `cacheDir` line in the copy's vite.config.ts.
  - Durable backup of the copy's brain/engine/world.ts and test scripts:
    `/home/itaykadosh/.cache/yarncat-staging/behaviour-copy/`.
- Animation agent copy: `/tmp/claude-1000/s/556894559676/scratchpad/sitecopy-anim` (dev server was on 5182).
  Owns cat.glb / clips.json / anim.ts. Phase 2 work: cat-like model, direct-register walk, sit, proper
  turns, petting clips. Stages finished files in `/home/itaykadosh/.cache/yarncat-staging/phase2/`;
  must not copy back before the Phase 1 gate.
  State at pause (all staged, unfinished, do not merge): model reshaped and repainted (mostly done);
  new walk, 180 and 90 degree turns, new sit, petting clips built but mostly not viewed in the ASCII
  engine; no anim.ts acts for petting yet; verification barely started. GLB 1,301,296 bytes, 44 clips,
  about 194 KB headroom (about 18 KB per clip). Needs from brain/engine: body length 0.850 m (was 0.721,
  cat draws about 15% smaller unless the engine rescales or the tail is shortened), new speeds (walk
  0.348, trot 0.7, run 1.9, chase_ball 1.7, stalk 0.098 m/s), bat reach z 0.202 (was 0.225).
- LIKELY ROOT CAUSE of "zooms in and gets really big" (Phase 1, real tree is affected): procedural bone
  nudges in anim.ts accumulate frame after frame on bones the current clip does not key, so the pose can
  blow up. The staged anim.ts has a fix (`untouch()` before `mixer.update`, to be moved to the top of
  `update()`); port just that fix to the real anim.ts as the first Phase 1 step and confirm with the
  on-screen-size detector.
- The scratchpad can be wiped (it was once already); copies there are not durable.

## Durable

- `scripts/cat/`: numpy GLB pipeline (`glbrig.py`, `author_gaits.py`, diagnostics) and `capture/` harness.
- `/home/itaykadosh/.cache/yarncat-backup/`: cat.glb, clips.json, anim.ts from before animation round 1.

## Next, in order

1. Behaviour agent: finish the media fix (no perch, no slab hops, never stop over media or header, pass
   behind media), verify on the production build at DPR 1 and 2, copy back in one batch.
2. Phase 1 pass on the combined tree: glitch detector (position / yaw / pose pops, flicker, on-screen
   scale within 10%, ball jumps, frames over 50 ms), readback perf, 10 min fuzz on four routes at DPR 1
   and 2 with zero hits, scroll p95 equal to cat off. Report at the gate; coordinator redeploys.
3. Phase 2: merge staged model / clips / animator, polish ASCII face, review strips.
4. Phase 3: petting (hover strokes pet, press-and-pull picks up), then the extra actions list.

## Rules

Headless captures only. No edits outside the cat files. Batch edits (each hot reload shows as a glitch on
the owner's dev page). Test the production build (`npm run build` + `vite preview`), not only dev.
