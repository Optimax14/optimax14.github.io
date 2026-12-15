// a reader on the page for a few minutes (wheel bursts, pauses, long idle, far scrolls), every frame
// recorded: BROWSER=firefox SECS=150 SEED=1 PATHN=/ DPR=1.154 HZ=165 TAG=x
import { createRequire } from "module";
import fs from "fs";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const pw = require("playwright-core");
const E = process.env, B = E.BROWSER || "firefox", HZ = +(E.HZ || 165), SECS = +(E.SECS || 150), PATHN = E.PATHN || "/";
const TAG = E.TAG || `${B}-r`;
let seed = +(E.SEED || 1); const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = B === "firefox" ? await pw.firefox.launch({ headless: true, firefoxUserPrefs: { "layout.frame_rate": HZ } })
  : await pw.chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist"] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1058, height: 1200 }, colorScheme: "dark", deviceScaleFactor: +(E.DPR || 1.154) });
  await ctx.addInitScript(m => { window.__mode = m; }, E.MODE || "");
  await ctx.addInitScript(() => {
    localStorage.setItem("site-theme", "dark");
    if (window.__mode) localStorage.setItem("cat-gpu", window.__mode); else localStorage.removeItem("cat-gpu");
    const native = window.requestAnimationFrame.bind(window), R = (window.__rr = { rows: [], on: false });
    let q = [], going = false;
    const sprite = () => {
      const c = [...document.querySelectorAll(".yarn-layer canvas.yarn-sprite")].find(e => (e.style.zIndex === "15" || e.style.zIndex === "17") && e.style.display !== "none");
      if (!c) return null;
      const m = /translate3d\(([-\d.e]+)px, ?([-\d.e]+)px/.exec(c.style.transform);
      return m ? [+m[1], +m[2], parseFloat(c.style.width), parseFloat(c.style.height)] : null;
    };
    const pump = t => {
      going = false; const c = q; q = [];
      const a = performance.now();
      for (const f of c) { try { f(t); } catch (e) { console.error("raf", e); } }
      const p = window.__catprof;
      if (R.on && !p) R.rows.push([t, performance.now() - a, scrollY, 0, -1e9, 0, 0, "-", "nocat", "-", null, null, 0, 0, 0, 0, ""]);
      if (R.on && p) {
        const s = sprite(), at = p.at();
        R.rows.push([t, performance.now() - a, scrollY, at.x, at.y, p.th(), p.face, p.act, p.activity(), p.gait(), s ? s[0] : null, s ? s[1] : null, s ? s[2] : 0, s ? s[3] : 0, p.held() ? 1 : 0, p.ticks, p.clip, p.sim, p.gl, p.band, p.glyph]);
      }
    };
    window.requestAnimationFrame = f => { q.push(f); if (!going) { going = true; native(pump); } return 1e9; };
  });
  const page = await ctx.newPage();
  page.on("pageerror", e => console.log("ERR", String(e).slice(0, 300)));
  page.on("console", m => { if (/yarncat|raf|DBG/i.test(m.text()) && !/GL Driver/.test(m.text())) console.log("C:", m.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:5183${PATHN}?cat=${E.NOCAT ? "off" : "on"}&catprof`, { waitUntil: "load" });
  if (E.NOCAT) await sleep(6000);
  else await page.waitForFunction(() => window.__catprof && window.__catprof.frames > 3, null, { timeout: 30000 });
  await page.mouse.move(500, 600);
  await page.evaluate(() => { window.__rr.on = true; });
  const docH = await page.evaluate(() => document.documentElement.scrollHeight);
  const t0 = Date.now(); const log = [];
  while (Date.now() - t0 < SECS * 1000) {
    const r = rnd(), el = (Date.now() - t0) / 1000;
    if (r < 0.12) { log.push([el, "idle"]); await sleep(12000 + rnd() * 12000); }
    else if (r < 0.25) {
      // far: a long fling down or back up
      const dir = (await page.evaluate(() => scrollY)) > docH / 2 ? -1 : 1; log.push([el, "fling", dir]);
      for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, dir * 140); await sleep(14 + rnd() * 10); }
      await sleep(800 + rnd() * 2500);
    } else {
      const dir = rnd() < 0.7 ? 1 : -1, n = 3 + Math.floor(rnd() * 10); log.push([el, "burst", dir, n]);
      for (let i = 0; i < n; i++) { await page.mouse.wheel(0, dir * 100); await sleep(16 + rnd() * 30); }
      await sleep(400 + rnd() * 3000);
    }
    if (rnd() < 0.08) { await page.mouse.move(200 + rnd() * 600, 200 + rnd() * 700, { steps: 8 }); }
  }
  const rows = await page.evaluate(() => { window.__rr.on = false; return window.__rr.rows; });

  fs.writeFileSync(`r-${TAG}.json`, JSON.stringify({ hz: HZ, vh: 1200, rows, log }));
  console.log(TAG, "rows", rows.length);
} finally { await browser.close(); }
