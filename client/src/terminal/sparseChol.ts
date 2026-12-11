// A small sparse Cholesky for SPD matrices of the form
//   A = diag(d) + Σ_e w_e (e_i − e_j)(e_i − e_j)ᵀ
// (a weighted graph Laplacian plus a diagonal), with a fill-reducing ordering,
// an up-looking numeric factorization, and rank-one updates/downdates done in
// place along the elimination tree. The symbolic pattern is fixed at
// construction from every edge that may ever carry weight, so changing a
// weight (adding a pin, removing a spring) never changes the structure of L.

export class SparseCholesky {
  readonly n: number;
  /** perm[i] = position of vertex i in the elimination order */
  readonly perm: Int32Array;
  readonly parent: Int32Array;
  readonly Lp: Int32Array;
  Li: Int32Array;
  Lx: Float64Array;
  readonly nnzA: number;
  readonly nnzL: number;
  /** columns touched by the last update (elimination-tree path) */
  lastPath: number[] = [];

  // permuted upper triangle of A, by column: rows i ≤ k
  private Ap: Int32Array;
  private Ai: Int32Array;
  private Ax: Float64Array;
  private diagPos: Int32Array;
  private edgePos: Int32Array;
  private x: Float64Array;
  private w: Int32Array;
  private s: Int32Array;
  private c: Int32Array;
  private y: Float64Array;

  /** edges: flat [i0, j0, i1, j1, …]; order: elimination order (order[k] = vertex) */
  constructor(n: number, edges: Int32Array, order: Int32Array) {
    this.n = n;
    const perm = (this.perm = new Int32Array(n));
    for (let k = 0; k < n; k++) perm[order[k]] = k;
    const m = edges.length / 2;
    // column counts of the upper pattern (permuted)
    const cnt = new Int32Array(n).fill(1);
    for (let e = 0; e < m; e++) {
      const a = perm[edges[2 * e]], b = perm[edges[2 * e + 1]];
      cnt[Math.max(a, b)]++;
    }
    const Ap = (this.Ap = new Int32Array(n + 1));
    for (let k = 0; k < n; k++) Ap[k + 1] = Ap[k] + cnt[k];
    const Ai = (this.Ai = new Int32Array(Ap[n]));
    this.Ax = new Float64Array(Ap[n]);
    const fill = Ap.slice(0, n);
    this.diagPos = new Int32Array(n);
    this.edgePos = new Int32Array(m);
    for (let k = 0; k < n; k++) (this.diagPos[k] = fill[k]), (Ai[fill[k]++] = k);
    for (let e = 0; e < m; e++) {
      const a = perm[edges[2 * e]], b = perm[edges[2 * e + 1]];
      const hi = Math.max(a, b), lo = Math.min(a, b);
      this.edgePos[e] = fill[hi];
      Ai[fill[hi]++] = lo;
    }
    this.nnzA = Ap[n];

    // elimination tree (with path compression)
    const parent = (this.parent = new Int32Array(n));
    const anc = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      parent[k] = -1;
      anc[k] = -1;
      for (let p = Ap[k]; p < Ap[k + 1]; p++) {
        let i = Ai[p];
        while (i !== -1 && i < k) {
          const nx = anc[i];
          anc[i] = k;
          if (nx === -1) parent[i] = k;
          i = nx;
        }
      }
    }
    this.w = new Int32Array(n).fill(-1);
    this.s = new Int32Array(n);
    this.c = new Int32Array(n);
    this.x = new Float64Array(n);
    this.y = new Float64Array(3 * n);

    // column counts of L via row subtrees
    const cc = new Int32Array(n).fill(1);
    for (let k = 0; k < n; k++) {
      const top = this.ereach(k);
      for (let t = top; t < n; t++) cc[this.s[t]]++;
    }
    const Lp = (this.Lp = new Int32Array(n + 1));
    for (let k = 0; k < n; k++) Lp[k + 1] = Lp[k] + cc[k];
    this.nnzL = Lp[n];
    this.Li = new Int32Array(this.nnzL);
    this.Lx = new Float64Array(this.nnzL);
  }

  /** nonzero pattern of row k of L, in topological order, in s[top..n) */
  private ereach(k: number) {
    const { Ap, Ai, parent, w, s, n } = this;
    let top = n;
    w[k] = k;
    for (let p = Ap[k]; p < Ap[k + 1]; p++) {
      let i = Ai[p];
      if (i >= k) continue;
      let len = 0;
      for (; w[i] !== k; i = parent[i]) (s[len++] = i), (w[i] = k);
      while (len > 0) s[--top] = s[--len];
    }
    return top;
  }

  /** numeric factorization of diag(d) + Σ w_e (e_i − e_j)(e_i − e_j)ᵀ (w_e = 0: edge absent) */
  factor(d: Float64Array, wts: Float64Array, edges: Int32Array) {
    const { n, Ap, Ai, Ax, Lp, Li, Lx, x, c, s, perm } = this;
    Ax.fill(0);
    for (let i = 0; i < n; i++) Ax[this.diagPos[perm[i]]] += d[i];
    for (let e = 0; e < wts.length; e++) {
      const we = wts[e];
      if (!we) continue;
      Ax[this.edgePos[e]] -= we;
      Ax[this.diagPos[perm[edges[2 * e]]]] += we;
      Ax[this.diagPos[perm[edges[2 * e + 1]]]] += we;
    }
    this.w.fill(-1);
    for (let k = 0; k < n; k++) c[k] = Lp[k];
    for (let k = 0; k < n; k++) {
      const top = this.ereach(k);
      x[k] = 0;
      for (let p = Ap[k]; p < Ap[k + 1]; p++) x[Ai[p]] = Ax[p];
      let dk = x[k];
      x[k] = 0;
      for (let t = top; t < n; t++) {
        const i = s[t];
        const lki = x[i] / Lx[Lp[i]];
        x[i] = 0;
        for (let p = Lp[i] + 1; p < c[i]; p++) x[Li[p]] -= Lx[p] * lki;
        dk -= lki * lki;
        const p = c[i]++;
        Li[p] = k;
        Lx[p] = lki;
      }
      if (!(dk > 0)) throw new Error("matrix not positive definite");
      const p = c[k]++;
      Li[p] = k;
      Lx[p] = Math.sqrt(dk);
    }
  }

  /** A ← A + sign·alpha·v vᵀ with v = e_i (j < 0) or e_i − e_j, in place. Returns columns touched. */
  update(i: number, j: number, alpha: number, sign: 1 | -1) {
    const { Lp, Li, Lx, x, parent, perm } = this;
    const r = Math.sqrt(alpha);
    const pi = perm[i];
    x[pi] = r;
    let k = pi;
    if (j >= 0) {
      const pj = perm[j];
      x[pj] = -r;
      k = Math.min(pi, pj);
    }
    const path = (this.lastPath = []) as number[];
    for (; k !== -1; k = parent[k]) {
      path.push(k);
      const xk = x[k];
      if (xk === 0) continue;
      const dp = Lp[k];
      const lkk = Lx[dp];
      const r2 = lkk * lkk + sign * xk * xk;
      if (!(r2 > 0)) throw new Error("downdate lost positive definiteness");
      const rk = Math.sqrt(r2);
      const cs = rk / lkk, sn = xk / lkk;
      Lx[dp] = rk;
      x[k] = 0;
      const ssn = sign * sn, ic = 1 / cs;
      for (let p = dp + 1; p < Lp[k + 1]; p++) {
        const row = Li[p];
        const l = (Lx[p] + ssn * x[row]) * ic;
        Lx[p] = l;
        x[row] = cs * x[row] - sn * l;
      }
    }
    // the work vector ends at zero in exact arithmetic; clear the rounding residue
    for (const q of path) for (let p = Lp[q]; p < Lp[q + 1]; p++) x[Li[p]] = 0;
    return path.length;
  }

  /** solve A X = B for three right-hand sides stored as interleaved xyz (length 3n), in place */
  solve3(b: Float64Array) {
    const { n, Lp, Li, Lx, perm, y } = this;
    for (let i = 0; i < n; i++) {
      const q = 3 * perm[i], o = 3 * i;
      y[q] = b[o];
      y[q + 1] = b[o + 1];
      y[q + 2] = b[o + 2];
    }
    for (let j = 0; j < n; j++) {
      const p0 = Lp[j], d = 1 / Lx[p0], o = 3 * j;
      const a = (y[o] *= d), bb = (y[o + 1] *= d), cc = (y[o + 2] *= d);
      for (let p = p0 + 1, e = Lp[j + 1]; p < e; p++) {
        const l = Lx[p], q = 3 * Li[p];
        y[q] -= l * a;
        y[q + 1] -= l * bb;
        y[q + 2] -= l * cc;
      }
    }
    for (let j = n - 1; j >= 0; j--) {
      const p0 = Lp[j], o = 3 * j;
      let a = y[o], bb = y[o + 1], cc = y[o + 2];
      for (let p = p0 + 1, e = Lp[j + 1]; p < e; p++) {
        const l = Lx[p], q = 3 * Li[p];
        a -= l * y[q];
        bb -= l * y[q + 1];
        cc -= l * y[q + 2];
      }
      const d = 1 / Lx[p0];
      y[o] = a * d;
      y[o + 1] = bb * d;
      y[o + 2] = cc * d;
    }
    for (let i = 0; i < n; i++) {
      const q = 3 * perm[i], o = 3 * i;
      b[o] = y[q];
      b[o + 1] = y[q + 1];
      b[o + 2] = y[q + 2];
    }
  }
}

/** Nested dissection of an R×C grid whose edges reach at most `reach` cells in each
 *  direction: split the longer side with a separator `reach` cells wide, order both
 *  halves recursively, the separator last. */
export function gridNestedDissection(R: number, C: number, reach = 2, leaf = 24): Int32Array {
  const out: number[] = [];
  const rec = (r0: number, r1: number, c0: number, c1: number) => {
    const h = r1 - r0, w = c1 - c0;
    if (h <= 0 || w <= 0) return;
    if (h * w <= leaf || Math.max(h, w) < 2 * reach + 2) {
      for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) out.push(r * C + c);
      return;
    }
    if (w >= h) {
      const m = c0 + Math.floor((w - reach) / 2);
      rec(r0, r1, c0, m);
      rec(r0, r1, m + reach, c1);
      for (let r = r0; r < r1; r++) for (let c = m; c < m + reach; c++) out.push(r * C + c);
    } else {
      const m = r0 + Math.floor((h - reach) / 2);
      rec(r0, m, c0, c1);
      rec(m + reach, r1, c0, c1);
      for (let r = m; r < m + reach; r++) for (let c = c0; c < c1; c++) out.push(r * C + c);
    }
  };
  rec(0, R, 0, C);
  return Int32Array.from(out);
}
