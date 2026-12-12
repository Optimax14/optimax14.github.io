const { execFileSync } = await import("child_process"); const fs = await import("fs");
const shots = []; const snap = async n => { const f = `us-${n}.png`; await page.screenshot({ path: f }); shots.push(f); };
await page.evaluate(() => { sessionStorage.setItem("yarncat-entered", "1"); });
const st = () => page.evaluate(() => { const Y = __yarncat, b = Y.ball, c = b.pts(Y.world).c, L = Y.env.L; return { x: c.x, y: c.y - scrollY, vx: +(b.vx / L).toFixed(2), vz: +(b.vz / L).toFixed(2), sp: +(b.speed / L).toFixed(2), held: b.held, cat: Y.cat.activity + "/" + Y.cat.act, cls: document.documentElement.className, cur: getComputedStyle(document.body).cursor }; });
const setup = async () => { await page.evaluate(() => { const Y = __yarncat, w = Y.world, L = Y.env.L; Y.cat.force("pose"); __put(1300, 700, 3.14); Y.cat.force("sit", 1.2); Y.ball.place(w, w.desk, 1150, w.deskZ(scrollY + 300)); Y.ball.q.identity(); }); await page.waitForTimeout(300); };
const trace = async ms => { await page.evaluate(() => { window.__tr = []; window.__iv = setInterval(() => { const c = __yarncat.cat, k = c.activity + "/" + c.act; const l = __tr[__tr.length - 1]; if (l !== k) __tr.push(k); }, 50); }); await page.waitForTimeout(ms); return page.evaluate(() => { clearInterval(__iv); return __tr; }); };
// 1. stationary pointer on the ball
await setup(); let s = await st(); await page.mouse.move(s.x + 200, s.y); await page.waitForTimeout(200); await page.mouse.move(s.x + 3, s.y); await page.waitForTimeout(400);
console.log("rest-on-ball (after slow arrival then still)", JSON.stringify(await st()));
// 2. slow sweep left through it (about 120 px/s)
await setup(); s = await st(); await page.mouse.move(s.x + 150, s.y + 5); await page.waitForTimeout(150);
for (let i = 0; i < 40; i++) { await page.mouse.move(s.x + 150 - i * 6, s.y + 5); await page.waitForTimeout(40); }
let a = await st(); console.log("slow sweep -x:", JSON.stringify(a)); await snap(0); console.log("  cat after:", JSON.stringify(await trace(2500))); await snap(1);
// 3. fast swipe down-right through it (about 2000 px/s)
await setup(); s = await st(); await page.mouse.move(s.x - 160, s.y - 120); await page.waitForTimeout(150);
for (let i = 1; i <= 10; i++) { await page.mouse.move(s.x - 160 + i * 32, s.y - 120 + i * 24); await page.waitForTimeout(16); }
a = await st(); console.log("fast swipe +x+y:", JSON.stringify(a)); await snap(2); console.log("  cat after:", JSON.stringify(await trace(3000))); await snap(3);
// 4. hover, grab, carry, throw
await setup(); s = await st(); await page.mouse.move(s.x + 2, s.y + 2); await page.waitForTimeout(250); console.log("hover:", JSON.stringify(await st()));
await page.mouse.down(); await page.waitForTimeout(150); console.log("pressed:", JSON.stringify(await st()));
for (let i = 1; i <= 20; i++) { await page.mouse.move(s.x - i * 12, s.y + i * 10); await page.waitForTimeout(30); }
await page.waitForTimeout(1200); a = await st(); console.log("carried (pointer at", (s.x - 240) | 0, (s.y + 200) | 0, "):", JSON.stringify(a), "z-index", await page.evaluate(() => [...document.querySelectorAll(".yarn-sprite")].map(c => c.style.zIndex).join(","))); await snap(4);
for (let i = 1; i <= 8; i++) { await page.mouse.move(s.x - 240 + i * 30, s.y + 200 - i * 6); await page.waitForTimeout(16); }
await page.mouse.up(); await page.waitForTimeout(60); a = await st(); console.log("thrown +x:", JSON.stringify(a)); await snap(5); console.log("  cat after:", JSON.stringify(await trace(3500))); await snap(6);
// 5. click without moving: just drops
await setup(); s = await st(); await page.mouse.move(s.x, s.y); await page.waitForTimeout(200); await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up(); await page.waitForTimeout(700); a = await st(); console.log("click-drop:", JSON.stringify(a), "moved px", Math.hypot(a.x - s.x, a.y - s.y) | 0);
// 6. input safety: selection by drag in text, link click, wheel
const sel = await page.evaluate(() => { const p = [...document.querySelectorAll("p")].find(e => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < 800 && r.width > 200; }); const r = p.getBoundingClientRect(); return { x: r.left + 10, y: r.top + 8, w: r.width }; });
await page.evaluate(q => { const Y = __yarncat, w = Y.world; Y.ball.place(w, w.desk, q.x + q.w + 60, w.deskZ(scrollY + q.y + 40)); }, sel); await page.waitForTimeout(200);
await page.mouse.move(sel.x, sel.y); await page.mouse.down(); await page.mouse.move(sel.x + 200, sel.y + 2, { steps: 8 }); await page.mouse.up();
console.log("selection next to ball:", JSON.stringify(await page.evaluate(() => getSelection().toString().slice(0, 40))));
await page.evaluate(() => getSelection().removeAllRanges());
const link = await page.evaluate(() => { const a = [...document.querySelectorAll("main a[href]")].find(e => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < 850 && r.width > 20; }); const r = a.getBoundingClientRect(); window.__clicked = 0; a.addEventListener("click", ev => { window.__clicked++; ev.preventDefault(); }); return { x: r.left + r.width / 2, y: r.top + r.height / 2, t: a.textContent.slice(0, 20) }; });
await page.evaluate(q => { const Y = __yarncat, w = Y.world, b = Y.ball; b.place(w, w.desk, q.x, 0); b.z = (q.y + scrollY + b.r * w.cosE) / w.sinE; }, link); await page.waitForTimeout(150);
await page.mouse.move(link.x, link.y); await page.waitForTimeout(100); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(100);
console.log("link under ball", link.t, "clicks:", await page.evaluate(() => __clicked), JSON.stringify(await st()));
const y0 = await page.evaluate(() => scrollY); await page.mouse.wheel(0, 300); await page.waitForTimeout(400); console.log("wheel scrolled by", (await page.evaluate(() => scrollY)) - y0);
execFileSync("python3", ["-c", `
import sys
from PIL import Image
fs=sys.argv[1:]; ims=[Image.open(f).convert('RGB').resize((720,450)) for f in fs]
o=Image.new('RGB',(720*4,450*2))
for k,im in enumerate(ims): o.paste(im,((k%4)*720,(k//4)*450))
o.save('v_user.png')`, ...shots]);
for (const f of shots) fs.unlinkSync(f);
