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
