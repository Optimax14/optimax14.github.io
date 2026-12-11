await page.evaluate(() => scrollTo(0, 1750)); await page.waitForTimeout(500);
console.log(await page.evaluate(async () => {
  const Y = __yarncat, c = Y.cat, a = Y.anim; const ou = a.update.bind(a); let ctl = null, sub = 0, log = null;
  const bones = []; a.object.traverse(o => { if (o.isBone) bones.push(o); });
  const snap = () => { a.object.updateMatrixWorld(true); const e0 = a.object.matrixWorld.elements, S = Math.hypot(e0[0], e0[1], e0[2]); return bones.map(o => { const e = o.matrixWorld.elements; return [(e[12] - e0[12]) / S, (e[13] - e0[13]) / S, (e[14] - e0[14]) / S, Math.hypot(e[0], e[1], e[2]) / S]; }); };
  c.update = () => {}; c.control = () => ctl;
  a.update = () => { for (let i = 0; i < sub; i++) { ou(1 / 60, ctl); ctl.t += 1 / 60; const s = snap(); if (log.prev) s.forEach((p, k) => { const q = log.prev[k]; const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (!(d <= log.jump)) { log.jump = d; log.who = bones[k].name + "@" + a.clipTime().name + " " + a.clipTime().t.toFixed(2); } if (!(Math.hypot(p[0], p[1], p[2]) <= log.far)) log.far = Math.hypot(p[0], p[1], p[2]); if (!(p[3] <= log.sc)) log.sc = p[3]; if (p.some(x => !isFinite(x))) log.nan++; }); log.prev = s; } sub = 0; };
  const step = n => new Promise(r => { sub = n; requestAnimationFrame(() => requestAnimationFrame(r)); });
  const acts = ["idle","sit","look","groom","scratch","yawn","loaf","sleep","wake","crouch","prep","air","land","swat","bat","stretch","startle","bump","pounce","sitwrap","lookup","knead","rollback","turnL","idle","turnR","idle","turnL90","idle","turnR90","idle","held","fall","shake","beg","eat","chew","rub","rubR","arch","squint","squintSit","flop","idle","flop","sit","squintSit","rub","move:walk","move:trot","move:run","move:chase_ball","idle"];
  const out = []; const seen = new Set();
  for (const A of acts) {
    const [act, gait] = A.split(":");
    ctl = { act, t: 0, gait: gait || "walk", rate: gait ? 1 : 0, turn: gait ? 0.8 : 0, vy: 0, look: null, wiggle: 0, leftToCam: false, mood: gait === "run" ? "run" : "idle", hang: 0, swingV: 0 };
    log = { prev: null, jump: 0, far: 0, sc: 0, nan: 0, who: "" };
    for (let k = 0; k < 14; k++) { await step(30); seen.add(a.clipTime().name); }
    out.push(`${A.padEnd(16)} nan ${log.nan} far ${log.far.toFixed(2)} scale ${log.sc.toFixed(2)} max step ${log.jump.toFixed(3)} BL (${log.who}) now ${a.clipTime().name}`);
  }
  return out.join("\n") + "\nclips seen: " + [...seen].sort().join(" ");
}));
