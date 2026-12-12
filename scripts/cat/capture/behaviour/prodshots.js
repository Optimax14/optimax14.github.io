const { execFileSync } = await import("child_process"); const fs = await import("fs");
const tag = process.env.TAG, sc = +(process.env.SCROLL || 0); const shots = [];
await page.waitForTimeout(2500); await page.mouse.move(700, 500);
for (let i = 0; i < 12; i++) { if (i === 6 && sc) { await page.evaluate(y => scrollTo(0, y), sc); await page.waitForTimeout(1500); } const f = `ps-${tag}-${i}.png`; await page.screenshot({ path: f }); shots.push(f); await page.waitForTimeout(3300); }
execFileSync("python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[2:]; ims=[Image.open(f).convert('RGB') for f in fs]; ims=[im.resize((720,450)) for im in ims]
o=Image.new('RGB',(720*3,450*4))
for k,im in enumerate(ims): o.paste(im,((k%3)*720,(k//3)*450))
o.save('prod-'+sys.argv[1]+'.png')`, tag, ...shots]);
if (!process.env.KEEP) for (const f of shots) fs.unlinkSync(f);
