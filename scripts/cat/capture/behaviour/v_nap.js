const OUT = "v_nap";
const fs = await import("fs"); const { execFileSync } = await import("child_process");
const shots = []; let __k = 0;
const snap = async (lbl, W = 420, H = 300) => { const s = await page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(); return { x: p.x, y: p.y - scrollY, a: Y.cat.activity + "/" + Y.cat.act + " " + Y.anim.clipTime().name }; }); const x = Math.max(0, Math.min(1440 - W, s.x - W / 2)), y = Math.max(0, Math.min(900 - H, s.y - H * 0.72)); const f = `${OUT}-${__k++}.png`; await page.screenshot({ path: f, clip: { x, y, width: W, height: H } }); shots.push(f + "|" + lbl + " " + s.a); };
const montage = () => { execFileSync("python3", ["-c", `
import sys
from PIL import Image, ImageDraw
out=sys.argv[1]; fs=sys.argv[2:]; ims=[Image.open(f.split('|')[0]) for f in fs]; cols=6; w,h=ims[0].size; rows=(len(ims)+cols-1)//cols
o=Image.new('RGB',(w*cols,(h+14)*rows),(20,20,24)); d=ImageDraw.Draw(o)
for k,(im,f) in enumerate(zip(ims,fs)):
  x=(k%cols)*w; y=(k//cols)*(h+14); o.paste(im,(x,y+14)); d.text((x+3,y+1),f.split('|')[1],fill=(255,120,80))
o.save(out)`, OUT + ".png", ...shots]); for (const f of shots) fs.unlinkSync(f.split("|")[0]); };

await page.evaluate(() => scrollTo(0, 1000)); await page.waitForTimeout(700); await page.mouse.move(300, 300);
await page.evaluate(() => { __put(1150, 560, 0.3); __yarncat.cat.force("nap"); });
const seen = {}; let zs = 0, bub = 0; const order = [];
for (let i = 0; i < 150; i++) { const s = await page.evaluate(() => { const Y = __yarncat; return { act: Y.cat.act, clip: Y.anim.clipTime().name, z: Y.parts.filter(q => q.kind === 2).length, b: Y.parts.filter(q => q.kind === 6).length, faded: Y.prof.faded }; });
  if (!seen[s.act]) { seen[s.act] = 1; order.push(s.act + "(" + s.clip + ")"); await snap(s.act); } if (s.z) { if (!zs) await snap("z"); zs++; } if (s.b) { if (!bub) await snap("bubble"); bub++; } if (s.act === "sleep" && i % 25 === 0) await snap("sleep"); await page.waitForTimeout(100); if (zs > 20 && bub > 3) break; }
console.log(JSON.stringify({ order, zSamples: zs, bubbleSamples: bub })); montage();
