// dev-only model viewer for the cat authoring scripts (scripts/cat): a grid of plain shaded views
// of cat.glb at one clip time. ?glb=/cat/cat.glb&clip=walk&t=0.2[,0.4,...]&views=desk0,desk45,...&cell=360
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
const q = new URLSearchParams(location.search);
const cell = +(q.get("cell") || 360);
const views = (q.get("views") || "side,desk0,desk45,desk90,desk180,desk270,front,top").split(",");
const times = (q.get("t") || "0").split(",").map(Number);
const clips = (q.get("clip") || "").split(",");
const span = +(q.get("span") || 0.95);
const canvas = document.createElement("canvas"); (window as unknown as { __canvas: HTMLCanvasElement }).__canvas = canvas;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: "low-power" });
const rows = Math.max(times.length, clips.length);
renderer.setSize(cell * views.length, cell * rows);
renderer.setClearColor(0x16161a);
const scene = new THREE.Scene();
scene.add(new THREE.AmbientLight(0xffffff, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(0.4, 1, 0.6); scene.add(sun);
const grid = new THREE.GridHelper(1, 10, 0x444444, 0x2a2a2a); scene.add(grid);
new GLTFLoader().load(q.get("glb") || "/cat/cat.glb", g => {
  g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; const s = m.material as THREE.MeshStandardMaterial; s.metalness = 0; s.side = THREE.DoubleSide; } });
  scene.add(g.scene);
  const mixer = new THREE.AnimationMixer(g.scene);
  const cam = new THREE.OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.01, 50);
  renderer.setScissorTest(true);
  let prev: THREE.AnimationAction | null = null;
  for (let r = 0; r < rows; r++) {
    const name = clips[Math.min(r, clips.length - 1)], t = times[Math.min(r, times.length - 1)];
    const clip = g.animations.find(a => a.name === name);
    if (prev) prev.stop();
    if (clip) { prev = mixer.clipAction(clip); prev.play(); mixer.setTime(Math.min(t, clip.duration - 1e-4)); }
    views.forEach((v, i) => {
      const E = (38 * Math.PI) / 180, cc = (q.get("c") || "0,0.16,-0.05").split(",").map(Number), c = new THREE.Vector3(cc[0], cc[1], cc[2]);
      const d = new THREE.Vector3(-1, 0, 0);
      if (v === "side") d.set(-1, 0, 0); else if (v === "front") d.set(0, 0, 1); else if (v === "top") d.set(0, 1, 0.001); else if (v === "q") d.set(-0.6, 0.25, 0.75).normalize();
      else { const th = (+v.replace("desk", "") * Math.PI) / 180; // heading on screen: 0 = cat faces right, 90 = towards the viewer
        d.set(-Math.cos(th) * Math.cos(E), Math.sin(E), Math.sin(th) * Math.cos(E)); }
      cam.position.copy(c).addScaledVector(d, 5); cam.up.set(0, 1, 0); if (v === "top") cam.up.set(0, 0, 1); cam.lookAt(c); cam.updateMatrixWorld();
      renderer.setViewport(i * cell, (rows - 1 - r) * cell, cell, cell); renderer.setScissor(i * cell, (rows - 1 - r) * cell, cell, cell);
      renderer.render(scene, cam);
    });
  }
  (window as unknown as { __ready: boolean }).__ready = true;
});
