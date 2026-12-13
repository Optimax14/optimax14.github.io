
import * as THREE from "/@fs/home/itaykadosh/Projects/optimax14.github.io/node_modules/three/build/three.module.js";
import { GLTFLoader } from "/@fs/home/itaykadosh/Projects/optimax14.github.io/node_modules/three/examples/jsm/loaders/GLTFLoader.js";
const q = new URLSearchParams(window.__qs);
const cell = +(q.get("cell") || 300);
const views = (q.get("views") || "side,desk0,desk90,desk180,desk270,front").split(",");
const times = (q.get("t") || "0").split(",").map(Number);
const clips = (q.get("clip") || "").split(",");
const span = +(q.get("span") || 0.95);
const canvas = document.createElement("canvas"); canvas.style.cssText="position:fixed;left:0;top:0;z-index:99999"; document.body.appendChild(canvas); window.__canvas = canvas;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "low-power" });
const rows = Math.max(times.length, clips.length);
renderer.setSize(cell * views.length, cell * rows);
renderer.setClearColor(q.get("bg") ? +q.get("bg") : 0x16161a);
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x4a4036, 2.0));
const key = new THREE.DirectionalLight(0xfff1de, 3.0); key.position.set(-0.5, 1.2, 0.9); scene.add(key);
const rim = new THREE.DirectionalLight(0xc8d8ff, 1.4); rim.position.set(0.7, 0.7, -1.0); scene.add(rim);
new GLTFLoader().load(q.get("glb") || "/cat.glb", g => {
  g.scene.traverse(o => { if (o.isMesh) { o.frustumCulled = false; } });
  scene.add(g.scene);
  const mixer = new THREE.AnimationMixer(g.scene);
  const cam = new THREE.OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.01, 50);
  const draw = () => {
  renderer.setScissorTest(true);
  let prev = null;
  for (let r = 0; r < rows; r++) {
    const name = clips[Math.min(r, clips.length - 1)], t = times[Math.min(r, times.length - 1)];
    const clip = g.animations.find(a => a.name === name);
    if (prev) prev.stop();
    if (clip) { prev = mixer.clipAction(clip); prev.play(); mixer.setTime(Math.min(t, clip.duration - 1e-4)); }
    views.forEach((v, i) => {
      const E = (38 * Math.PI) / 180, cc = (q.get("c") || "0,0.16,-0.05").split(",").map(Number), c = new THREE.Vector3(cc[0], cc[1], cc[2]);
      const d = new THREE.Vector3(-1, 0, 0);
      if (v === "side") d.set(-1, 0, 0); else if (v === "front") d.set(0, 0, 1); else if (v === "top") d.set(0, 1, 0.001); else if (v === "q") d.set(-0.6, 0.25, 0.75).normalize(); else if (v === "under") d.set(-0.5, -0.6, 0.3).normalize();
      else { const th = (+v.replace("desk", "") * Math.PI) / 180; d.set(-Math.cos(th) * Math.cos(E), Math.sin(E), Math.sin(th) * Math.cos(E)); }
      cam.position.copy(c).addScaledVector(d, 5); cam.up.set(0, 1, 0); if (v === "top") cam.up.set(0, 0, 1); cam.lookAt(c); cam.updateMatrixWorld();
      renderer.setViewport(i * cell, (rows - 1 - r) * cell, cell, cell); renderer.setScissor(i * cell, (rows - 1 - r) * cell, cell, cell);
      renderer.render(scene, cam);
    });
  }
  };
  const loop = () => { draw(); window.__ready = true; requestAnimationFrame(loop); }; loop();

});
