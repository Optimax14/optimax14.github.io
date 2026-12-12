// bat and pounce: paw-to-ball distance at the hit frames; close-up strip
const fs = await import("fs"); const { execFileSync } = await import("child_process");
await page.evaluate(() => scrollTo(0, 1000)); await page.waitForTimeout(700); await page.mouse.move(300, 300);
const setup = (dx) => page.evaluate((dx) => { const Y = __yarncat, c = Y.cat, b = Y.ball, w = Y.world, L = Y.env.L; __put(1130, 520, 0); b.place(w, w.desk, c.x + dx * L, c.z + 0.1 * L); window.__hits = []; if (!b.__k) { b.__k = 1; const k0 = b.kick.bind(b); b.kick = (vx, vz, vh) => { const reach = c.act === "bat" ? L * 0.3125 + (b.r - L * 0.042) : L * 0.3; const px = c.x + Math.cos(c.th) * reach, pz = c.z + Math.sin(c.th) * reach; window.__hits.push({ act: c.act, clip: Y.anim.clipTime().name, t: +Y.anim.clipTime().t.toFixed(3), pawToBallCentre_L: +(Math.hypot(b.x - px, b.z - pz) / L).toFixed(3), ballR_L: +(b.r / L).toFixed(3), v: +(Math.hypot(vx, vz) / L).toFixed(2) }); return k0(vx, vz, vh); }; } }, dx);
const shots = []; let k = 0;
const snap = async lbl => { const s = await page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(); return { x: p.x, y: p.y - scrollY, a: Y.cat.act + " " + Y.anim.clipTime().name + " " + Y.anim.clipTime().t.toFixed(2) }; }); const w = 420, h = 300, x = Math.max(0, Math.min(1440 - w, s.x - w / 2 + 60)), y = Math.max(0, Math.min(900 - h, s.y - h * 0.72)); const f = `b${k++}.png`; await page.screenshot({ path: f, clip: { x, y, width: w, height: h } }); shots.push(f + "|" + lbl + " " + s.a); };
for (const [name, dx] of [["bat", 0.9], ["pounce", 1.6]]) {
  await setup(dx); await page.waitForTimeout(600);
  await page.evaluate((name) => { const c = __yarncat.cat; c.forced = true; c.activity = "yarn"; if (name === "bat") c.job = (function* () { const r = yield* c.bat(); window.__batRes = r; yield* c.wait(1.5, "idle"); })(); else { const R = Math.random; Math.random = () => 0.1; c.job = c.yarn(); setTimeout(() => Math.random = R, 400); } }, name);
  let seen = 0; for (let i = 0; i < 140; i++) { await page.waitForTimeout(50); const n = await page.evaluate(() => window.__hits.length); const act = await page.evaluate(() => __yarncat.cat.act); if (act === name && i % 6 === 0 && shots.length < 40) await snap(name); if (n > seen) { seen = n; await snap(name + " HIT" + n); await page.waitForTimeout(60); await snap(name + " +60ms"); if (name === "pounce" || n >= 2) break; } }
  console.log(name, JSON.stringify(await page.evaluate(() => ({ hits: window.__hits, batRes: window.__batRes }))));
}
execFileSync("python3", ["-c", `
import sys
from PIL import Image, ImageDraw
fs=sys.argv[1:]; ims=[Image.open(f.split('|')[0]) for f in fs]; cols=6; w,h=ims[0].size; rows=(len(ims)+cols-1)//cols
o=Image.new('RGB',(w*cols,(h+14)*rows),(20,20,24)); d=ImageDraw.Draw(o)
for k,(im,f) in enumerate(zip(ims,fs)):
  x=(k%cols)*w; y=(k//cols)*(h+14); o.paste(im,(x,y+14)); d.text((x+3,y+1),f.split('|')[1],fill=(255,120,80))
o.save('bat.png')`, ...shots]);
for (const f of shots) fs.unlinkSync(f.split("|")[0]);
