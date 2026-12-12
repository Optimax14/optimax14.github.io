// scroll lock: the sprite's document position must not change while the page scrolls under a still cat; perf
await page.evaluate(() => scrollTo(0, 1000)); await page.waitForTimeout(700); await page.mouse.move(700, 450);
await page.evaluate(() => { __put(1150, 560, 0.3); __yarncat.cat.force("sit", 30); }); await page.waitForTimeout(2500);
await page.evaluate(() => { window.__d = []; const els = [...document.querySelectorAll(".yarn-sprite")]; const cat = els.find(e => e.style.zIndex === "15"); const f = () => { const r = cat.getBoundingClientRect(); window.__d.push([scrollY, r.top + scrollY, r.left, cat.style.transform]); if (window.__d.length < 600) requestAnimationFrame(f); }; requestAnimationFrame(f); });
for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, i < 7 ? 60 : -60); await page.waitForTimeout(60); }
await page.waitForTimeout(600);
const d = await page.evaluate(() => window.__d);
const ys = d.map(r => r[1]), xs = d.map(r => r[2]), sy = d.map(r => r[0]);
console.log(JSON.stringify({ frames: d.length, scrollRange: [Math.min(...sy), Math.max(...sy)], docYdrift: +(Math.max(...ys) - Math.min(...ys)).toFixed(3), xDrift: +(Math.max(...xs) - Math.min(...xs)).toFixed(3), transforms: new Set(d.map(r => r[3])).size }));
