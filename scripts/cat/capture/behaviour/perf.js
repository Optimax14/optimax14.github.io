// production build: frame times while wheel-scrolling, unthrottled and at x4 CPU; cat cost from ?catprof
const cdp = await page.context().newCDPSession(page);
await page.evaluate(() => sessionStorage.setItem("yarncat-entered", "1")); await page.waitForTimeout(5000);
for (const rate of [1, 4]) {
  await cdp.send("Emulation.setCPUThrottlingRate", { rate }); await page.waitForTimeout(1500);
  await page.evaluate(() => { const d = (window.__ft = []); let l = 0; window.__ftOn = true; const f = t => { if (l) d.push(t - l); l = t; if (window.__ftOn) requestAnimationFrame(f); }; requestAnimationFrame(f); const p = window.__catprof; if (p) { p.sim = p.gl = p.glyph = p.band = p.frames = 0; p.worst = 0; } });
  await page.mouse.move(700, 450);
  const t0 = Date.now(); let dir = 1, k = 0;
  while (Date.now() - t0 < 9000) { await page.mouse.wheel(0, 60 * dir); await page.waitForTimeout(16); if (++k % 45 === 0) dir = -dir; }
  const r = await page.evaluate(() => { window.__ftOn = false; const d = window.__ft.slice(5).sort((a, b) => a - b), q = x => +d[Math.min(d.length - 1, d.length * x | 0)].toFixed(1); const p = window.__catprof, f = p ? p.frames || 1 : 1; return { n: d.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1), cat: p ? { msPerFrame: +((p.sim + p.band + p.gl + p.glyph) / f).toFixed(2), sim: +(p.sim / f).toFixed(2), band: +(p.band / f).toFixed(2), gl: +(p.gl / f).toFixed(2), glyph: +(p.glyph / f).toFixed(2), worst: +p.worst.toFixed(1) } : null }; });
  console.log(`${process.env.PATHN} dpr${process.env.DPR || 1} cat=${process.env.CONCEPT || "desk"} x${rate}`, JSON.stringify(r));
}
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
