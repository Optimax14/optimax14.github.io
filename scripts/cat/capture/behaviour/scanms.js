await page.waitForTimeout(3000);
const r = await page.evaluate(async () => { const w = __yarncat.world, out = []; for (let i = 0; i < 4; i++) { w.invalidate(); await new Promise(r => setTimeout(r, 700)); out.push(+w.scanMs.toFixed(1)); } return { scanMs: out, text: w.text.length, blocks: w.blocks.length, worst: +__yarncat.prof.worst.toFixed(1) }; });
console.log(process.env.PATHN, JSON.stringify(r));
