import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

/* The cat's clips, from their own file (cat/anim.bin, written by scripts/cat/pack/pack.mjs): a
 * glTF file spends ~200 bytes of JSON on every animated bone of every clip, more than the keys
 * themselves once those are compressed, so the model ships without them.
 *   u32 header length, header (JSON, padded to 4), rotations, positions
 * Rotations are quaternions through meshopt's quaternion filter and vertex codec (4 × int16 each),
 * positions 3 (+1) × int16 of `pScale`; both in clip order, channel by channel, key by key. A
 * channel that does not move has one key. */
type Decoder = { ready: Promise<void>; decodeGltfBuffer(target: Uint8Array, count: number, size: number, source: Uint8Array, mode: string, filter?: string): void };
type Head = {
  v: number; nodes: string[]; nq: number; np: number; qBytes: number; pBytes: number; pScale: number;
  clips: { n: string; t: number[]; e: number; r: number[]; p: number[] }[];
};

export async function loadClips(file: Promise<Response>, g: GLTF, decoder: Decoder): Promise<THREE.AnimationClip[]> {
  const res = await file;
  if (!res.ok) throw new Error("clips: " + res.status);
  const buf = await res.arrayBuffer(), dv = new DataView(buf), hl = dv.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))) as Head;
  if (head.v !== 1) throw new Error("clips: version");
  await decoder.ready;
  const q = new Int16Array(head.nq * 4), p = new Int16Array(head.np * 4);
  decoder.decodeGltfBuffer(new Uint8Array(q.buffer), head.nq, 8, new Uint8Array(buf, 4 + hl, head.qBytes), "ATTRIBUTES", "QUATERNION");
  decoder.decodeGltfBuffer(new Uint8Array(p.buffer), head.np, 8, new Uint8Array(buf, 4 + hl + head.qBytes, head.pBytes), "ATTRIBUTES");
  // the objects the loader made of the model's nodes, by the names they have in the file
  const defs = (g.parser.json.nodes ?? []) as { name?: string }[];
  const names = await Promise.all(head.nodes.map(async n => {
    const i = defs.findIndex(d => d.name === n);
    if (i < 0) throw new Error("clips: no node " + n);
    const o = (await g.parser.getDependency("node", i)) as THREE.Object3D;
    return o.name || o.uuid;
  }));
  let qi = 0, pi = 0;
  const one = new Float32Array([0]);
  return head.clips.map(c => {
    const times = c.e ? Float32Array.from({ length: c.t[0] }, (_, i) => c.t[1] + i * c.t[2]) : Float32Array.from(c.t);
    const tracks: THREE.KeyframeTrack[] = [];
    for (let i = 0; i < c.r.length; i += 2) {
      const n = c.r[i + 1] ? 1 : times.length, v = new Float32Array(n * 4);
      for (let k = 0; k < n * 4; k++) v[k] = Math.max(-1, q[qi++] / 32767);
      tracks.push(new THREE.QuaternionKeyframeTrack(names[c.r[i]] + ".quaternion", n === 1 ? one : times, v));
    }
    for (let i = 0; i < c.p.length; i += 2) {
      const n = c.p[i + 1] ? 1 : times.length, v = new Float32Array(n * 3);
      for (let k = 0; k < n; k++, pi += 4) { v[k * 3] = (p[pi] / 32767) * head.pScale; v[k * 3 + 1] = (p[pi + 1] / 32767) * head.pScale; v[k * 3 + 2] = (p[pi + 2] / 32767) * head.pScale; }
      tracks.push(new THREE.VectorKeyframeTrack(names[c.p[i]] + ".position", n === 1 ? one : times, v));
    }
    return new THREE.AnimationClip(c.n, times[times.length - 1], tracks);
  });
}
