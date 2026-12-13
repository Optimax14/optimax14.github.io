// per-frame cost at a high refresh rate: BROWSER=firefox|chrome HZ=165 DPR=1.15 GPUMODE=direct|blit|0 WHAT=walk,yarn,drag SHOT=1
import { createRequire } from "module";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const pw = require("playwright-core");
const E = process.env, B = E.BROWSER || "firefox", HZ = +(E.HZ || 165), PATHN = E.PATHN || "/about";
const TAG = E.TAG || `${B}-${E.GPUMODE || "auto"}-${HZ}hz-dpr${E.DPR || 1}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = B === "firefox" ? await pw.firefox.launch({ headless: true, firefoxUserPrefs: { "layout.frame_rate": HZ } })
  : await pw.chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit"] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1058, height: 1100 }, colorScheme: "dark", deviceScaleFactor: +(E.DPR || 1) });
  await ctx.addInitScript(([mode, hz, chrome]) => {
    localStorage.setItem("site-theme", "dark");
    if (mode) localStorage.setItem("cat-gpu", mode); else localStorage.removeItem("cat-gpu");
    sessionStorage.setItem("yarncat-entered", "1");
    // every animation-frame callback, timed
    const native = window.requestAnimationFrame.bind(window), R = (window.__fr = { on: false, rows: [], cur: 0 });
    let q = [], going = false, next = 0; const per = 1000 / hz;
    const pump = t => {
      if (chrome && t + 0.3 < next) { native(pump); return; }
      next = Math.max(next + per, t - per);
      going = false; const c = q; q = []; const a = performance.now();
      for (const f of c) { try { f(t); } catch (e) { console.error("raf", e); } }
      if (R.on) R.rows.push([t, performance.now() - a, window.__catprof ? window.__catprof.ticks : 0]);
    };
    window.requestAnimationFrame = f => { q.push(f); if (!going) { going = true; native(pump); } return 1e9; };
  }, [E.GPUMODE || "", HZ, B === "chrome"]);
  const page = await ctx.newPage();
  page.on("pageerror", e => console.log("ERR", String(e).slice(0, 300)));
  page.on("console", m => { if (/yarncat|WebGL|shader|raf/i.test(m.text()) && !/debug_renderer|GL Driver/.test(m.text())) console.log("C:", m.text().slice(0, 300)); });
  await page.goto(`http://127.0.0.1:5183${PATHN}?cat=on&catprof`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__catprof && window.__catprof.frames > 3, null, { timeout: 25000 });
  const P = (f, a) => page.evaluate(f, a), F = (n, a) => P(([n, a]) => window.__catprof.force(n, a), [n, a]);
  await sleep(1500);
  console.log(TAG, "gpu:", await P(() => window.__catprof.gpu() + (window.__catprof.blit() ? " (blit)" : " (direct)")), "disp ms", (await P(() => window.__catprof.disp())).toFixed(2));
  console.log(TAG, "load:", await P(() => { const n = performance.getEntriesByType("navigation")[0], fcp = performance.getEntriesByName("first-contentful-paint")[0]; return `load event ${n.loadEventEnd.toFixed(0)} ms, first paint ${fcp ? fcp.startTime.toFixed(0) : "?"} ms; ` + performance.getEntriesByType("resource").filter(r => /cat\.glb|anim\.bin|clips\.json|engine-|GLTFLoader-/.test(r.name)).map(r => `${r.name.split("/").pop()} at ${r.startTime.toFixed(0)} ms, ${r.transferSize || r.encodedBodySize} B`).join("; "); }));
  const run = async (label, ms) => {
    await P(() => { const p = window.__catprof; window.__fr.rows = []; window.__fr.on = true; window.__fr.js0 = p.sim + p.band + p.gl + p.glyph; window.__fr.p0 = [p.sim, p.band, p.gl, p.glyph, p.ticks]; window.__fr.n0 = p.n ? { ...p.n } : null; });
    await sleep(ms);
    const r = await P(hz => {
      const R = window.__fr, p = window.__catprof; R.on = false; const rows = R.rows, n = rows.length;
      const q = (a, f) => { a = [...a].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(f * a.length))] : NaN; };
      const gaps = rows.slice(1).map((r, i) => r[0] - rows[i][0]), dur = rows.map(r => r[1]);
      const per0 = 1000 / hz; let mt = 0, nt = 0, m1 = 0, n1 = 0, mo = 0, no = 0;
      for (let i = 1; i < n - 1; i++) { const late = rows[i + 1][0] - rows[i][0] > per0 * 1.5, tk = rows[i][2] !== rows[i - 1][2], af = !tk && i > 1 && rows[i - 1][2] !== rows[i - 2][2]; if (tk) { nt++; mt += late; } else if (af) { n1++; m1 += late; } else { no++; mo += late; } }
      const cls = `late after: tick ${mt}/${nt} tick+1 ${m1}/${n1} other ${mo}/${no}`;
      const tick = rows.filter((r, i) => i && r[2] !== rows[i - 1][2]).map(r => r[1]), other = rows.filter((r, i) => i && r[2] === rows[i - 1][2]).map(r => r[1]);
      const per = 1000 / hz, T = (rows[n - 1][0] - rows[0][0]) / 1000, tk = p.ticks - R.p0[4];
      const f1 = x => x.toFixed(1);
      return `frames/s ${f1(n / T)} | gap p50 ${f1(q(gaps, .5))} p90 ${f1(q(gaps, .9))} p99 ${f1(q(gaps, .99))} max ${f1(q(gaps, 1))} | missed vsync (gap>${f1(per * 1.5)}) ${f1(100 * gaps.filter(g => g > per * 1.5).length / gaps.length)}% | callback ms p50 ${q(dur, .5).toFixed(2)} p95 ${f1(q(dur, .95))} max ${f1(q(dur, 1))} >4ms ${f1(100 * dur.filter(d => d > 4).length / n)}% | tick frames ${tick.length} (${f1(tk / T)}/s) ms p50 ${f1(q(tick, .5))} p95 ${f1(q(tick, .95))} max ${f1(q(tick, 1))} | other frames ms p50 ${q(other, .5).toFixed(2)} p95 ${f1(q(other, .95))} max ${f1(q(other, 1))} | per tick ms sim ${((p.sim - R.p0[0]) / tk).toFixed(2)} band ${((p.band - R.p0[1]) / tk).toFixed(2)} gl ${((p.gl - R.p0[2]) / tk).toFixed(2)} glyph ${((p.glyph - R.p0[3]) / tk).toFixed(2)} | ${cls} | n ${R.n0 ? Object.keys(p.n).map(k => k + " " + (p.n[k] - R.n0[k])).join(" ") : ""} | perf ${sessionStorage.getItem("perf-level")} ${sessionStorage.getItem("perf-why") || ""}`;
    }, HZ);
    console.log(TAG, label + ":", r);
  };
  const W = E.WHAT || "walk,yarn,drag";
  if (W.includes("rest")) { await F("sit", 40); await sleep(2500); await run("resting", 4000); }
  if (W.includes("walk")) { const iv = setInterval(async () => { try { if (await P(() => window.__catprof.act !== "move")) await F("roam", 0); } catch {} }, 700); await F("roam", 0); await sleep(600); if (E.SHOT) await page.screenshot({ path: `f-${TAG}-walk.png` }); await run("walking", 7000); clearInterval(iv); }
  if (W.includes("skips")) {
    for (const [what, sk] of (E.SKIPS ? JSON.parse(E.SKIPS) : [["roam", ""], ["roam", "band"], ["roam", "place"], ["yarn", ""], ["yarn", "place"], ["yarn", "band"]])) {
      await P(v => window.__catprof.skip(v), sk);
      const iv = setInterval(async () => { try { if (what === "yarn" || await P(() => window.__catprof.act !== "move")) await F(what, 0); } catch {} }, what === "yarn" ? 3000 : 700); await F(what, 0); await sleep(what === "yarn" ? 1200 : 600);
      await run(what + " skip[" + sk + "]", 4500); clearInterval(iv);
    }
    await P(() => window.__catprof.skip(""));
  }
  if (W.includes("yarn")) { const iv = setInterval(() => F("yarn", 0).catch(() => {}), 4000); await F("yarn", 0); await sleep(1200); if (E.SHOT) await page.screenshot({ path: `f-${TAG}-yarn.png` }); await run("playing", 8000); clearInterval(iv); }
  if (W.includes("drag")) {
    await F("sit", 40); await sleep(1500);
    const a = await P(() => { const a = window.__catprof.at(); return { x: a.x, y: a.y - scrollY }; });
    await page.mouse.move(a.x, a.y - 40); await page.mouse.down(); await sleep(250);
    const go = (async () => { for (let i = 0; i < 150; i++) { await page.mouse.move(a.x + 160 * Math.sin(i / 12), a.y - 160 - 70 * Math.sin(i / 7)); await sleep(16); } })();
    await sleep(300); if (E.SHOT) await page.screenshot({ path: `f-${TAG}-drag.png` }); await run("dragging", 3000); await go; await page.mouse.up();
  }
} finally { await browser.close(); }
