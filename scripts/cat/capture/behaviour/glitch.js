// per-frame glitch detector + light fuzz. Hits are printed grouped by kind with the state around them.
const secs = +(process.env.SECS || 50);
await page.evaluate(() => { sessionStorage.setItem("yarncat-entered", "1"); });
await page.evaluate(() => {
  const Y = __yarncat, c = Y.cat, b = Y.ball, L = Y.env.L; const G = (window.__g = { hits: [], n: 0, slow: 0, maxExt: 0, exts: [], cellsLog: [] });
  const bones = []; Y.anim.object.traverse(o => { if (o.isBone) bones.push(o); });
  let prev = null; const lastQ = bones.map(o => o.quaternion.clone());
  const st = () => c.activity + "/" + (c.air ? "air" : c.act) + "/" + Y.anim.clipTime().name;
  const hit = (kind, v, was) => { if (G.hits.length < 400) G.hits.push({ kind, v: +v.toFixed(1), was, now: st(), t: (performance.now() / 100 | 0) / 10 }); };
  const f = t => {
    const p = c.pt(), bp = b.pts(Y.world).c, dt = prev ? (t - prev.t) / 1000 : 0.016, held = c.held(), s = st();
    const vis = q => q.y > scrollY + 2 && q.y < scrollY + innerHeight + L * 0.7 && q.x > -L * 0.3 && q.x < innerWidth + L * 0.3; const onScreen = vis(p) && (!prev || vis(prev)); const bOn = bp.y > scrollY - b.r && bp.y < scrollY + innerHeight + b.r;
    if (prev && dt < 0.2) {
      G.n++;
      if (dt > 0.05) G.slow++;
      const free = !held && !prev.held && onScreen && prev.onScreen;
      const dj = Math.hypot(p.x - prev.x, p.y - prev.y);
      if (free && dj > Math.max(12, 4.2 * L * dt + 3)) hit("catJump px", dj, prev.s);
      const dy = Math.abs(Math.atan2(Math.sin(c.th - prev.th), Math.cos(c.th - prev.th))) * 57.3;
      if (free && dy > 25 && !/turn/.test(prev.s) && !/turn/.test(s)) hit("yawJump deg", dy, prev.s);
      let mb = 0, mn = ''; for (let i = 0; i < bones.length; i++) { const a = 2 * Math.acos(Math.min(1, Math.abs(bones[i].quaternion.dot(lastQ[i])))) * 57.3; if (a > mb) { mb = a; mn = bones[i].name; } }
      if (free && !/turn/.test(prev.s) && mb > 70 * Math.max(1, dt / 0.0167)) hit("bonePop deg", mb, prev.s + " [" + mn + " t=" + Y.anim.clipTime().t.toFixed(2) + " rate=" + c.rate.toFixed(2) + "]");
      const bj = Math.hypot(bp.x - prev.bx, bp.y - prev.by);
      if (bOn && prev.bOn && !b.away && !prev.baway && !b.held && !prev.bheld && !b.carried && !prev.bc && bj > Math.max(14, 7.5 * L * dt + 3)) hit("ballJump px", bj, prev.s);
      const cells = Y.prof.cells; G.cellsLog.push(cells); const cl = G.cellsLog; const k = cl.length;
      if (free && k > 6 && cl[k - 4] > 300 && cl[k - 2] < cl[k - 4] * 0.5 && cells > cl[k - 4] * 0.8 && Y.prof.faded < 0.3) hit("flicker cells", cl[k - 2], prev.s);
    }
    // size: the furthest bone from the root, in body lengths
    let ext = 0; const o = Y.anim.object, sc = o.scale.x || 1, v = bones[0].position.constructor ? new bones[0].position.constructor() : null;
    for (let i = 0; i < bones.length; i += 3) { bones[i].getWorldPosition(v); const d = Math.hypot(v.x - o.position.x, v.y - o.position.y, v.z - o.position.z) / sc; if (d > ext) ext = d; }
    G.exts.push(ext); if (ext > G.maxExt) G.maxExt = ext;
    if (!held && ext > 1.25) hit("size ext(L)", ext, prev ? prev.s : "");
    for (let i = 0; i < bones.length; i++) lastQ[i].copy(bones[i].quaternion);
    prev = { t, x: p.x, y: p.y, th: c.th, held, s, bx: bp.x, by: bp.y, bheld: b.held, bc: b.carried, onScreen, bOn, baway: b.away };
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
});
// light fuzz: pointer wander, wheel scrolls, a push at the ball, a short drag of the cat
const rnd = (a, b) => a + Math.random() * (b - a); const t0 = Date.now(); let k = 0;
while (Date.now() - t0 < secs * 1000) {
  k++; const r = Math.random();
  if (r < 0.4) await page.mouse.move(rnd(100, 1340), rnd(120, 820), { steps: 6 });
  else if (r < 0.65) { const d = rnd(-500, 700); for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, d / 5); await page.waitForTimeout(40); } }
  else if (r < 0.8) { const q = await page.evaluate(() => { const Y = __yarncat, p = Y.ball.pts(Y.world).c; return [p.x, p.y - scrollY]; }); if (q[1] > 80 && q[1] < 860) { await page.mouse.move(q[0] - 120, q[1] - 30); await page.mouse.move(q[0] + 60, q[1] + 10, { steps: 5 }); } }
  else if (r < 0.88) { const q = await page.evaluate(() => { const Y = __yarncat, p = Y.cat.pt(); return [p.x, p.y - scrollY - Y.env.L * 0.2]; }); if (q[1] > 100 && q[1] < 850) { await page.mouse.move(q[0], q[1], { steps: 3 }); await page.mouse.down(); await page.mouse.move(q[0] + rnd(-200, 200), q[1] - rnd(50, 200), { steps: 8 }); await page.waitForTimeout(300); await page.mouse.up(); } }
  await page.waitForTimeout(rnd(200, 900));
}
const R = await page.evaluate(() => { const G = __g, by = {}; for (const h of G.hits) (by[h.kind] = by[h.kind] || []).push(h); const e = G.exts.slice().sort((a, b) => a - b); return { frames: G.n, slowFrames: G.slow, worstCatMs: +__yarncat.prof.worst.toFixed(1), ext: { med: +e[e.length >> 1].toFixed(3), max: +G.maxExt.toFixed(3) }, kinds: Object.fromEntries(Object.entries(by).map(([k2, v]) => [k2, v.length])), eg: Object.fromEntries(Object.entries(by).map(([k2, v]) => { const m = {}; for (const h of v) { const key = h.was + " -> " + h.now; m[key] = m[key] || { n: 0, max: 0 }; m[key].n++; m[key].max = Math.max(m[key].max, h.v); } return [k2, Object.entries(m).sort((a, b) => b[1].n - a[1].n).slice(0, 6)]; })) }; });
console.log(JSON.stringify(R.kinds), "frames", R.frames, "slow>50ms", R.slowFrames, "worstCatMs", R.worstCatMs, "ext", JSON.stringify(R.ext));
for (const [k2, v] of Object.entries(R.eg)) { console.log(" " + k2 + ":"); for (const [key, m] of v) console.log("    x" + m.n + " max " + m.max + "  " + key); }
