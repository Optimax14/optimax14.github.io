// liveliness sampler: env SECS, FUZZ=1 adds random scrolls / pointer / resize / drags / route changes
const E = process.env, SECS = +(E.SECS || 120), FUZZ = !!E.FUZZ;
await page.evaluate(() => { window.__s = []; window.__k = []; window.__b = { wall: 0, slab: 0, frames: 0 }; const y = () => window.__yarncat;
  const hook = () => { const Y = y(); if (!Y) return; const b = Y.ball; if (b.__h) return; b.__h = 1;
    const k0 = b.kick.bind(b); b.kick = (vx, vz, vh) => { window.__k.push([performance.now(), Math.hypot(vx, vz) / Y.env.L, Y.cat.act, 0]); return k0(vx, vz, vh); };
    const s0 = b.step.bind(b); b.step = (dt, env) => { const x = b.x, z = b.z, vx = b.vx, vz = b.vz; s0(dt, env); const sp = Math.hypot(vx, vz);
      if (sp > env.L * 0.3 && (b.vx * vx + b.vz * vz) < 0) { const last = window.__k[window.__k.length - 1]; const txt = b.x === x && b.z === z && !Y.world.slabAt(x + vx * dt, z + vz * dt); if (txt) window.__b.wall++; else window.__b.slab++; if (last && performance.now() - last[0] < 250) last[3] = txt ? 1 : 2; } }; };
  setInterval(() => { hook(); const Y = y(); if (!Y || !Y.cat.s && !Y.cat.air) return; const c = Y.cat, w = Y.world, L = Y.env.L, p = c.pt(), b = Y.ball, bp = b.s || b.fall ? b.pts(Y.world).c : { x: 0, y: 0 };
    const box = w.catBox(p, L); const tc = w.textCover(box); const bc = c.held() ? 0 : w.blockCover(w.bodyBox(p, L, c.th), null);
    const hdr = (p.y - scrollY) < w.headerBottom + 4 && p.y - scrollY > -L * 0.1 ? 1 : 0;
    window.__s.push([performance.now(), c.activity, c.air ? "air" : c.act, Y.anim.clipTime().name, p.x, p.y - scrollY, b.speed / L, bp.x, bp.y, c.stuck | 0, c.held() ? 1 : 0, document.hidden ? 1 : 0, tc, bc, hdr, c.s ? c.s.kind : "", bp.y - scrollY, scrollY, Y.prof.faded || 0]); }, 100); });
const t0 = Date.now(); const rnd = (a, b) => a + Math.random() * (b - a); const lat = [];
if (!FUZZ) await page.mouse.move(720, 450);
const inView = () => page.evaluate(() => { const Y = window.__yarncat; if (!Y || !Y.cat.s && !Y.cat.air) return null; const c = Y.cat, p = c.pt(); return { ok: !c.held() && p.y - scrollY > 60 && p.y - scrollY < innerHeight - 2, a: c.activity, act: c.air ? "air" : c.act, held: c.held() || c.activity === "held" || c.activity === "dropped", dy: Math.round(p.y - scrollY) }; });
while (Date.now() - t0 < SECS * 1000) {
  if (!FUZZ) { await page.waitForTimeout(1000); continue; }
  const r = Math.random();
  if (r < 0.3) { const n = (rnd(2, 12)) | 0, dy = rnd(-1, 1) > -0.3 ? rnd(40, 400) : -rnd(40, 400); const pre = await inView(); const sy0 = await page.evaluate(() => scrollY); for (let i = 0; i < n; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(rnd(16, 120)); }
    // latency until the cat is in view again
    const ts = Date.now(); let st = null, first = null; while (Date.now() - ts < 8000) { st = await inView(); if (!first) first = st; if (st && st.ok) break; await page.waitForTimeout(40); } const sy1 = await page.evaluate(() => scrollY);
    lat.push({ ms: st && st.ok ? Date.now() - ts : 8000, held: !!(pre && pre.held || first && first.held), pre: pre ? pre.a + "/" + pre.act : "", at: first ? first.a + "/" + first.act + " dy" + first.dy : "", scrolled: Math.round(sy1 - sy0) }); }
  else if (r < 0.6) { await page.mouse.move(rnd(20, 1420), rnd(80, 880), { steps: (rnd(3, 25)) | 0 }); await page.waitForTimeout(rnd(100, 1500)); }
  else if (r < 0.68) { const c = await page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(); return [p.x, p.y - scrollY - Y.env.L * 0.25]; }); await page.mouse.move(c[0], c[1], { steps: 4 }); await page.waitForTimeout(120); await page.mouse.down(); for (let i = 0; i < 6; i++) { await page.mouse.move(rnd(50, 1390), rnd(100, 850), { steps: 5 }); await page.waitForTimeout(80); } await page.mouse.up(); await page.waitForTimeout(rnd(300, 1500)); }
  else if (r < 0.74) { await page.setViewportSize({ width: (rnd(900, 1500)) | 0, height: (rnd(600, 950)) | 0 }); await page.waitForTimeout(800); await page.setViewportSize({ width: 1440, height: 900 }); }
  else if (r < 0.8) { const to = ["/", "/research", "/about", "/publications"][(Math.random() * 4) | 0]; await page.evaluate(h => { const a = [...document.querySelectorAll("a")].find(a => a.getAttribute("href") === h); if (a) a.click(); }, to); await page.waitForTimeout(1500); }
  else if (r < 0.84) { await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }); await page.waitForTimeout(1200); await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }); }
  else if (r < 0.88) await page.evaluate(() => dispatchEvent(new CustomEvent(Math.random() < 0.5 ? "yarncat:yarn" : "yarncat:treats")));
  else await page.waitForTimeout(rnd(500, 3000));
}
const { S, K, B } = await page.evaluate(() => ({ S: window.__s, K: window.__k, B: window.__b }));
const n = S.length, fr = (f, T = S) => (T.filter(f).length / Math.max(1, T.length) * 100).toFixed(1) + "%", frac = f => (S.filter(f).length / n * 100).toFixed(0) + "%";
const loco = r => r[2] === "move" || r[2] === "air" || r[2] === "prep" || r[2] === "land" || r[2] === "pounce" || /^turn/.test(r[2]);
const still = r => !loco(r) && !r[10] && r[2] !== "held" && r[2] !== "fall" && r[1] !== "held" && r[5] > 0 && r[5] < 900;
const hist = {}; for (const r of S) hist[r[1]] = (hist[r[1]] || 0) + 1; const acts = {}; for (const r of S) acts[r[2]] = (acts[r[2]] || 0) + 1;
const pc = (o, N = n) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / N * 100).toFixed(0)}`).join(", ");
let dist = 0, bdist = 0, tele = 0; for (let i = 1; i < n; i++) { const d = Math.hypot(S[i][4] - S[i - 1][4], S[i][5] - S[i - 1][5]); if (d < 150) dist += d; const bd = Math.hypot(S[i][7] - S[i - 1][7], S[i][8] - S[i - 1][8]); if (bd < 200) bdist += bd; else tele++; }
const cells = new Set(S.filter(r => r[5] > 0 && r[5] < 900).map(r => (Math.min(2, (r[4] / 480) | 0)) + "," + (Math.min(2, (r[5] / 300) | 0))));
const mins = (S[n - 1][0] - S[0][0]) / 60000;
const runs = S.filter((r, i) => r[3] === "run" && (!i || S[i - 1][3] !== "run")).length + S.filter((r, i) => r[3] === "chase_ball" && (!i || S[i - 1][3] !== "chase_ball")).length;
const hops = S.filter((r, i) => r[2] === "air" && (!i || S[i - 1][2] !== "air")).length; const pounces = S.filter((r, i) => r[2] === "pounce" && (!i || S[i - 1][2] !== "pounce")).length;
const naps = S.filter((r, i) => r[2] === "sleep" && (!i || S[i - 1][2] !== "sleep")).length;
let ep = 0, i0 = 0; for (let i = 1; i < n; i++) { const tr = loco(S[i]) && !S[i][10] && !S[i][11]; if (!tr) { i0 = i; continue; } if (S[i][0] - S[i0][0] > 3000) { let mv = 0; for (let k = i0 + 1; k <= i; k++) mv += Math.hypot(S[k][4] - S[k - 1][4], S[k][5] + S[k][17] - S[k - 1][5] - S[k - 1][17]); if (mv < 12) { ep++; console.log("  stuck:", S[i].slice(1, 4).join("/"), "at", S[i][4] | 0, S[i][5] | 0); } i0 = i; } }
let flips = 0; for (let i = 20; i < n; i++) { let c = 0; for (let k = i - 19; k <= i; k++) if (S[k][2] !== S[k - 1][2]) c++; if (c > 8) { flips++; console.log("  flip:", S.slice(i - 19, i + 1).map(r => r[2]).join(">")); i += 20; } }
const q = a => { a = a.slice().sort((x, y) => x - y); return a.length ? { n: a.length, med: a[a.length >> 1], p90: a[Math.min(a.length - 1, (a.length * 0.9) | 0)], max: a[a.length - 1] } : null; };
const St = S.filter(still);
const occF = St.filter(r => r[18] > 0.08); console.log(" drawn-over-words (>8% of the cat's cells faded, still):", (occF.length / n * 100).toFixed(2) + "%", JSON.stringify(occF.slice(0, 3).map(r => [r[1], r[2], r[4] | 0, r[5] | 0, +r[18].toFixed(2)])));
const occT = St.filter(r => r[12] > 0.05), occB = St.filter(r => r[13] > 0.005), occH = St.filter(r => r[14]);
const Mv = S.filter(r => !still(r) && !r[10] && r[2] !== "held" && r[2] !== "fall" && r[1] !== "held"); console.log(" behind media (body box over a card/picture/video, not held): stopped", (occB.length / n * 100).toFixed(2) + "%", "moving", (Mv.filter(r => r[13] > 0.005).length / n * 100).toFixed(2) + "%", "of all samples; fully hidden (>60% of cells) moving", (Mv.filter(r => r[18] > 0.6).length / n * 100).toFixed(2) + "%");
console.log(JSON.stringify({ secs: (mins * 60) | 0, locomotion: frac(loco), ballMoving: frac(r => r[6] > 0.08), catPxPerMin: (dist / mins) | 0, ballPxPerMin: (bdist / mins) | 0, areas: cells.size + "/9", runBurstsPerMin: (runs / mins).toFixed(1), leapsPerMin: ((hops + pounces) / mins).toFixed(1), naps, sleepPct: frac(r => r[2] === "sleep" || r[2] === "loaf" || r[2] === "knead"), watchdogFires: S[n - 1][9], stuckEpisodes: ep, flipEpisodes: flips, offscreen: frac(r => r[5] < 0 || r[5] > 900) }));
console.log(" occlusion (of all samples): stillOnText", (occT.length / n * 100).toFixed(2) + "%", "stillOnContent", (occB.length / n * 100).toFixed(2) + "%", "stillUnderHeader", (occH.length / n * 100).toFixed(2) + "%", "still n", St.length);
{ const ob = {}; for (const r of occB) { const k = r[1] + "/" + r[2]; ob[k] = (ob[k] || 0) + 1; } let run = 0, long = 0; for (const r of S) { if (still(r) && r[13] > 0.005) { run++; if (run === 4) long += 4; else if (run > 4) long++; } else run = 0; } console.log("   stopped behind media by act:", JSON.stringify(ob), "| held >=0.4s:", (long / n * 100).toFixed(2) + "%"); }
const oc = {}; for (const r of [...occT, ...occB]) { const k = r[1] + "/" + r[2] + "/" + r[15]; oc[k] = (oc[k] || 0) + 1; } if (Object.keys(oc).length) console.log("   occluded where:", JSON.stringify(oc), "eg", JSON.stringify([...occT, ...occB].slice(0, 3).map(r => [r[1], r[2], r[4] | 0, r[5] | 0, +r[12].toFixed(2), +r[13].toFixed(2)])));
const Y = S.filter(r => r[1] === "yarn"); const ya = {}; for (const r of Y) ya[r[2]] = (ya[r[2]] || 0) + 1;
console.log(" yarn:", fr(r => r[1] === "yarn"), "of time; inside yarn: ballMoving", fr(r => r[6] > 0.08, Y), "acts:", pc(ya, Math.max(1, Y.length)));
console.log(" kicks/min", (K.length / mins).toFixed(1), "speeds L/s", JSON.stringify(q(K.map(k => +k[1].toFixed(1)))), "reversedAtOnce text", K.filter(k => k[3] === 1).length, "slab", K.filter(k => k[3] === 2).length, "| bounces text", B.wall, "slab/edge", B.slab, "| ball offview", frac(r => r[16] < 0 || r[16] > 900), "ballJumps>200px", tele);
if (lat.length) { const good = lat.filter(l => !l.held); console.log(" followLatencyMs all", JSON.stringify(q(lat.map(l => l.ms))), "exclHeld", JSON.stringify(q(good.map(l => l.ms)))); for (const l of lat.filter(l => l.ms > 1500)) console.log("   slow:", JSON.stringify(l)); }
console.log(" activity:", pc(hist)); console.log(" act:", pc(acts));
