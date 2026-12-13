const { execFileSync } = await import("child_process"); const fs = await import("fs"); const tag = process.env.THEME || "dark";
await page.evaluate(() => { sessionStorage.setItem("yarncat-entered", "1"); scrollTo(0, 1000); }); await page.waitForTimeout(700);
const shots = []; const snap = async n => { const p = await page.evaluate(() => { const Y = __yarncat, q = Y.cat.pt(); return [q.x, q.y - scrollY]; }); const f = `fur-${tag}-${n}.png`; await page.screenshot({ path: f, clip: { x: Math.max(0, Math.min(1440 - 360, p[0] - 180)), y: Math.max(0, p[1] - 190), width: 360, height: 230 } }); shots.push(f); };
await page.evaluate(() => { const Y = __yarncat; Y.ball.away = true; __put(1150, 560, 0); }); await page.waitForTimeout(900); await snap(0); await page.waitForTimeout(400); await snap(1);
await page.evaluate(() => { const Y = __yarncat, w = Y.world; Y.cat.force({ s: w.desk, x: 1000, z: Y.cat.z }); });
await page.waitForTimeout(2600); await snap(2); await page.waitForTimeout(90); await snap(3);
await page.evaluate(() => { __put(1150, 560, 0); __yarncat.cat.force("sit", 6); }); await page.waitForTimeout(2200); await snap(4); await page.waitForTimeout(500); await snap(5);
execFileSync("python3", ["-c", `
import sys
from PIL import Image
tag=sys.argv[1]; fs=sys.argv[2:]; ims=[Image.open(f).convert('RGB') for f in fs]; w,h=ims[0].size
o=Image.new('RGB',(w*3,h*2))
for k,im in enumerate(ims): o.paste(im,((k%3)*w,(k//3)*h))
o.save('fur-'+tag+'.png'); ims[0].resize((w*2,h*2),Image.NEAREST).save('fur-'+tag+'-2x.png')`, tag, ...shots]);
for (const f of shots) fs.unlinkSync(f);
