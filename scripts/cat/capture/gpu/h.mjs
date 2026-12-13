import { createRequire } from "module"; import fs from "fs";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const { chromium } = require("playwright-core");
const E = process.env, MODE = E.MODE || "shots", THEME = E.THEME || "dark", DPR = +(E.DPR || 1), TAG = E.TAG || `${MODE}-${THEME}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: E.HW ? ["--use-angle=vulkan", "--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist"] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR, colorScheme: THEME });
  await ctx.addInitScript(([t, cat, gpu]) => {
    localStorage.setItem("site-theme", t);
    if (cat) localStorage.setItem("cat-dev", "desk"); else localStorage.removeItem("cat-dev");
    if (gpu) localStorage.removeItem("cat-gpu"); else localStorage.setItem("cat-gpu", "0");
    sessionStorage.setItem("yarncat-entered", "1");
  }, [THEME, !E.NOCAT, !E.CPU]);
  const page = await ctx.newPage();
  page.on("pageerror", e => console.log("ERR", String(e).slice(0, 300)));
  page.on("console", m => { if (m.type() === "error" || m.type() === "warning") console.log("C:", m.text().slice(0, 400)); });
  await page.goto(`http://127.0.0.1:5183${E.PATHN || "/"}?${E.NOCAT ? "" : "cat=desk&"}catprof`, { waitUntil: "load" });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  const task = async () => { const m = (await cdp.send("Performance.getMetrics")).metrics; const g = n => m.find(x => x.name === n).value; return { t: g("TaskDuration"), s: g("ScriptDuration"), l: g("LayoutDuration"), r: g("RecalcStyleDuration"), ts: g("Timestamp") }; };
  const P = f => page.evaluate(f);
  const window10 = async (label, during) => {
    const a = await task(); const acts = {}; let busy = 0, n = 0; const cm = () => E.NOCAT ? 0 : P(() => { const p = window.__catprof; return p.sim + p.band + p.gl + p.glyph; }); const c0 = await cm(); const tk0 = E.NOCAT ? 0 : await P(() => window.__catprof.ticks);
    const t0 = Date.now(); let i = 0;
    while (Date.now() - t0 < 10000) {
      if (during) await during(i++, Date.now() - t0); else await sleep(1000);
      if (!E.NOCAT && (!during || i % 60 === 0)) { const s = await P(() => ({ a: window.__catprof.act, b: window.__catprof.busy })); acts[s.a] = (acts[s.a] || 0) + 1; busy += s.b ? 1 : 0; n++; }
    }
    const b = await task(); const tk1 = E.NOCAT ? 0 : await P(() => window.__catprof.ticks); const c1 = await cm();
    console.log(`${TAG} ${label}: task ${(100 * (b.t - a.t) / (b.ts - a.ts)).toFixed(1)}% script ${(100 * (b.s - a.s) / (b.ts - a.ts)).toFixed(1)}% layout ${(100 * (b.l - a.l) / (b.ts - a.ts)).toFixed(1)}% style ${(100 * (b.r - a.r) / (b.ts - a.ts)).toFixed(1)}% catjs ${((c1 - c0) / 100).toFixed(1)}% ticks/s ${((tk1 - tk0) / 10).toFixed(1)} busy ${busy}/${n} acts ${JSON.stringify(acts)}`);
  };
  const trace = async () => {
        const ev = []; cdp.on("Tracing.dataCollected", d => ev.push(...d.value));
        await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "toplevel", "gpu", "cc", "blink", "viz", "disabled-by-default-devtools.timeline"] } });
        const t0 = Date.now(); let k = 0;
        while (Date.now() - t0 < 4000) { await sleep(100); }
        const done = new Promise(r => cdp.once("Tracing.tracingComplete", r)); await cdp.send("Tracing.end"); await done;
        // self time by event name on the busiest renderer thread
        const names = {}; for (const e of ev) if (e.ph === "M" && e.name === "thread_name") names[e.pid + ":" + e.tid] = e.args.name;
        const by = {}; for (const e of ev) if (e.ph === "X" && e.dur) (by[e.pid + ":" + e.tid] ||= []).push(e);
        for (const [th, list] of Object.entries(by)) {
          if (!/CrRendererMain/.test(names[th] || "")) continue;
          list.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
          const self = {}, stack = [], chains = {}; let total = 0;
          for (const e of list) {
            while (stack.length && stack[stack.length - 1].ts + stack[stack.length - 1].dur <= e.ts) stack.pop();
            if (stack.length) self[stack[stack.length - 1].name] -= e.dur; else total += e.dur;
            self[e.name] = (self[e.name] || 0) + e.dur; stack.push(e);
            if (/WaitForGetOffset|ProduceCanvasResource/.test(e.name)) { const k = "@" + e.name.split("::").pop() + " < " + stack.slice(-6, -1).map(x => x.name.split("::").pop() + (x.args?.data?.functionName ? ":" + x.args.data.functionName : "")).join(" < "); chains[k] = (chains[k] || 0) + e.dur; }
          }
          for (const nm of ["Canvas2DResourceProviderSharedImage::ProduceCanvasResource", "CommandBufferProxyImpl::WaitForGetOffset"]) { const d = list.filter(e => e.name === nm).map(e => e.dur / 1000).sort((a, b) => a - b); if (d.length) console.log(nm.split("::").pop(), "n", d.length, "median ms", d[d.length >> 1].toFixed(2), "max", d[d.length - 1].toFixed(1), "over 5ms:", d.filter(x => x > 5).length, "sum of those", d.filter(x => x > 5).reduce((a, b) => a + b, 0).toFixed(0)); }
          const top = Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 22).map(([n, v]) => `${n} ${(v / 40000).toFixed(1)}%`);
          console.log(Object.entries(chains).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, v]) => `${(v / 40000).toFixed(1)}% ${n}`).join("\n")); console.log(TAG, names[th], "total", (total / 40000).toFixed(1) + "%", "\n  " + top.join("\n  "));
        }
  };
  const scrollTest = async () => {
        await page.mouse.move(700, 450);
        await P(() => { const d = (window.__ft = []); let l = 0; window.__ftOn = true; const f = t => { if (l) d.push(t - l); l = t; if (window.__ftOn) requestAnimationFrame(f); }; requestAnimationFrame(f); });
        let dir = 1, k = 0;
        await window10("scrolling", async () => { await page.mouse.wheel(0, 60 * dir); await sleep(16); if (++k % 45 === 0) dir = -dir; });
        console.log(TAG, "scroll frames", JSON.stringify(await P(() => { window.__ftOn = false; const d = window.__ft.slice(5).sort((a, b) => a - b), q = x => +d[Math.min(d.length - 1, d.length * x | 0)].toFixed(1); return { fps: +(1000 / (d.reduce((a, b) => a + b, 0) / d.length)).toFixed(1), p50: q(0.5), p95: q(0.95), max: q(1) }; })));
      };
  if (E.NOCAT) { await sleep(4000); await page.mouse.move(700, 450); if (E.THROTTLE) await cdp.send("Emulation.setCPUThrottlingRate", { rate: +E.THROTTLE }); if (E.WHAT === "trace") await trace(); else if (E.WHAT === "scroll") { await window10("nocat"); await scrollTest(); } else { await window10("nocat"); await sleep(12000); await window10("nocat idle>20s"); } }
  else {
    await page.waitForFunction(() => window.__catprof && window.__catprof.frames > 3, null, { timeout: 20000 }).catch(async () => console.log("no frames", await page.evaluate(() => JSON.stringify([!!window.__catprof, window.__catprof && window.__catprof.frames, window.__catprof && window.__catprof.ticks, document.querySelectorAll(".yarn-layer canvas").length, document.hidden]))));
    console.log(TAG, "gpu:", await P(() => window.__catprof.gpu()));
    const rect = () => P(() => { const c = [...document.querySelectorAll(".yarn-layer canvas.yarn-sprite")]; const el = c.find(e => e.style.zIndex === "15" || e.style.zIndex === "17"); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    const rest = async (ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await P(() => !window.__catprof.busy)) return true; await sleep(300); } return false; };
    if (MODE === "shots") {
      const both = async name => {
        await P(() => { window.__catprof.freeze = true; }); await sleep(900);
        const r = await rect(); const clip = { x: Math.max(0, r.x - 20), y: Math.max(0, r.y - 20), width: Math.min(1440, r.w + 40), height: Math.min(900 - Math.max(0, r.y - 20), r.h + 40) };
        await page.screenshot({ path: `${TAG}-${name}-gpu.png`, clip });
        await P(() => window.__catprof.setGpu(false)); await sleep(1200);
        await page.screenshot({ path: `${TAG}-${name}-cpu.png`, clip });
        await P(() => window.__catprof.setGpu(true)); await sleep(500);
        console.log(TAG, name, "act", await P(() => window.__catprof.act), "gpu", await P(() => window.__catprof.gpu()), JSON.stringify(clip));
        await P(() => { window.__catprof.freeze = false; });
      };
      console.log("rested", await rest());
      await both("rest");
      // walking: called across the page (over the words)
      const r0 = await rect();
      await P(() => dispatchEvent(new CustomEvent("yarncat:summon", { detail: { x: 760, y: 150 } })));
      await sleep(700);
      await both("walk");
      await sleep(600); await both("walk2");
      console.log("rested", await rest(20000));
      const r = await rect(); const cx = r.x + r.w / 2, cy = r.y + r.h * 0.72;
      await page.mouse.move(cx - 30, cy); await sleep(100); await page.mouse.move(cx, cy); await sleep(1300); await page.mouse.move(cx + 2, cy);
      await page.mouse.down(); for (let i = 1; i <= 20; i++) { await page.mouse.move(cx + i * 5, cy - i * 9); await sleep(16); }
      await sleep(900);
      await both("held");
      await page.mouse.up();
    } else {
      const F = (n, a) => page.evaluate(([n, a]) => window.__catprof.force(n, a), [n, a]);
      const W = E.WHAT || "rest,sleep,walk,yarn,drag";
      if (E.THROTTLE) await cdp.send("Emulation.setCPUThrottlingRate", { rate: +E.THROTTLE });
      await page.mouse.move(700, 450);
      if (W.includes("rest")) { await F("sit", 40); await sleep(2500); await window10("resting (sit, 6 fps)"); }
      if (W.includes("sleep")) { await F("sleep", 40); await sleep(2500); await window10("sleeping (2 fps)"); }
      if (W.includes("walk")) { let k = 0; await F("roam", 0); await sleep(500); await window10("walking (roam)", async (i, t) => { if (t >= k * 2500) { k++; if (await P(() => window.__catprof.act !== "move")) await F("roam", 0); } await sleep(100); }); }
      if (W.includes("yarn")) { let k = 0; await window10("playing (yarn)", async (i, t) => { if (t >= k * 4000) { k++; await F("yarn", 0); } await sleep(100); }); }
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
        console.log("held act", await P(() => window.__catprof.act));
        await window10("dragging", async (i, t) => { const a = t / 400; await page.mouse.move(700 + Math.cos(a) * 250, 450 + Math.sin(a) * 150); await sleep(14); });
        await page.mouse.up();
      }
      if (W.includes("hide")) {
        await F("sit", 60); await sleep(2500);
                console.log("--- all shown"); await trace();
        await page.evaluate(() => { document.querySelector(".yarn-band").style.display = "none"; }); await sleep(300);
        console.log("--- band hidden"); await trace();
        await page.evaluate(() => { const c = document.querySelectorAll(".yarn-layer canvas.yarn-sprite"); window.__c = c; c[1].style.display = "none"; }); await sleep(300);
        console.log("--- + ball hidden"); await trace();
        await page.evaluate(() => { window.__c[3].style.display = "none"; }); await sleep(300);
        console.log("--- + cat 2D hidden"); await trace();
      }
      if (W.includes("trace")) {
        const what = E.TRACE || "walk";
        if (what === "sit") { await F("sit", 40); await sleep(2500); } else { await F(what, 0); await sleep(600); }
        await trace();
      }
      if (W.includes("scroll")) await scrollTest();
    }
  }
} finally { await browser.close(); }
