const { execFileSync } = await import("child_process"); const fs = await import("fs"); const tag = process.env.THEME || "dark";
await page.evaluate(() => { sessionStorage.setItem("yarncat-entered", "1"); scrollTo(0, 1000); }); await page.waitForTimeout(700);
await page.evaluate(() => { const Y = __yarncat, w = Y.world, L = Y.env.L; Y.cat.force("pose"); __put(1300, 700, 3.14); Y.ball.place(w, w.desk, 1000, w.deskZ(scrollY + 420)); Y.threads.forEach((v, k) => Y.threads.set(k, [])); });
await page.waitForTimeout(400);
const clip = { x: 930, y: 300, width: 330, height: 200 }; const shots = [];
const snap = async n => { const f = `y2-${tag}-${n}.png`; await page.screenshot({ path: f, clip }); shots.push(f); };
await page.evaluate(() => { const Y = __yarncat, L = Y.env.L; Y.ball.kick(0.9 * L, 0.25 * L); });
await page.waitForTimeout(350); await snap(0); await snap(1); await snap(2);
await page.waitForTimeout(3000); await snap(3); await page.waitForTimeout(300); await snap(4);
const diff = execFileSync("python3", ["-c", `
import sys
from PIL import Image, ImageChops
tag=sys.argv[1]; fs=sys.argv[2:]; ims=[Image.open(f).convert('RGB') for f in fs]; w,h=ims[0].size
o=Image.new('RGB',(w*3*2,h*2*2))
for k,im in enumerate(ims): o.paste(im.resize((w*2,h*2),Image.NEAREST),((k%3)*w*2,(k//3)*h*2))
o.save('yarn-frames-'+tag+'.png')
d=ImageChops.difference(ims[3],ims[4]); print('rest-frame differing pixels:', sum(1 for p in d.getdata() if max(p)>8))
d=ImageChops.difference(ims[0],ims[1]); print('roll-frame differing pixels:', sum(1 for p in d.getdata() if max(p)>8))`, tag, ...shots]).toString();
console.log(diff.trim()); for (const f of shots) fs.unlinkSync(f);
