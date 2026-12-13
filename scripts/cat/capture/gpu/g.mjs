// glitch scan + strips, Chrome or Firefox: BROWSER=firefox|chrome PATHN=/about THEME=dark CPU=1 WHAT=rest,walk,yarn,drag STRIPS=1
import { createRequire } from "module";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const pw = require("playwright-core");
const E = process.env, B = E.BROWSER || "firefox", THEME = E.THEME || "dark", PATHN = E.PATHN || "/about";
const TAG = E.TAG || `${B}-${E.CPU ? "cpu" : "gpu"}-${PATHN.replace(/\W/g, "") || "home"}-${THEME}${E.HZ ? "-" + E.HZ + "hz" : ""}${E.DPR ? "-dpr" + E.DPR : ""}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = B === "firefox" ? await pw.firefox.launch({ headless: true })
  : await pw.chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", ...(E.HZ ? ["--disable-gpu-vsync", "--disable-frame-rate-limit"] : [])] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: THEME, deviceScaleFactor: +(E.DPR || 1) });
  // a display of HZ refreshes a second: the browser runs uncapped, and frames are let through at that rate
  if (E.HZ && E.HZ !== "max") await ctx.addInitScript(hz => {
    const native = window.requestAnimationFrame.bind(window), per = 1000 / hz; let next = 0, q = [], going = false;
    const pump = t => { if (t + 0.3 < next) { native(pump); return; } next = Math.max(next + per, t - per); going = false; const c = q; q = []; for (const f of c) { try { f(t); } catch (e) { if (!window.__rafErr) { window.__rafErr = 1; console.error("yarncat-test rAF callback threw: " + (e && e.stack || e)); } } } };
    window.requestAnimationFrame = f => { q.push(f); if (!going) { going = true; native(pump); } return 1e9; };
  }, +E.HZ);
  await ctx.addInitScript(([t, gpu]) => {
    localStorage.setItem("site-theme", t); localStorage.setItem("cat-dev", "desk");
    if (gpu) localStorage.removeItem("cat-gpu"); else localStorage.setItem("cat-gpu", "0");
    sessionStorage.setItem("yarncat-entered", "1");
  }, [THEME, !E.CPU]);
  const page = await ctx.newPage();
  page.on("pageerror", e => console.log("ERR", String(e).slice(0, 300)));
  page.on("console", m => { if (/yarncat|WebGL|shader/i.test(m.text()) || m.type() === "error" && !/debug_renderer|GL Driver/.test(m.text())) console.log("C:", m.text().slice(0, 300)); });
  await page.goto(`http://127.0.0.1:5183${PATHN}?cat=desk&catprof`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__catprof && window.__catprof.frames > 3, null, { timeout: 25000 }).catch(async e => { console.log("NO FRAMES", await page.evaluate(() => { const p = window.__catprof; return new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 500) requestAnimationFrame(f); else r(JSON.stringify({ hidden: document.hidden, raf500: n, frames: p.frames, ticks: p.ticks, act: p.act, disp: p.disp() })); }; requestAnimationFrame(f); setTimeout(() => r("raf dead; hidden=" + document.hidden + " ticks=" + p.ticks), 1500); }); return JSON.stringify(p ? { frames: p.frames, ticks: p.ticks, act: p.act, busy: p.busy, disp: p.disp() } : null); })); throw e; });
  const P = (f, a) => page.evaluate(f, a);
  const F = (n, a) => P(([n, a]) => window.__catprof.force(n, a), [n, a]);
  await sleep(1500);
  console.log(TAG, "gpu path:", await P(() => window.__catprof.gpu() + (window.__catprof.blit() ? " (blit)" : "")));
  const start = () => P(() => {
    const p = window.__catprof, S = (window.__scan = { on: true, rows: [], js0: p.sim + p.band + p.gl + p.glyph, tk0: p.ticks, t0: performance.now() });
    p.worst = 0;
    const sprite = () => { const c = [...document.querySelectorAll(".yarn-layer canvas.yarn-sprite")].filter(e => (e.style.zIndex === "15" || e.style.zIndex === "17") && e.style.display !== "none"); const el = c[0]; if (!el) return null; const m = /translate3d\(([-\d.e]+)px,\s*([-\d.e]+)px/.exec(el.style.transform); return m ? [+m[1], +m[2], c.length] : null; };
    const f = t => {
      if (!S.on) return; requestAnimationFrame(f);
      const s = p.snap(), a = p.at(), sp = sprite();
      S.rows.push([t, sp ? sp[0] : NaN, sp ? sp[1] : NaN, s ? s.ox : NaN, s ? s.oy : NaN, s ? s.fx : NaN, s ? s.fy : NaN, a.x, a.y, p.held() ? 1 : 0, sp ? sp[2] : 0, p.cells, s ? s.sx : NaN, s ? s.sy : NaN, p.act]);
    };
    requestAnimationFrame(f);
  });
  const head = await P(() => { const L = Math.min(280, Math.max(180, document.documentElement.clientWidth * 0.185)); return L * 0.7; });
  const strip = async name => {
    if (!E.STRIPS) return;
    const r = await P(() => { const a = window.__catprof.at(); return { x: a.x, y: a.y - scrollY }; });
    const clip = { x: Math.max(0, Math.min(1440 - 420, r.x - 210)), y: Math.max(0, Math.min(900 - 360, r.y - 250)), width: 420, height: 360 };
    for (let i = 0; i < 6; i++) { await page.screenshot({ path: `st-${TAG}-${name}-${i}.png`, clip }); await sleep(120); }
  };
  const W = E.WHAT || "rest,walk,yarn,drag";
  // every frame the compositor makes, for a moment (Chrome only): CAST=1
  const cast = async (name, ms) => {
    if (!E.CAST || B !== "chrome") return;
    const cdp = await ctx.newCDPSession(page), fs = await import("fs"); const frames = [];
    cdp.on("Page.screencastFrame", f => { frames.push(f); cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
    await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
    await sleep(ms); await cdp.send("Page.stopScreencast"); await cdp.detach();
    const pick = frames.slice(2, 26); pick.forEach((f, i) => fs.writeFileSync(`cast-${TAG}-${name}-${String(i).padStart(2, "0")}.png`, Buffer.from(f.data, "base64")));
    const ts = pick.map(f => f.metadata.timestamp * 1000), d = ts.slice(1).map((t, i) => (t - ts[i]).toFixed(1));
    fs.writeFileSync(`cast-${TAG}-${name}.json`, JSON.stringify({ dpr: +(E.DPR || 1), at: await P(() => { const a = window.__catprof.at(); return [a.x, a.y - scrollY]; }) }));
    console.log(TAG, "cast", name, frames.length, "frames; gaps ms", d.join(" "), "at", JSON.stringify(await P(() => { const a = window.__catprof.at(); return [a.x | 0, (a.y - scrollY) | 0]; })));
  };
  await page.mouse.move(700, 450);
  // (the head-room constant is passed through the stop call)
  const run = async (label, secs, during) => { await start(); const t0 = Date.now(); let i = 0; while (Date.now() - t0 < secs * 1000) { if (during) await during(i++, Date.now() - t0); else await sleep(250); } await P(h => { window.__catprofHead = h; }, head); await stop2(label); };
  const stop2 = label => P(([label, head]) => window.__scanStop(label, head), [label, head]).then(s => console.log(TAG, s));
  // install the analyser once (same code as `stop` above, with the head-room passed in)
  await P(() => { window.__scanStop = (label, head) => {
    const p = window.__catprof, S = window.__scan; S.on = false;
    const R = S.rows, secs = (performance.now() - S.t0) / 1000, q = (a, x) => a.length ? a[Math.min(a.length - 1, a.length * x | 0)] : NaN;
    const gaps = []; for (let i = 1; i < R.length; i++) gaps.push(R[i][0] - R[i - 1][0]); const gs = gaps.slice().sort((a, b) => a - b);
    let off = 0, pops = 0, maxPop = 0, n = 0, osc = 0, acts = 0, tele = 0; const lag = [];
    for (let i = 2; i < R.length; i++) {
      const a = R[i - 2], b = R[i - 1], c = R[i];
      if (c[14] !== b[14]) acts++;
      if (!c[9] && !a[9] && c[1] === a[1] && c[2] === a[2] && (b[1] !== c[1] || b[2] !== c[2])) osc++;
      if (!c[9] && !b[9] && Math.hypot(c[7] - b[7], c[8] - b[8]) > 45 && gaps[i - 1] < 60) tele++;
    }
    for (let i = 1; i < R.length; i++) {
      const r = R[i], o = R[i - 1]; if (Number.isNaN(r[1]) || Number.isNaN(r[3]) || Number.isNaN(o[1]) || Number.isNaN(o[3])) continue; n++;
      const hd = p.gpu() && !p.blit() ? 0 : head;
      if (!r[9] && (Math.abs(r[1] - r[3]) > 0.6 || Math.abs(r[2] - (r[4] - hd)) > 0.6)) off++;
      const fx = r[1] + r[5] - r[3], fy = r[2] + hd + r[6] - r[4], gx = o[1] + o[5] - o[3], gy = o[2] + hd + o[6] - o[4];
      const d = Math.hypot(fx - gx, fy - gy), move = Math.hypot(r[7] - o[7], r[8] - o[8]);
      if (!r[9] && !o[9] && d > 30 && d > move * 3 + 12 && gaps[i - 1] < 60) { pops++; if (d > maxPop) maxPop = d; }
      if (!r[9]) lag.push(Math.hypot(r[7] - r[5], r[8] - r[6]));
    }
    // while the cat walks: on how many display frames the sprite moved, and by how much
    let mv = 0, mvN = 0; const steps = [];
    for (let i = 1; i < R.length; i++) { const r = R[i], o = R[i - 1]; if (r[14] !== "move" || o[14] !== "move" || r[9] || Number.isNaN(r[1]) || Number.isNaN(o[1])) continue; mvN++; const d = Math.hypot(r[1] - o[1], r[2] - o[2]); if (d > 0) { mv++; steps.push(d); } }
    steps.sort((a, b) => a - b);
    label += ` [walking frames ${mvN}: sprite moved on ${mvN ? (100 * mv / mvN).toFixed(0) : 0}%, step px p50 ${q(steps, 0.5).toFixed(1)} p95 ${q(steps, 0.95).toFixed(1)} max ${q(steps, 1).toFixed(1)}]`;
    lag.sort((a, b) => a - b);
    return `${label}: fps ${(R.length / secs).toFixed(1)} frame ms p50 ${q(gs, 0.5).toFixed(1)} p95 ${q(gs, 0.95).toFixed(1)} max ${q(gs, 1).toFixed(0)} | >34ms ${gaps.filter(g => g > 34).length} >100ms ${gaps.filter(g => g > 100).length} | cat ticks/s ${((p.ticks - S.tk0) / secs).toFixed(1)} js ${((p.sim + p.band + p.gl + p.glyph - S.js0) / secs / 10).toFixed(1)}% worst ${p.worst.toFixed(1)}ms | picture lag px p50 ${q(lag, 0.5).toFixed(1)} max ${q(lag, 1).toFixed(1)} | pops ${pops} (max ${maxPop.toFixed(0)}px) | sprite back-and-forth ${osc} | cat jumps>45px ${tele} | act changes/s ${(acts / secs).toFixed(1)} | cells ${p.cells} | perf ${sessionStorage.getItem("perf-level")}`;
  }; });
  if (W.includes("cmp")) {
    // the same frozen pose drawn by the GPU path and by the CPU path
    const both = async name => {
      await P(() => { window.__catprof.freeze = true; }); await sleep(700);
      const r = await P(() => { const a = window.__catprof.at(); return { x: a.x, y: a.y - scrollY }; });
      const clip = { x: Math.max(0, Math.min(1440 - 420, r.x - 210)), y: Math.max(0, Math.min(900 - 360, r.y - 250)), width: 420, height: 360 };
      await page.screenshot({ path: `cm-${TAG}-${name}-gpu.png`, clip });
      await P(() => window.__catprof.setGpu(false)); await sleep(1200);
      await page.screenshot({ path: `cm-${TAG}-${name}-cpu.png`, clip });
      await P(() => window.__catprof.setGpu(true)); await sleep(500);
      await P(() => { window.__catprof.freeze = false; });
    };
    await F("sit", 40); await sleep(2500); await both("rest");
    await F("roam", 0); await sleep(1200); await both("walk");
  }
  if (W.includes("rest")) { await F("sit", 40); await sleep(2500); await run("resting", 6); await strip("rest"); }
  if (W.includes("walk")) { await F("roam", 0); await sleep(400); let k = 0; await run("walking", 8, async (i, t) => { if (t >= k * 2000) { k++; if (await P(() => window.__catprof.act !== "move")) await F("roam", 0); } await sleep(100); }); await F("roam", 0); await sleep(700); await strip("walk"); await cast("walk", 700); }
  if (W.includes("yarn")) { await F("yarn", 0); await sleep(400); let k = 0; await run("playing", 8, async (i, t) => { if (t >= k * 4000) { k++; await F("yarn", 0); } await sleep(100); }); await F("yarn", 0); await sleep(1500); await strip("yarn"); }
  if (W.includes("drag")) {
    for (let tries = 0; tries < 4; tries++) {
      await F("sit", 40); await sleep(2500);
      const p = await P(() => { const q = window.__catprof.at(); return { x: q.x, y: q.y - scrollY }; });
      let cx = p.x, cy = p.y - 40;
      await page.mouse.move(cx - 30, cy); await sleep(1500);
      find: for (const dy of [-40, -60, -25, -80, -100]) for (const dx of [0, -14, 14, -28, 28]) { await page.mouse.move(p.x + dx, p.y + dy); await sleep(60); if (await P(() => document.documentElement.classList.contains("yarn-grab"))) { cx = p.x + dx; cy = p.y + dy; break find; } }
      await page.mouse.down(); await sleep(200);
      if (await P(() => window.__catprof.act === "held")) break;
      await page.mouse.up(); await F("roam", 0); await sleep(3500);
    }
    console.log(TAG, "held:", await P(() => window.__catprof.act));
    await run("dragging", 8, async (i, t) => { const a = t / 400; await page.mouse.move(700 + Math.cos(a) * 250, 450 + Math.sin(a) * 150); await sleep(14); });
    if (E.STRIPS) { const clip = { x: 380, y: 130, width: 640, height: 560 }; for (let i = 0; i < 6; i++) { const a = i * 0.9; await page.mouse.move(700 + Math.cos(a) * 200, 450 + Math.sin(a) * 120, { steps: 4 }); await page.screenshot({ path: `st-${TAG}-drag-${i}.png`, clip }); } }
    if (E.CAST) { const mv = (async () => { for (let i = 0; i < 40; i++) { await page.mouse.move(500 + i * 9, 300 + Math.sin(i / 4) * 80); await sleep(14); } })(); await cast("drag", 600); await mv; }
    await page.mouse.up();
  }
} finally { await browser.close(); }
