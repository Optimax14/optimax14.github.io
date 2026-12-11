import { describe, expect, it } from "vitest";
import { SparseCholesky, gridNestedDissection } from "../client/src/terminal/sparseChol";

// the cloth demo's stencil on an R×C grid: structural, shear and bending springs
function grid(R: number, C: number) {
  const e: number[] = [];
  const at = (r: number, c: number) => r * C + c;
  for (let r = 0; r < R; r++)
    for (let c = 0; c < C; c++)
      for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1], [0, 2], [2, 0]]) {
        const rr = r + dr, cc = c + dc;
        if (rr < R && cc >= 0 && cc < C) e.push(at(r, c), at(rr, cc));
      }
  return Int32Array.from(e);
}

function residual(ch: SparseCholesky, n: number, edges: Int32Array, d: Float64Array, w: Float64Array) {
  const b = new Float64Array(3 * n).map((_, i) => Math.sin(i * 1.7) + 0.3);
  const x = b.slice();
  ch.solve3(x);
  const Ax = new Float64Array(3 * n);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) Ax[3 * i + k] += d[i] * x[3 * i + k];
  for (let e = 0; e < w.length; e++) {
    const i = edges[2 * e], j = edges[2 * e + 1];
    for (let k = 0; k < 3; k++) {
      const f = w[e] * (x[3 * i + k] - x[3 * j + k]);
      Ax[3 * i + k] += f;
      Ax[3 * j + k] -= f;
    }
  }
  return Math.max(...Ax.map((v, i) => Math.abs(v - b[i])));
}

describe("sparse Cholesky for the cloth demo", () => {
  const R = 9, C = 11, n = R * C;
  const edges = grid(R, C);
  const m = edges.length / 2;

  it("nested dissection is a permutation and beats the natural order on fill", () => {
    const nd = gridNestedDissection(R, C);
    expect([...nd].sort((a, b) => a - b)).toEqual([...Array(n).keys()]);
    const big = grid(32, 32);
    const a = new SparseCholesky(1024, big, gridNestedDissection(32, 32));
    const b = new SparseCholesky(1024, big, Int32Array.from(Array(1024).keys()));
    expect(a.nnzL).toBeLessThan(b.nnzL);
  });

  it("solves, and rank-one updates/downdates match a fresh factorization", () => {
    const d = new Float64Array(n).fill(0.6);
    const w = new Float64Array(m).map((_, e) => 1 + (e % 5));
    const ch = new SparseCholesky(n, edges, gridNestedDissection(R, C));
    ch.factor(d, w, edges);
    expect(residual(ch, n, edges, d, w)).toBeLessThan(1e-9);
    // pin two vertices, tear three springs, then unpin one
    ch.update(3, -1, 500, 1), (d[3] += 500);
    ch.update(50, -1, 500, 1), (d[50] += 500);
    for (const e of [4, 17, 40]) ch.update(edges[2 * e], edges[2 * e + 1], w[e], -1), (w[e] = 0);
    ch.update(3, -1, 500, -1), (d[3] -= 500);
    expect(residual(ch, n, edges, d, w)).toBeLessThan(1e-8);
    const fresh = new SparseCholesky(n, edges, gridNestedDissection(R, C));
    fresh.factor(d, w, edges);
    for (let p = 0; p < fresh.nnzL; p++) expect(Math.abs(fresh.Lx[p] - ch.Lx[p])).toBeLessThan(1e-9);
  });
});
