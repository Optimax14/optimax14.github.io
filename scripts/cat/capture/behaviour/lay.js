const out = await page.evaluate(() => { const y = window.__yarncat, w = y.world; return { W: innerWidth, H: document.documentElement.scrollHeight, L: y.env.L, hb: w.headerBottom, blocks: w.blocks.map(b => [b.x0|0, b.y0|0, b.x1|0, b.y1|0]), slabs: w.slabs.length, ntext: w.text.length }; });
console.log(JSON.stringify(out));
await page.evaluate(() => { const y = window.__yarncat; for (const b of y.world.blocks) { const d = document.createElement("div"); d.style.cssText = `position:absolute;left:${b.x0}px;top:${b.y0}px;width:${b.x1-b.x0}px;height:${b.y1-b.y0}px;outline:2px solid #f0f;z-index:99;pointer-events:none`; document.body.appendChild(d); } });
await page.screenshot({ path: "lay-" + (process.env.TAG || "x") + ".png", fullPage: true });
