const fs = await import("fs"); const { execFileSync } = await import("child_process"); const tag = process.env.THEME || "dark";
await page.evaluate(() => { sessionStorage.setItem("yarncat-entered", "1"); scrollTo(0, 1000); }); await page.waitForTimeout(700); await page.mouse.move(300, 300);
await page.evaluate(() => { const Y = __yarncat, c = Y.cat, b = Y.ball, w = Y.world, L = Y.env.L; b.away = false; __put(1320, 600, 0.3); c.force("sit", 30); b.place(w, w.desk, 1050, w.deskZ(scrollY + 560)); Y.threads.forEach((v, k) => Y.threads.set(k, [])); });
await page.waitForTimeout(500);
const shots = [];
const snap = async (i) => { const f = `ball-${tag}-${i}.png`; const p = await page.evaluate(() => { const c = __yarncat.ball.pts(__yarncat.world).c; return [c.x, c.y - scrollY]; }); await page.screenshot({ path: f, clip: { x: Math.max(0, Math.min(1440 - 240, p[0] - 120)), y: Math.max(0, p[1] - 80), width: 240, height: 160 } }); shots.push(f); };
await snap(0);
await page.evaluate(() => { const Y = __yarncat, L = Y.env.L; Y.ball.kick(-1.3 * L, -0.3 * L); }); await page.waitForTimeout(350); await snap(1);
await page.waitForTimeout(120); await snap(2);
await page.waitForTimeout(1500); await snap(3);
await page.evaluate(() => { const Y = __yarncat, L = Y.env.L; Y.ball.kick(1.2 * L, 0.9 * L); }); await page.waitForTimeout(500); await snap(4);
await page.waitForTimeout(2500); await snap(5);
await page.screenshot({ path: `ballwide-${tag}.png`, clip: { x: 600, y: 380, width: 700, height: 400 } });
execFileSync("python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[2:]; ims=[Image.open(f) for f in fs]; w,h=ims[0].size
o=Image.new('RGB',(w*3,h*2))
for k,im in enumerate(ims): o.paste(im,((k%3)*w,(k//3)*h))
o.resize((w*9,h*6),Image.NEAREST).save('ball-'+sys.argv[1]+'.png')`, tag, ...shots]);
for (const f of shots) fs.unlinkSync(f);
