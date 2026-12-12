await page.evaluate(() => { sessionStorage.setItem("yarncat-entered", "1"); scrollTo(0, 0); });
await page.waitForTimeout(600);
const run = async (label, old, scroll) => {
  await page.evaluate(o => { window.__catOldSlide = o; __put(700, 520, 0); }, old); await page.waitForTimeout(700);
  const b = await page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(); return [p.x, p.y - scrollY - Y.env.L * 0.2]; });
  await page.mouse.move(b[0], b[1], { steps: 4 }); await page.waitForTimeout(200); await page.mouse.down(); await page.waitForTimeout(500);
  await page.evaluate(() => { const Y = __yarncat; window.__pp = null; window.__d = []; window.__ft = []; window.__on = true; addEventListener("pointermove", e => { window.__pp = [e.clientX, e.clientY]; }, { passive: true });
    let last = performance.now(); const f = t => { if (!window.__on) return; __ft.push(t - last); last = t; const s = Y.catPass.snap, m = /translate3d\(([-\d.e]+)px,\s*([-\d.e]+)px/.exec(Y.catC.style.transform); if (s && m && __pp && Y.cat.drag) { const sx = +m[1] + (s.sx - s.ox), sy = +m[2] + (s.sy - (s.oy - Y.sprite.cat.head)) - scrollY; __d.push(Math.hypot(sx - __pp[0], sy + Y.env.L * 0.035 - __pp[1])); } requestAnimationFrame(f); }; requestAnimationFrame(f); });
  // a figure of eight at about 1000 px/s, one pointer event every 8 ms
  const t0 = Date.now(); let i = 0;
  while (Date.now() - t0 < 4000) { const t = (Date.now() - t0) / 1000; const x = 700 + 330 * Math.sin(t * 3.0), y = 430 + 170 * Math.sin(t * 6.0); await page.mouse.move(x, y); if (scroll && i++ % 12 === 0) await page.mouse.wheel(0, 40); await new Promise(r => setTimeout(r, 6)); }
  const r = await page.evaluate(() => { window.__on = false; const q = (a, f) => { a = a.slice().sort((x, y) => x - y); return +a[Math.min(a.length - 1, (a.length * f) | 0)].toFixed(1); }; return { n: __d.length, med: q(__d, 0.5), p95: q(__d, 0.95), max: q(__d, 1), ftP95: q(__ft, 0.95), ftMed: q(__ft, 0.5), held: __yarncat.cat.held() }; });
  console.log(label, JSON.stringify(r));
  // throw it and watch it land and get up
  await page.mouse.move(900, 400, { steps: 3 }); await page.mouse.up();
  const tr = await page.evaluate(() => new Promise(res => { const c = __yarncat.cat, tr = []; const iv = setInterval(() => { const k = c.activity + "/" + c.act; if (tr[tr.length - 1] !== k) tr.push(k); }, 40); setTimeout(() => { clearInterval(iv); res(tr); }, 3500); }));
  console.log("   after release:", JSON.stringify(tr));
};
await run("BEFORE (foot-anchored slide)", true, false);
await run("AFTER  (scruff pinned, moved in pointermove)", false, false);
await run("AFTER  while wheel-scrolling", false, true);
