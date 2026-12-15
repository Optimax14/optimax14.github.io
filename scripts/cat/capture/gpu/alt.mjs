// cat work on/off in alternating windows, same page state: BROWSER=firefox PATHN=/ SY=1800 WHAT=roam|yarn SKIPSET="band,render,blit,place"
import { createRequire } from "module";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const pw = require("playwright-core");
const E = process.env, HZ = 165, PATHN = E.PATHN || "/";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await pw.firefox.launch({ headless: true, firefoxUserPrefs: { "layout.frame_rate": HZ } });
try {
  const ctx = await browser.newContext({ viewport: { width: 1058, height: 1200 }, colorScheme: "dark", deviceScaleFactor: 1.154 });
  await ctx.addInitScript(() => {
    localStorage.setItem("site-theme", "dark");
    const native = window.requestAnimationFrame.bind(window), R = (window.__rr = { rows: [], on: false, tag: "" });
    let q = [], going = false;
    const pump = t => { going = false; const c = q; q = []; const a = performance.now(); for (const f of c) { try { f(t); } catch (e) {} } if (R.on) R.rows.push([t, performance.now() - a, R.tag]); };
    window.requestAnimationFrame = f => { q.push(f); if (!going) { going = true; native(pump); } return 1e9; };
  });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:5183${PATHN}?cat=on&catprof`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__catprof && window.__catprof.frames > 3, null, { timeout: 30000 });
  await page.evaluate(y => scrollTo(0, y), +(E.SY || 0)); await sleep(1500);
  const W = E.WHAT || "roam";
  const keep = setInterval(async () => { try { if (W === "yarn" || await page.evaluate(() => window.__catprof.act !== "move")) await page.evaluate(w => window.__catprof.force(w, 0), W); } catch {} }, W === "yarn" ? 3000 : 700);
  await page.evaluate(w => window.__catprof.force(w, 0), W); await sleep(800);
  const sets = (E.SETS || "|band,render,blit,place|render,blit|band|place").split("|");
  await page.evaluate(() => { window.__rr.on = true; });
  for (let rep = 0; rep < +(E.REPS || 3); rep++) for (const s of sets) {
    await page.evaluate(s => { window.__catprof.skip(s); window.__rr.tag = s || "all"; }, s);
    await sleep(3000);
  }
  clearInterval(keep);
  const rows = await page.evaluate(() => { window.__rr.on = false; return window.__rr.rows; });
  const by = {};
  for (let i = 1; i < rows.length; i++) { if (rows[i][2] !== rows[i - 1][2]) continue; const k = rows[i][2]; (by[k] ??= { n: 0, m: 0, cb: 0 }); by[k].n++; by[k].m += rows[i][0] - rows[i - 1][0] > 9.1; by[k].cb += rows[i][1]; }
  for (const k of [...new Set(sets.map(s => s || "all"))]) console.log(`${PATHN} sy ${E.SY || 0} ${W}: cat work [${k}]: missed ${(100 * by[k].m / by[k].n).toFixed(1)}% of ${by[k].n}, rAF ms/frame ${(by[k].cb / by[k].n).toFixed(2)}`);
} finally { await browser.close(); }
