await page.evaluate(() => scrollTo(0, 600)); await page.waitForTimeout(700);
const r = await page.evaluate(() => { const Y = __yarncat, s = Y.world.slabs.find(s => s.rect.y0 > scrollY + 100 && s.rect.y1 < scrollY + 800); __put(1200, 700, 0); Y.cat.forced = false; return s ? [s.rect.x1, s.rect.y0 + 60 - scrollY] : null; });
await page.mouse.move(r[0] + 2, r[1], { steps: 5 }); await page.waitForTimeout(1500);
const got = await page.evaluate(() => { const c = __yarncat.cat; const on = c.onEdge(); c.force("edge"); c.forced = false; return on; });
let seq = []; for (let i = 0; i < 80; i++) { const s = await page.evaluate(() => { const Y = __yarncat, c = Y.cat, p = c.pt(), P = Y.env.pointer; return c.activity + "/" + c.act + " d=" + (Math.hypot(p.x - P.x, p.y - P.y) / Y.env.L).toFixed(2) + " faded=" + Y.prof.faded.toFixed(2); }); if (seq[seq.length - 1] !== s) seq.push(s); await page.waitForTimeout(100); }
console.log("onEdge", got, seq.filter((s, i) => i % 6 === 0 || i > seq.length - 4).join(" | "));
await page.screenshot({ path: "v_edge.png", clip: { x: Math.max(0, r[0] - 350), y: Math.max(0, r[1] - 250), width: 700, height: 500 } });
