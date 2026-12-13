// The cat as it is shipped: the model without its clips (stripped.glb, for gltf-transform to
// compress) and the clips on their own, tightly (anim.bin). See pack.sh, and loadClips in
// client/src/components/yarncat/clips.ts for the reader.
//   node pack.mjs <source.glb> <stripped.glb> <anim.bin> <path to the meshoptimizer package>
// A glTF file spends ~200 bytes of JSON on every animated bone of every clip (1258 of them: 280 KB
// before a single keyframe), so the clips do not stay in it. Here: keys thinned where the motion
// allows (never further than ANG degrees / POS model units from the original at any original key),
// still bones kept as one key, rotations at BITS bits, all through meshopt's vertex codec.
import fs from "fs";
const [src, outGlb, outAnim, mopt] = process.argv.slice(2);
const { MeshoptEncoder } = await import(mopt + "/meshopt_encoder.js");
await MeshoptEncoder.ready;
const ANG = +(process.env.ANG || 0.3), POS = +(process.env.POS || 0.0008), BITS = +(process.env.BITS || 12), MAXF = +(process.env.MAXF || 4);

const b = fs.readFileSync(src), jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl).toString("utf8"));
const bl = b.readUInt32LE(20 + jl), bin = b.subarray(28 + jl, 28 + jl + bl);
const NC = { SCALAR: 1, VEC3: 3, VEC4: 4 };
const acc = i => {
  const a = j.accessors[i], v = j.bufferViews[a.bufferView], n = NC[a.type];
  if (v.byteStride) throw new Error("accessor " + i + ": unstrided expected");
  const o = (bin.byteOffset - b.byteOffset) + (v.byteOffset || 0) + (a.byteOffset || 0), f = new Float32Array(a.count * n);
  for (let k = 0; k < f.length; k++) {
    if (a.componentType === 5126) f[k] = b.readFloatLE(o + 4 * k);
    else if (a.componentType === 5122 && a.normalized) f[k] = Math.max(-1, b.readInt16LE(o + 2 * k) / 32767);
    else throw new Error("accessor " + i + ": float or normalized short expected");
  }
  return { n: a.count, w: n, f };
};
const slerp = (a, ao, c, co, t, out) => {
  let x0 = a[ao], y0 = a[ao + 1], z0 = a[ao + 2], w0 = a[ao + 3], x1 = c[co], y1 = c[co + 1], z1 = c[co + 2], w1 = c[co + 3];
  let cos = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;
  if (cos < 0) { cos = -cos; x1 = -x1; y1 = -y1; z1 = -z1; w1 = -w1; }
  let s = 1 - t, u = t;
  if (cos < 0.9995) { const th = Math.acos(cos), sn = Math.sin(th); s = Math.sin(s * th) / sn; u = Math.sin(u * th) / sn; }
  out[0] = x0 * s + x1 * u; out[1] = y0 * s + y1 * u; out[2] = z0 * s + z1 * u; out[3] = w0 * s + w1 * u;
  const l = Math.hypot(out[0], out[1], out[2], out[3]); out[0] /= l; out[1] /= l; out[2] /= l; out[3] /= l;
};
// (the angle between two rotations, from the sine of the half of it: the cosine cannot tell a hundredth of a degree from none)
const angle = (a, ao, c, co) => {
  const la = Math.hypot(a[ao], a[ao + 1], a[ao + 2], a[ao + 3]), lc = Math.hypot(c[co], c[co + 1], c[co + 2], c[co + 3]);
  let dot = 0; for (let k = 0; k < 4; k++) dot += a[ao + k] * c[co + k];
  const sg = dot < 0 ? -1 : 1; let d2 = 0;
  for (let k = 0; k < 4; k++) { const e = a[ao + k] / la - (sg * c[co + k]) / lc; d2 += e * e; }
  return (4 * Math.asin(Math.min(1, Math.sqrt(d2) / 2)) * 180) / Math.PI;
};
/** the worst a channel strays when only the keys `keep` (indices) are kept */
const stray = (ch, keep) => {
  let worst = 0; const o = [0, 0, 0, 0];
  for (let s = 0; s + 1 < keep.length; s++) {
    const i0 = keep[s], i1 = keep[s + 1];
    for (let i = i0 + 1; i < i1; i++) {
      const t = (ch.t[i] - ch.t[i0]) / (ch.t[i1] - ch.t[i0]);
      if (ch.w === 4) { slerp(ch.f, i0 * 4, ch.f, i1 * 4, t, o); worst = Math.max(worst, angle(o, 0, ch.f, i * 4) / ANG); }
      else for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(ch.f[i0 * 3 + k] * (1 - t) + ch.f[i1 * 3 + k] * t - ch.f[i * 3 + k]) / POS);
    }
  }
  return worst;
};
const nodes = [], nodeIx = new Map();
const nodeOf = i => { if (!nodeIx.has(i)) { nodeIx.set(i, nodes.length); nodes.push(i); } return nodeIx.get(i); };
const quats = [], poss = []; let posMax = 0, keysIn = 0, keysOut = 0;
const clips = j.animations.map(a => {
  const chs = a.channels.map(c => {
    const s = a.samplers[c.sampler];
    if ((s.interpolation || "LINEAR") !== "LINEAR") throw new Error(a.name + ": LINEAR expected");
    if (c.target.path !== "rotation" && c.target.path !== "translation") throw new Error(a.name + ": " + c.target.path);
    const t = acc(s.input), v = acc(s.output);
    return { node: c.target.node, rot: c.target.path === "rotation", t: t.f, in: s.input, n: t.n, w: v.w, f: v.f };
  });
  const full = chs.reduce((m, c) => (c.n > m.n ? c : m), chs[0]);
  for (const c of chs) {
    c.still = true;
    for (let i = 1; i < c.n && c.still; i++) {
      if (c.rot ? angle(c.f, 0, c.f, i * 4) > ANG * 0.25 : Math.max(Math.abs(c.f[i * 3] - c.f[0]), Math.abs(c.f[i * 3 + 1] - c.f[1]), Math.abs(c.f[i * 3 + 2] - c.f[2])) > POS * 0.25) c.still = false;
    }
    if (!c.still && (c.n !== full.n || c.t.some((x, i) => Math.abs(x - full.t[i]) > 1e-6))) throw new Error(a.name + ": channels keyed at different times");
  }
  // every f-th key (and the last), the largest f that strays no further than allowed
  let keep = null;
  for (let f = MAXF; f >= 1 && !keep; f--) {
    const k = []; for (let i = 0; i < full.n - 1; i += f) k.push(i); k.push(full.n - 1);
    if (f === 1 || chs.every(c => c.still || stray(c, k) <= 1)) keep = k;
  }
  // (the times: a count and a step where they are even, which is nearly always)
  const ts = keep.map(i => full.t[i]), step = ts.length > 1 ? (ts[ts.length - 1] - ts[0]) / (ts.length - 1) : 0;
  const even = ts.every((x, i) => Math.abs(x - (ts[0] + i * step)) < 2e-5);
  const out = { n: a.name, t: even ? [ts.length, +ts[0].toFixed(6), +step.toFixed(8)] : ts.map(x => +x.toFixed(6)), e: even ? 1 : 0, r: [], p: [] };
  for (const c of chs) {
    const ks = c.still ? [0] : keep;
    keysIn += c.n; keysOut += ks.length;
    (c.rot ? out.r : out.p).push(nodeOf(c.node), c.still ? 1 : 0);
    for (const i of ks) {
      if (c.rot) quats.push(c.f[i * 4], c.f[i * 4 + 1], c.f[i * 4 + 2], c.f[i * 4 + 3]);
      else { poss.push(c.f[i * 3], c.f[i * 3 + 1], c.f[i * 3 + 2]); posMax = Math.max(posMax, Math.abs(c.f[i * 3]), Math.abs(c.f[i * 3 + 1]), Math.abs(c.f[i * 3 + 2])); }
    }
  }
  return out;
});
// rotations: meshopt's quaternion filter (BITS bits), then its vertex codec (version 0: what the
// decoder that ships with three reads); positions: 16 bits of the largest, same codec
const nq = quats.length / 4, np = poss.length / 3;
const qf = MeshoptEncoder.encodeFilterQuat(new Float32Array(quats), nq, 8, BITS);
const qb = MeshoptEncoder.encodeVertexBufferLevel(qf, nq, 8, 2, 0);
const pi = new Int16Array(np * 4);
for (let i = 0; i < np; i++) for (let k = 0; k < 3; k++) pi[i * 4 + k] = Math.round((poss[i * 3 + k] / (posMax || 1)) * 32767);
const pb = MeshoptEncoder.encodeVertexBufferLevel(new Uint8Array(pi.buffer), np, 8, 2, 0);
const head = Buffer.from(JSON.stringify({ v: 1, nodes: nodes.map(i => j.nodes[i].name), nq, np, qBytes: qb.length, pBytes: pb.length, pScale: posMax || 1, clips }), "utf8");
const pad = (4 - (head.length % 4)) % 4, hl = Buffer.alloc(4);
hl.writeUInt32LE(head.length + pad);
fs.writeFileSync(outAnim, Buffer.concat([hl, head, Buffer.alloc(pad, 32), Buffer.from(qb), Buffer.from(pb)]));
// read it back the way the page does, and say how far it is from the source
{
  const { MeshoptDecoder } = await import(mopt + "/meshopt_decoder.mjs");
  await MeshoptDecoder.ready;
  const q = new Int16Array(nq * 4), p = new Int16Array(np * 4);
  MeshoptDecoder.decodeGltfBuffer(new Uint8Array(q.buffer), nq, 8, qb, "ATTRIBUTES", "QUATERNION");
  MeshoptDecoder.decodeGltfBuffer(new Uint8Array(p.buffer), np, 8, pb, "ATTRIBUTES");
  let wa = 0, wp = 0; const f = new Float32Array(4);
  let sum = 0, big = 0, ln = 9;
  for (let i = 0; i < nq; i++) { for (let k = 0; k < 4; k++) f[k] = q[i * 4 + k] / 32767; const e = angle(f, 0, quats, i * 4); wa = Math.max(wa, e); sum += e; if (e > 0.2) big++; ln = Math.min(ln, Math.hypot(quats[i * 4], quats[i * 4 + 1], quats[i * 4 + 2], quats[i * 4 + 3])); }
  console.log(`rotation error: mean ${(sum / nq).toFixed(4)} deg, over 0.2 deg: ${big} of ${nq}; shortest source quaternion ${ln.toFixed(4)}`);
  for (let i = 0; i < np; i++) for (let k = 0; k < 3; k++) wp = Math.max(wp, Math.abs((p[i * 4 + k] / 32767) * (posMax || 1) - poss[i * 3 + k]));
  console.log(`read back: rotations within ${wa.toFixed(3)} deg, positions within ${wp.toExponential(1)} (model units) of the source keys`);
}
// the model without its clips (their accessors go when gltf-transform prunes it)
delete j.animations;
let js = Buffer.from(JSON.stringify(j), "utf8");
js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
const h = Buffer.alloc(12), c0 = Buffer.alloc(8), c1 = Buffer.alloc(8);
h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
c0.writeUInt32LE(js.length, 0); c0.writeUInt32LE(0x4e4f534a, 4); c1.writeUInt32LE(bin.length, 0); c1.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(outGlb, Buffer.concat([h, c0, js, c1, bin]));
console.log(`clips ${clips.length}, keys ${keysIn} -> ${keysOut}, header ${head.length} B, rotations ${qb.length} B, positions ${pb.length} B, anim.bin ${fs.statSync(outAnim).size} B`);
console.log("keys kept per clip:", clips.map(c => `${c.n} ${c.e ? c.t[0] : c.t.length}`).join(", "));
