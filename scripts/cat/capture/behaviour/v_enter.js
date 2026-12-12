const { execFileSync } = await import("child_process"); const fs = await import("fs");
const auto = await page.evaluate(() => ({ act: __yarncat.cat.activity, x: __yarncat.cat.x | 0, flag: sessionStorage.getItem("yarncat-entered"), sw: document.documentElement.scrollWidth, iw: innerWidth }));
console.log("on load", JSON.stringify(auto));
await page.mouse.move(700, 450);
for (const v of [1, 2, 3]) {
  await page.evaluate(v => { const c = __yarncat.cat; c.force("enter", v); window.__tr = []; window.__t0 = performance.now(); window.__iv = setInterval(() => { const a = __yarncat.anim.clipTime().name, k = c.activity + "/" + c.act + "/" + a; const l = __tr[__tr.length - 1]; if (!l || l[1] !== k) __tr.push([((performance.now() - __t0) / 100 | 0) / 10, k, c.x | 0]); }, 50); }, v);
  const shots = [];
  for (let i = 0; i < 8; i++) { await page.waitForTimeout(i === 0 ? 2600 : 900); const f = `en-${v}-${i}.png`; await page.screenshot({ path: f }); shots.push(f); }
  await page.waitForTimeout(1500);
  const tr = await page.evaluate(() => { clearInterval(__iv); const c = __yarncat.cat, w = __yarncat.world, L = __yarncat.env.L; return { tr: __tr, end: c.activity, sw: document.documentElement.scrollWidth, cover: [w.textCover(w.bodyBox(c.pt(), L, c.th)), w.blockCover(w.bodyBox(c.pt(), L, c.th), null)] }; });
  console.log("variant", v, JSON.stringify(tr));
  execFileSync("python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[2:]; ims=[Image.open(f).convert('RGB').resize((720,450)) for f in fs]
o=Image.new('RGB',(720*4,450*2))
for k,im in enumerate(ims): o.paste(im,((k%4)*720,(k//4)*450))
o.save('enter-'+sys.argv[1]+'.png')`, String(v), ...shots]);
  for (const f of shots) fs.unlinkSync(f);
}

// scroll during the entrance: follow takes over, and the entrance is not replayed
await page.evaluate(() => { const c = __yarncat.cat; c.force("enter", 1); window.__tr = []; window.__iv = setInterval(() => { const k = c.activity + "/" + c.act; if (__tr[__tr.length - 1] !== k) __tr.push(k); }, 50); });
await page.waitForTimeout(3200); await page.mouse.wheel(0, 700); await page.waitForTimeout(4500);
console.log("scroll mid-entrance:", JSON.stringify(await page.evaluate(() => { clearInterval(__iv); const c = __yarncat.cat; return { tr: __tr, catY: (c.pt().y - scrollY) | 0, scrollY }; })));
