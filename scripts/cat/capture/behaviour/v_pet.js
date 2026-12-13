const { execFileSync } = await import("child_process"); const fs = await import("fs");
await page.evaluate(() => { sessionStorage.setItem("yarncat-entered", "1"); scrollTo(0, 1000); }); await page.waitForTimeout(700);
await page.mouse.move(300, 300);
await page.evaluate(() => { const Y = __yarncat; Y.ball.away = true; __put(1100, 560, 0); const c = Y.cat; c.force("sit", 20); c.forced = false; c.activity = "rest"; window.__tr = []; window.__t0 = performance.now(); window.__iv = setInterval(() => { const k = c.activity + "/" + c.act + "/" + Y.anim.clipTime().name; const l = __tr[__tr.length - 1]; if (!l || l[1] !== k) __tr.push([((performance.now() - __t0) / 100 | 0) / 10, k, +c.petAmt.toFixed(2)]); }, 40); });
await page.waitForTimeout(600);
const pos = async () => page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(); return [p.x, p.y - scrollY, Y.env.L]; });
const shots = []; const snap = async () => { const p = await pos(); const f = `pet-${shots.length}.png`; await page.screenshot({ path: f, clip: { x: Math.max(0, Math.min(1440 - 320, p[0] - 160)), y: Math.max(0, p[1] - 230), width: 320, height: 270 } }); shots.push(f); };
let p = await pos();
// strokes along the back: to and fro, no button
const t0 = Date.now(); let k = 0;
while (Date.now() - t0 < 5200) { const t = (Date.now() - t0) / 1000; p = k % 20 === 0 ? await pos() : p; await page.mouse.move(p[0] + Math.sin(t * 5) * p[2] * 0.2, p[1] - p[2] * 0.3 + Math.sin(t * 2.3) * 6); if (k++ % 55 === 20) await snap(); await new Promise(r => setTimeout(r, 12)); }
console.log("while stroking:", JSON.stringify(await page.evaluate(() => ({ act: __yarncat.cat.activity + "/" + __yarncat.cat.act, cls: document.documentElement.className }))));
await page.mouse.move(300, 300, { steps: 5 }); await page.waitForTimeout(3200); await snap();
console.log("trace:", JSON.stringify(await page.evaluate(() => __tr)));
// press and pull still picks it up
p = await pos(); await page.mouse.move(p[0], p[1] - p[2] * 0.3, { steps: 4 }); await page.waitForTimeout(150); await page.mouse.down(); await page.mouse.move(p[0] - 150, p[1] - 200, { steps: 8 }); await page.waitForTimeout(300);
console.log("press+pull:", JSON.stringify(await page.evaluate(() => ({ held: __yarncat.cat.held(), act: __yarncat.cat.activity + "/" + __yarncat.cat.act }))));
await snap(); await page.mouse.up(); await page.waitForTimeout(500);
execFileSync("python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[1:]; ims=[Image.open(f).convert('RGB') for f in fs]
w,h=ims[0].size; cols=5; rows=(len(ims)+cols-1)//cols; o=Image.new('RGB',(w*cols,h*rows))
for k,im in enumerate(ims): o.paste(im,((k%cols)*w,(k//cols)*h))
o.save('pet.png')`, ...shots]);
for (const f of shots) fs.unlinkSync(f);
