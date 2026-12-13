const { execFileSync } = await import("child_process"); const fs = await import("fs");
await page.mouse.move(700, 450); await page.waitForTimeout(1500);
for (const v of (process.env.VARS || "1,2,3").split(",").map(Number)) {
  await page.evaluate(v => { const c = __yarncat.cat, W = innerWidth; c.force("enter", v); window.__tr = []; window.__vis = 0; window.__end = 0; window.__t0 = performance.now(); window.__iv = setInterval(() => { const t = performance.now() - __t0, p = c.pt(), L = __yarncat.env.L; if (!__vis && p.x > -L * 0.6 && p.x < W + L * 0.6 && c.activity === "enter" && t > 300) __vis = t; if (__vis && !__end && c.activity !== "enter") __end = t; const k = c.activity + "/" + c.act + "/" + __yarncat.anim.clipTime().name; const l = __tr[__tr.length - 1]; if (!l || l[1] !== k) __tr.push([(t / 100 | 0) / 10, k, p.x | 0]); }, 30); }, v);
  for (let i = 0; i < 80; i++) { await page.waitForTimeout(100); if (await page.evaluate(() => window.__vis > 0)) break; if (i === 79) console.log("no vis", JSON.stringify(await page.evaluate(() => __tr))); }
  const shots = [];
  for (let i = 0; i < 10; i++) { await page.waitForTimeout(i ? 560 : 250); const p = await page.evaluate(() => { const q = __yarncat.cat.pt(); return [q.x, q.y - scrollY]; }); const f = `en-${v}-${i}.png`; await page.screenshot({ path: f, clip: { x: Math.max(0, Math.min(1440 - 360, p[0] - 180)), y: Math.max(0, Math.min(900 - 240, p[1] - 180)), width: 360, height: 240 } }); shots.push(f); }
  for (let i = 0; i < 40; i++) { await page.waitForTimeout(100); if (await page.evaluate(() => window.__end > 0)) break; }
  await page.waitForTimeout(400);
  const tr = await page.evaluate(() => { clearInterval(__iv); return { visible_to_end_s: +((__end - __vis) / 1000).toFixed(2), vis: __vis | 0, end: __end | 0, tr: __tr, now: __yarncat.cat.activity }; });
  console.log("variant", v, JSON.stringify(tr));
  execFileSync("python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[2:]; ims=[Image.open(f).convert('RGB') for f in fs]
w,h=ims[0].size; o=Image.new('RGB',(w*5,h*2))
for k,im in enumerate(ims): o.paste(im,((k%5)*w,(k//5)*h))
o.save('enter-'+sys.argv[1]+'.png')`, String(v), ...shots]);
  for (const f of shots) fs.unlinkSync(f);
}
