// the real brain: a zoom (run, turns, stop). OUT=png, ACT=zoom|yarn|roam
const fs = await import("fs"); const { execFileSync } = await import("child_process");
const OUT = process.env.OUT, ACT = process.env.ACT || "zoom", N = +(process.env.N || 28), DT = +(process.env.DT || 70);
await page.evaluate(() => scrollTo(0, 1750)); await page.waitForTimeout(600); await page.mouse.move(300, 200);
await page.evaluate(() => { __put(1300, 620); window.__log = []; const a = __yarncat.anim, ou = a.update.bind(a); a.update = (dt, c) => { ou(dt, c); const L = a.loco; __log.push([performance.now() | 0, c.act, c.gait, +c.rate.toFixed(2), a.clipTime().name, L ? +L.v.toFixed(2) : 0, L ? Object.entries(L.w).filter(e => e[1] > 0).map(e => e[0][0] + e[1].toFixed(1)).join("") : ""].join(" ")); }; });
await page.waitForTimeout(900);
await page.evaluate(a => { __log.length = 0; __yarncat.cat.force(a); }, ACT);
const shots = []; const W = 400, H = 280;
for (let i = 0; i < N; i++) {
  await page.waitForTimeout(DT);
  const p = await page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(), c = Y.anim.clipTime(); return { x: p.x, y: p.y - scrollY, c: Y.cat.act + " " + c.name + " r" + Y.cat.rate.toFixed(2) }; });
  const x = Math.max(0, Math.min(1440 - W, p.x - W / 2)), y = Math.max(0, Math.min(900 - H, p.y - H * 0.72));
  const f = `/tmp/claude-1000/s/556894559676/scratchpad/gait/_l${i}.png`; await page.screenshot({ path: f, clip: { x, y, width: W, height: H } }); shots.push(f + "|" + p.c);
}
const log = await page.evaluate(() => __log);
let last = ""; const lines = []; for (const l of log) { const k = l.split(" ").slice(1, 3).concat(l.split(" ").slice(4, 5)).join(" "); if (k !== last) { lines.push(l); last = k; } }
console.log(lines.slice(0, 60).join("\n")); console.log("frames", log.length);
execFileSync("python3", ["-c", `
import sys
from PIL import Image, ImageDraw
out=sys.argv[1]; cols=7; fs=sys.argv[2:]; ims=[Image.open(f.split('|')[0]) for f in fs]; w,h=ims[0].size; rows=(len(ims)+cols-1)//cols
o=Image.new('RGB',(w*cols,(h+14)*rows),(20,20,24)); d=ImageDraw.Draw(o)
for k,(im,f) in enumerate(zip(ims,fs)):
  x=(k%cols)*w; y=(k//cols)*(h+14); o.paste(im,(x,y+14)); d.text((x+3,y+1),f.split('|')[1],fill=(255,120,80))
o.save(out)`, OUT, ...shots]);
for (const f of shots) fs.unlinkSync(f.split("|")[0]);
