// treadmill capture: the cat is frozen in place, the animator is stepped by hand.
// SPEC = path to JSON: { out, cols, segs:[{label, th, ctl:{...}, warm, n, dt, turn?, x?, y?, then?:{at, ctl}}] }
const fs = await import("fs"); const { execFileSync } = await import("child_process");
const spec = JSON.parse(fs.readFileSync(process.env.SPEC, "utf8"));
await page.evaluate(() => scrollTo(0, 1750)); await page.waitForTimeout(600); await page.mouse.move(300, 200);
await page.evaluate(() => {
  const Y = __yarncat, c = Y.cat, a = Y.anim;
  const T = window.__tm = { ctl: null, sub: 0, h: 1 / 120, th: Math.PI, dth: 0 };
  const ou = a.update.bind(a);
  c.update = () => {};
  c.control = () => T.ctl;
  a.update = (dt, k) => { if (!T.ctl) return; for (let i = 0; i < T.sub; i++) { T.th += T.dth * T.h; ou(T.h, T.ctl); T.ctl.t += T.h; } T.sub = 0; c.th = T.th; };
  window.__tmset = (ctl, th, X, Yv) => { const w = Y.world; c.air = null; c.job = null; c.x = X; c.z = w.deskZ(scrollY + Yv); c.s = w.surfAt(c.x, c.z); T.th = th; c.th = th; c.act = ctl.act; c.gait = ctl.gait;
    T.ctl = Object.assign({ act: "idle", t: 0, gait: "walk", rate: 0, turn: 0, vy: 0, look: null, wiggle: 0, leftToCam: -Math.cos(th) > 0, mood: "idle" }, ctl); T.dth = T.ctl.turn; };
  window.__tmstep = (sec) => new Promise(r => { T.sub = Math.round(sec / T.h); requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))); });
});
const shots = []; let k = 0;
const W = spec.w || 400, H = spec.h || 280;
for (const s of spec.segs) {
  const X = s.x ?? 1150, Yv = s.y ?? 600;
  await page.evaluate(([ctl, th, X, Yv]) => __tmset(ctl, th, X, Yv), [s.ctl, s.th ?? 0, X, Yv]);
  let warm = s.warm ?? 1; while (warm > 0) { await page.evaluate(d => __tmstep(d), Math.min(0.5, warm)); warm -= 0.5; }
  for (let i = 0; i < s.n; i++) {
    if (s.then && i === s.then.at) await page.evaluate(([ctl]) => { const T = __tm; Object.assign(T.ctl, ctl, { t: 0 }); T.dth = T.ctl.turn; __yarncat.cat.act = T.ctl.act; }, [s.then.ctl]);
    if (i) await page.evaluate(d => __tmstep(d), s.dt);
    const p = await page.evaluate(() => { const p = __yarncat.cat.pt(), c = __yarncat.anim.clipTime(); return { x: p.x, y: p.y - scrollY, c: c.name + " " + c.t.toFixed(2) }; });
    const x = Math.max(0, Math.min(1440 - W, p.x - W / 2)), y = Math.max(0, Math.min(900 - H, p.y - H * 0.72));
    const f = `/tmp/claude-1000/s/556894559676/scratchpad/gait/_c${k++}.png`; await page.screenshot({ path: f, clip: { x, y, width: W, height: H } }); shots.push(f + "|" + s.label + " " + p.c);
  }
}
execFileSync("python3", ["-c", `
import sys
from PIL import Image, ImageDraw
out=sys.argv[1]; cols=int(sys.argv[2]); fs=sys.argv[3:]; ims=[Image.open(f.split('|')[0]) for f in fs]; w,h=ims[0].size; rows=(len(ims)+cols-1)//cols
o=Image.new('RGB',(w*cols,(h+14)*rows),(20,20,24)); d=ImageDraw.Draw(o)
for k,(im,f) in enumerate(zip(ims,fs)):
  x=(k%cols)*w; y=(k//cols)*(h+14); o.paste(im,(x,y+14)); d.text((x+3,y+1),f.split('|')[1],fill=(255,120,80))
o.save(out)`, spec.out, String(spec.cols || 6), ...shots]);
for (const f of shots) fs.unlinkSync(f.split("|")[0]);
console.log("wrote", spec.out, shots.length);
