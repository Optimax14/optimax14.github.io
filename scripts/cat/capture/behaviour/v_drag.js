const OUT = "v_drag";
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
await page.evaluate(() => { __put(1150, 520, 0.3); }); await page.waitForTimeout(900);
const st = () => page.evaluate(() => { const Y = __yarncat, c = Y.cat, p = c.pt(), cl = document.documentElement.classList; return { act: c.act, activity: c.activity, grab: cl.contains("yarn-grab"), dragging: cl.contains("yarn-dragging"), lift: +c.lifted().toFixed(2), x: p.x | 0, y: (p.y - scrollY) | 0, cursor: getComputedStyle(document.body).cursor, z: [...document.querySelectorAll(".yarn-sprite")].map(e => e.style.zIndex).join(","), emotes: Y.parts.filter(q => q.kind === 5).map(q => q.ch).join(""), textCover: +Y.world.textCover(Y.world.catBox(p, Y.env.L)).toFixed(2), faded: +Y.prof.faded.toFixed(2) }; });
const R = {};
const body = await page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(); return [p.x, p.y - scrollY - Y.env.L * 0.2]; });
await page.mouse.move(body[0], body[1], { steps: 5 }); await page.waitForTimeout(250); R.hover = await st(); await snap("hover");
await page.mouse.down(); await page.waitForTimeout(120); R.grab = await st(); await snap("grab");
await page.mouse.move(body[0] - 150, body[1] - 150, { steps: 8 }); await page.waitForTimeout(300); R.lifted = await st(); await snap("lift");
for (let i = 0; i < 3; i++) { await page.mouse.move(body[0] - 150 + (i % 2 ? -220 : 220), body[1] - 160, { steps: 4 }); await page.waitForTimeout(110); await snap("swing"); }
// gentle drop over the text column
await page.mouse.move(520, 420, { steps: 12 }); await page.waitForTimeout(700); R.overText = await st(); await snap("over text");
await page.mouse.up(); await page.waitForTimeout(120); await snap("fall"); await page.waitForTimeout(250); await snap("righting");
await page.waitForTimeout(500); R.landed = await st(); await snap("landed");
await page.waitForTimeout(2500); R.after = await st(); await snap("after 3s");
// hard throw
await page.evaluate(() => { __put(1150, 520, 0.3); __yarncat.cat.annoyedAt = -1e9; }); await page.waitForTimeout(900);
const b2 = await page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(); return [p.x, p.y - scrollY - Y.env.L * 0.2]; });
await page.mouse.move(b2[0], b2[1], { steps: 4 }); await page.waitForTimeout(200); await page.mouse.down(); await page.waitForTimeout(100);
await page.mouse.move(b2[0] - 60, b2[1] - 200, { steps: 6 }); await page.waitForTimeout(350);
for (let i = 1; i <= 4; i++) { await page.mouse.move(b2[0] - 60 - i * 95, b2[1] - 200 + i * 12); await page.waitForTimeout(16); }
await page.mouse.up(); await page.waitForTimeout(150); await snap("thrown");
let seen = { hash: false, shake: false }; for (let i = 0; i < 40; i++) { const s = await st(); if (s.emotes.includes("#")) { if (!seen.hash) await snap("# emote"); seen.hash = true; } if (s.act === "shake") { if (!seen.shake) await snap("shake"); seen.shake = true; } await page.waitForTimeout(80); }
R.hardThrow = seen; R.end = await st();
console.log(JSON.stringify(R, null, 1)); montage();
