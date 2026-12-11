await page.evaluate(() => scrollTo(0, 1750)); await page.waitForTimeout(500);
console.log(await page.evaluate(async () => {
  const Y = __yarncat, c = Y.cat, a = Y.anim; const ou = a.update.bind(a); let ctl = null, sub = 0;
  c.update = () => {}; c.control = () => ctl; a.update = () => { for (let i = 0; i < sub; i++) { ou(1 / 60, ctl); ctl.t += 1 / 60; } sub = 0; };
  const step = n => new Promise(r => { sub = n; requestAnimationFrame(() => requestAnimationFrame(r)); });
  const tip = a.object.getObjectByName("tail7"), base = a.object.getObjectByName("tail1"); const out = [];
  for (const [act, mood] of [["crouch", "stalk"], ["idle", "idle"], ["idle", "annoyed"], ["idle", "happy"]]) {
    ctl = { act, t: 0, gait: "stalk", rate: 0, turn: 0, vy: 0, look: null, wiggle: 0, leftToCam: true, mood };
    await step(120); const zs = [], ys = [];
    for (let k = 0; k < 80; k++) { await step(6); const p = a.object.worldToLocal(tip.getWorldPosition(base.position.clone())), q = a.object.worldToLocal(base.getWorldPosition(base.position.clone())); zs.push(+(p.z - q.z).toFixed(2)); ys.push(+(p.y - q.y).toFixed(2)); }
    out.push(mood + " side(body lengths) " + zs.join(" ") + "\n   up min " + Math.min(...ys) + " max " + Math.max(...ys));
  }
  return out.join("\n");
}));
