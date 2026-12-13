await page.evaluate(() => sessionStorage.setItem("yarncat-entered", "1")); await page.waitForTimeout(4000);
const out = [];
for (let i = 0; i < 5; i++) { await page.evaluate(() => { const p = __yarncat.prof; p.worst = 0; p.sim = p.gl = p.glyph = p.band = p.frames = 0; }); await page.mouse.move(300 + i * 200, 400, { steps: 4 }); await page.waitForTimeout(3500); out.push(await page.evaluate(() => { const p = __yarncat.prof, f = p.frames || 1; return { worst: +p.worst.toFixed(1), at: p.worstAt.map(v => +v.toFixed(1)), avg: [p.sim / f, p.band / f, p.gl / f, p.glyph / f].map(v => +v.toFixed(2)), scan: +__yarncat.world.scanMs.toFixed(1) }; })); }
console.log(process.env.PATHN, "[sim, band, gl, glyph]"); for (const o of out) console.log(JSON.stringify(o));
