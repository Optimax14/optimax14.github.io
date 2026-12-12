const OUT = "v_treat";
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

await page.evaluate(() => scrollTo(0, 1000)); await page.waitForTimeout(700); await page.mouse.move(700, 300);
await page.evaluate(() => { __put(1150, 560, 0.3); }); await page.waitForTimeout(600);
await page.evaluate(() => { __yarncat.cat.forced = false; dispatchEvent(new CustomEvent("yarncat:treats")); });
const st = () => page.evaluate(() => { const Y = __yarncat, j = Y.jar, t = Y.treat, c = Y.cat, m = Y.env.muzzle(); const f = j.s ? j.foot(Y.world) : { x: 0, y: 0 }; return { jar: j.state, left: j.left, jx: f.x | 0, jy: (f.y - scrollY) | 0, jh: j.h, treat: t.state, act: c.act, activity: c.activity, clip: Y.anim.clipTime().name, ct: +Y.anim.clipTime().t.toFixed(2), mouthToTreat: Math.round(Math.hypot(t.x - m.x, t.y - m.y)), mx: m.x | 0, my: (m.y - scrollY) | 0 }; });
const R = { log: [] }; const waitFor = async (f, ms, lbl) => { const t0 = Date.now(); let s; while (Date.now() - t0 < ms) { s = await st(); if (f(s)) { R.log.push(lbl + " ok " + (Date.now() - t0) + "ms"); return s; } await page.waitForTimeout(60); } R.log.push(lbl + " TIMEOUT " + JSON.stringify(s)); return s; };
await page.waitForTimeout(400); await snap("jar sliding in", 560, 340);
let s = await waitFor(s => s.jar === "idle", 6000, "jar idle"); await snap("jar idle", 560, 340);
s = await waitFor(s => s.activity === "treats" && s.act === "sit", 9000, "cat sits by jar"); await snap("cat by jar", 560, 340);
// 1: click the jar (treat stays with the cursor), hold it up near the cat: it begs and takes it at the mouth
await page.mouse.move(s.jx, s.jy - s.jh * 0.5, { steps: 6 }); await page.waitForTimeout(150); await page.mouse.down(); await page.waitForTimeout(60); await page.mouse.up(); await page.waitForTimeout(150);
s = await st(); R.afterClick = { treat: s.treat, left: s.left }; await snap("took treat", 560, 340);
const cp = await page.evaluate(() => { const p = __yarncat.cat.pt(); return [p.x, p.y - scrollY]; });
await page.mouse.move(cp[0] + 60, cp[1] - 150, { steps: 10 });
s = await waitFor(s => s.act === "beg", 7000, "begs"); await snap("beg", 560, 340);
// bring it to the mouth
for (let i = 0; i < 40 && (await st()).treat === "held"; i++) { const q = await st(); await page.mouse.move(q.mx, q.my + scrollYof(), { steps: 2 }); await page.waitForTimeout(120); if (i === 3) await snap("treat at mouth", 560, 340); }
function scrollYof() { return 0; }
s = await st(); R.takenAtMouth = { treat: s.treat, mouthToTreat: s.mouthToTreat, act: s.act }; await snap("taken", 560, 340);
s = await waitFor(s => s.treat === "none" && s.act !== "chew", 6000, "chewed");
// 2: press on the jar, drag and release: the treat drops; the cat eats it off the floor at the bite
s = await st(); await page.mouse.move(s.jx, s.jy - s.jh * 0.5, { steps: 6 }); await page.waitForTimeout(150); await page.mouse.down(); await page.waitForTimeout(80);
await page.mouse.move(s.jx + (s.jx < 720 ? 260 : -260), s.jy - 160, { steps: 10 }); await page.waitForTimeout(400); await page.mouse.up();
await page.waitForTimeout(250); await snap("dropped treat", 560, 340);
s = await waitFor(s => s.treat === "rest", 3000, "treat on floor");
s = await waitFor(s => s.act === "eat", 9000, "eat starts"); await snap("eat", 560, 340);
let biteAt = null; for (let i = 0; i < 80; i++) { const q = await st(); if (q.treat === "none") { biteAt = { clip: q.clip, t: q.ct, mouthToTreat: q.mouthToTreat }; await snap("bitten", 560, 340); break; } R.lastBefore = { clip: q.clip, t: q.ct, mouthToTreat: q.mouthToTreat }; await page.waitForTimeout(30); }
R.bite = biteAt;
// 3: the last one, then the jar leaves
await page.waitForTimeout(2500); s = await st(); await page.mouse.move(s.jx, s.jy - s.jh * 0.5, { steps: 6 }); await page.waitForTimeout(150); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.move(s.jx + (s.jx < 720 ? 200 : -200), s.jy - 120, { steps: 8 }); await page.waitForTimeout(300); await page.mouse.up();
s = await waitFor(s => s.left === 0, 2000, "third taken");
s = await waitFor(s => s.jar === "out" || s.jar === "away", 15000, "jar leaving"); await snap("jar leaving", 560, 340);
s = await waitFor(s => s.jar === "away", 5000, "jar away");
console.log(JSON.stringify(R, null, 1)); montage();
