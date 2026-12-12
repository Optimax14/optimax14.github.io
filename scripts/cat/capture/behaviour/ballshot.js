const fs = await import("fs"); const { execFileSync } = await import("child_process"); const tag = process.env.THEME || "dark";
await page.evaluate(() => scrollTo(0, 1000)); await page.waitForTimeout(700); await page.mouse.move(300, 300);
await page.evaluate(() => { const Y = __yarncat, c = Y.cat, b = Y.ball, w = Y.world, L = Y.env.L; __put(1090, 560, 0.3); b.place(w, w.desk, c.x - 0.2 * L, c.z + 0.75 * L); Y.threads.forEach((v, k) => Y.threads.set(k, [])); });
await page.waitForTimeout(500);
const shots = [];
const snap = async (i) => { const f = `ball-${tag}-${i}.png`; await page.screenshot({ path: f, clip: { x: 960, y: 380, width: 470, height: 330 } }); shots.push(f); };
await snap(0);
await page.evaluate(() => { const Y = __yarncat, L = Y.env.L; Y.ball.kick(1.3 * L, -0.5 * L); }); await page.waitForTimeout(450); await snap(1);
await page.waitForTimeout(500); await snap(2);
await page.evaluate(() => { const Y = __yarncat, L = Y.env.L; Y.ball.kick(-1.6 * L, 0.9 * L); }); await page.waitForTimeout(600); await snap(3);
await page.evaluate(() => { const Y = __yarncat, L = Y.env.L; Y.ball.kick(0.2 * L, -1.7 * L); }); await page.waitForTimeout(700); await snap(4);
await page.waitForTimeout(2500); await snap(5);
execFileSync("python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[2:]; ims=[Image.open(f) for f in fs]; w,h=ims[0].size
o=Image.new('RGB',(w*3,h*2))
for k,im in enumerate(ims): o.paste(im,((k%3)*w,(k//3)*h))
o.save('ball-'+sys.argv[1]+'.png'); ims[4].resize((w*2,h*2),Image.NEAREST).save('ball-'+sys.argv[1]+'-2x.png')`, tag, ...shots]);
for (const f of shots) fs.unlinkSync(f);
