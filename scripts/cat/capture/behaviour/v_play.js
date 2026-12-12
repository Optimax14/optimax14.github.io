const { execFileSync } = await import("child_process"); const fs = await import("fs");
await page.waitForTimeout(500);
const shots = []; const snap = async n => { const f = `pl-${n}.png`; await page.screenshot({ path: f, clip: { x: 720, y: 60, width: 720, height: 700 } }); shots.push(f); };
const setup = async () => { await page.evaluate(() => { const Y = __yarncat, w = Y.world; Y.cat.force("pose"); __put(1250, 620, 3.14); Y.ball.carried = false; Y.ball.place(w, w.desk, 1120, w.deskZ(scrollY + 560)); }); await page.waitForTimeout(300); };
const run = async (name, ms, n0) => {
  await setup(); await page.mouse.move(1000, 330); await page.waitForTimeout(100);
  await page.evaluate(nm => { const Y = __yarncat, c = Y.cat, b = Y.ball; c.force(nm); window.__tr = []; window.__mx = 0; window.__md = 9e9; window.__t0 = performance.now(); let lx = null; window.__iv = setInterval(() => { const k = c.activity + "/" + c.act + (b.carried ? "+ball" : ""); if (__tr[__tr.length - 1]?.[1] !== k) __tr.push([((performance.now() - __t0) / 100 | 0) / 10, k]); const p = b.pts(Y.world).c; if (lx) __mx = Math.max(__mx, Math.hypot(p.x - lx.x, p.y - lx.y)); lx = { x: p.x, y: p.y }; if (b.carried) { const m = Y.env.muzzle(); __md = Math.min(__md, Math.hypot(p.x - m.x, p.y - m.y)); } }, 16); }, name);
  for (let i = 0; i < 4; i++) { await page.waitForTimeout(ms / 4); await snap(n0 + i); }
  console.log(name, JSON.stringify(await page.evaluate(() => { clearInterval(__iv); const Y = __yarncat, b = Y.ball, L = Y.env.L; return { tr: __tr, maxBallStepPx: __mx | 0, minBallToMuzzlePx: __md | 0, end: { carried: b.carried, sp: +(b.speed / L).toFixed(2) }, cover: [Y.world.textCover(Y.world.bodyBox(Y.cat.pt(), L, Y.cat.th)), Y.world.blockCover(Y.world.bodyBox(Y.cat.pt(), L, Y.cat.th), null)] }; })));
};
await run("bring", 9000, 0);
await run("bunny", 6000, 4);
await run("carry", 7000, 8);
execFileSync("python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[1:]; ims=[Image.open(f).convert('RGB') for f in fs]
o=Image.new('RGB',(720*4,700*3))
for k,im in enumerate(ims): o.paste(im,((k%4)*720,(k//4)*700))
o.save('v_play.png')`, ...shots]);
for (const f of shots) fs.unlinkSync(f);
