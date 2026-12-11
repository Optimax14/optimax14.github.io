// every act through the animator: which clip plays, and no NaN bones
await page.evaluate(() => scrollTo(0, 1750)); await page.waitForTimeout(500);
const out = await page.evaluate(async () => {
  const Y = __yarncat, c = Y.cat, a = Y.anim; const ou = a.update.bind(a); let ctl = null, sub = 0;
  c.update = () => {}; c.control = () => ctl; a.update = () => { for (let i = 0; i < sub; i++) { ou(1 / 60, ctl); ctl.t += 1 / 60; } sub = 0; };
  const step = n => new Promise(r => { sub = n; requestAnimationFrame(() => requestAnimationFrame(r)); });
  const acts = ["idle","move","sit","look","groom","scratch","yawn","loaf","sleep","wake","crouch","prep","air","land","swat","bat","stretch","startle","bump","pounce","sitwrap","lookup","knead","rollback","turnL","idle","turnR","idle","held","fall","shake","beg","eat","chew","idle"];
  const res = [], seen = new Set();
  for (const act of acts) {
    ctl = { act, t: 0, gait: act === "crouch" ? "stalk" : "trot", rate: act === "move" || act === "crouch" ? 0.8 : 0, turn: 0, vy: 0, look: null, wiggle: 0, leftToCam: true, mood: "idle", hang: 0.2, swingV: 1 };
    let names = [];
    for (let k = 0; k < 40; k++) { await step(12); const n = a.clipTime().name; if (names[names.length - 1] !== n) names.push(n); seen.add(n); if (k > 3 && a.left() === 0) break; }
    let bad = 0; a.object.traverse(o => { if (o.matrixWorld.elements.some(x => !isFinite(x))) bad++; });
    res.push(act + ": " + names.join(">") + (bad ? " NaN!" + bad : ""));
  }
  for (const g of ["walk", "run", "chase_ball"]) { ctl = { act: "move", t: 0, gait: g, rate: 1, turn: 0, vy: 0, look: null, wiggle: 0, leftToCam: true, mood: "run" }; await step(60); seen.add(a.clipTime().name); res.push(g + ": " + a.clipTime().name); }
  return res.join("\n") + "\nSEEN " + seen.size + " " + [...seen].sort().join(",");
});
console.log(out);
