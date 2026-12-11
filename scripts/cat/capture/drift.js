await page.evaluate(() => scrollTo(0, 1750)); await page.waitForTimeout(500);
console.log(await page.evaluate(async () => {
  const Y = __yarncat, c = Y.cat, a = Y.anim; const ou = a.update.bind(a); let ctl = null, sub = 0;
  c.update = () => {}; c.control = () => ctl; a.update = () => { for (let i = 0; i < sub; i++) { ou(1 / 60, ctl); ctl.t += 1 / 60; } sub = 0; };
  const step = n => new Promise(r => { sub = n; requestAnimationFrame(() => requestAnimationFrame(r)); });
  const mk = act => ({ act, t: 0, gait: "walk", rate: act === "crouch" ? 0 : 0, turn: 0, vy: 0, look: null, wiggle: act === "crouch" ? 0.6 : 0, leftToCam: false, mood: act === "crouch" ? "stalk" : "idle", hang: 0, swingV: 0 });
  const measure = () => {
    a.object.updateMatrixWorld(true);
    const e0 = a.object.matrixWorld.elements, S = Math.hypot(e0[0], e0[1], e0[2]);
    let far = 0, sc = 0, qn = 0, who = "", x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    a.object.traverse(o => { if (!o.isBone) return; const e = o.matrixWorld.elements;
      const d = Math.hypot(e[12] - e0[12], e[13] - e0[13], e[14] - e0[14]) / S; if (d > far) { far = d; who = o.name; }
      sc = Math.max(sc, Math.hypot(e[0], e[1], e[2]) / S); qn = Math.max(qn, Math.abs(o.quaternion.length() - 1));
      x0 = Math.min(x0, e[12]); x1 = Math.max(x1, e[12]); y0 = Math.min(y0, e[13]); y1 = Math.max(y1, e[13]); });
    return { far, sc, qn, who, ext: Math.hypot(x1 - x0, y1 - y0) / S };
  };
  const out = [];
  for (const act of ["idle", "sit", "sitwrap", "groom", "sleep", "crouch", "held", "sit", "idle"]) {
    ctl = mk(act);
    const row = [];
    for (let k = 0; k < 13; k++) { await step(120); const m = measure(); row.push(`${m.far.toFixed(2)}/${m.sc.toFixed(2)}/${m.ext.toFixed(2)}`); if (k === 12) row.push(`|q|-1 ${m.qn.toFixed(3)} far=${m.who} clip=${a.clipTime().name}`); }
    out.push(act.padEnd(8) + row.join(" "));
  }
  return "act: every 2 s for 26 s: farthest bone from root (body lengths) / largest bone scale (1 = normal... relative to root) / bone-cloud extent (BL)\n" + out.join("\n");
}));
