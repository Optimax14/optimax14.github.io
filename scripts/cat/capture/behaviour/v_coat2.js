// close-ups of the coat at 3x: walk (side), sit, toward the camera, away, three-quarter, sleep. TAG names the output.
const { execFileSync } = await import("child_process"); const fs = await import("fs"); const tag = (process.env.TAG || "after") + "-" + (process.env.THEME || "dark");
await page.evaluate(() => { sessionStorage.setItem("yarncat-entered", "1"); scrollTo(0, 1000); }); await page.waitForTimeout(700);
const shots = []; const snap = async n => { const p = await page.evaluate(() => { const Y = __yarncat, q = Y.cat.pt(); return [q.x, q.y - scrollY]; }); const f = `coat-${tag}-${n}.png`; await page.screenshot({ path: f, clip: { x: Math.max(0, Math.min(1440 - 300, p[0] - 150)), y: Math.max(0, p[1] - 170), width: 300, height: 200 } }); shots.push(f); };
await page.evaluate(() => { const Y = __yarncat, w = Y.world; Y.ball.away = true; Y.cat.cool && (Y.cat.playCool = 999); __put(1300, 560, 3.14); Y.cat.force({ s: w.desk, x: 950, z: Y.cat.z }); });
await page.waitForTimeout(1500); await snap(0);
await page.evaluate(() => { __put(1150, 560, 0); __yarncat.cat.force("sit", 6); }); await page.waitForTimeout(2300); await snap(1);
await page.evaluate(() => { __yarncat.cat.force("pose"); __put(1150, 560, 1.57); }); await page.waitForTimeout(900); await snap(2);
await page.evaluate(() => { __put(1150, 560, -1.57); }); await page.waitForTimeout(900); await snap(3);
await page.evaluate(() => { __put(1150, 560, 0.6); }); await page.waitForTimeout(900); await snap(4);
await page.evaluate(() => { __put(1150, 560, 0.3); __yarncat.cat.force("sleep", 8); }); await page.waitForTimeout(3500); await snap(5);
execFileSync("python3", ["-c", `
import sys
from PIL import Image
tag=sys.argv[1]; fs=sys.argv[2:]; ims=[Image.open(f).convert('RGB') for f in fs]; w,h=ims[0].size
o=Image.new('RGB',(w*3,h*2))
for k,im in enumerate(ims): o.paste(im,((k%3)*w,(k//3)*h))
o.resize((w*6,h*4),Image.NEAREST).save('coat-'+tag+'.png')`, tag, ...shots]);
for (const f of shots) fs.unlinkSync(f);
