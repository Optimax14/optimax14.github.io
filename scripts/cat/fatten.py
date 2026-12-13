"""Fatten the cat's mid-section: a rest-pose VERTEX edit only (no bone, clip, bind matrix or
sidecar number changes, so every clip and every brain constant stays valid).

    python3 scripts/cat/fatten.py IN.glb OUT.glb [width depth sag]

The trunk between the shoulders and the hips is scaled about the spine line: wider, deeper (mostly
downwards), with a soft belly that hangs a little below the ribs. The amount fades smoothly to
zero at the shoulders and at the root of the tail, and with how much of a vertex belongs to the
spine bones (so the tops of the legs follow the flank they sit on, and the paws do not move).
reshape.LOOK['fat'] holds the amounts the full build (build_cat.py) uses."""
import sys
import numpy as np
from glbrig import Glb
import reshape as RS

SPINE = ['hips', 'spine1', 'spine2', 'spine3', 'chest']
FAT = dict(width=1.38, depth=1.36, top=1.08, sag=0.011)


def profile(g, P, W, J, joints, soft=0.045):
    """0..1 per vertex: 1 on the barrel of the trunk, 0 from the shoulders forward and the hips back"""
    WP = g.fk()[1]
    zs = np.array([WP[g.idx[b]][2] for b in SPINE]); ys = np.array([WP[g.idx[b]][1] for b in SPINE])
    z0, z1 = zs.min() - 0.01, zs.max() + 0.005
    sm = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
    span = z1 - z0
    along = sm((P[:, 2] - z0) / (span * 0.27)) * sm((z1 - P[:, 2]) / (span * 0.27))
    isp = np.array([n in SPINE for n in joints])
    tw = (W * isp[J]).sum(1)
    cy = np.interp(P[:, 2], zs, ys)
    trunk = along * sm(tw / 0.75)
    # the thighs and shoulders lie against the flank: their upper parts move out with it (sideways
    # only), fading to nothing down the leg, or the wider flank would swallow them
    k = max(ys.mean() / 0.225, 0.5)
    legs = along * sm((P[:, 1] - (cy - 0.115 * k)) / (0.075 * k)) * (1 - sm(tw / 0.75))
    return trunk, cy, (z0, z1), np.maximum(trunk, legs)


def relax(P, tris, d, rounds):
    """even the displacement out over the surface, so skin shared by the flank and a leg (the fold in
    front of the thigh, the armpit) stretches between them instead of creasing"""
    _, wid = np.unique(np.round(P, 5), axis=0, return_inverse=True)  # vertices split by UV seams move together
    wid = wid.ravel(); n = wid.max() + 1
    e = np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]); e = wid[e]
    e = np.unique(np.concatenate([e, e[:, ::-1]]), axis=0)
    cnt = np.bincount(e[:, 0], minlength=n)[:, None]
    dw = np.zeros((n, 3)); np.add.at(dw, wid, d); dw /= np.bincount(wid, minlength=n)[:, None]
    for _ in range(rounds):
        nb = np.zeros((n, 3)); np.add.at(nb, e[:, 0], dw[e[:, 1]])
        dw = 0.5 * dw + 0.5 * nb / np.maximum(cnt, 1)
    return dw[wid]


def fatten(g, width=FAT['width'], depth=FAT['depth'], top=FAT['top'], sag=FAT['sag'], rounds=5, front=0.0):
    M = RS.mesh(g)
    P, N = M['P'].copy(), M['N'].copy()
    f, cy, (z0, z1), fx = profile(g, P, M['W'], M['J'], M['joints'])
    before = measure(g, P, f)
    sx = 1 + (width - 1) * fx
    below = P[:, 1] < cy
    # (the skin of the upper thigh and armpit goes down with the belly it joins, or the join creases)
    # front > 0: the belly's extra depth starts that far (as a part of the trunk's length) behind the
    # shoulders, so the skin between the elbows and the ribs is not dragged down into a flap
    sm = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
    fd = sm((z1 - front * (z1 - z0) - P[:, 2]) / ((z1 - z0) * 0.45)) if front > 0 else 1.0
    sy = 1 + (depth - 1) * below * np.maximum(f, 0.7 * fx) * fd + (top - 1) * ~below * f
    P2 = P.copy()
    P2[:, 0] = P[:, 0] * sx
    P2[:, 1] = cy + (P[:, 1] - cy) * sy
    # the soft belly: the underside hangs, most a little behind the middle, and only where it faces down
    zc = z0 + (z1 - z0) * 0.42
    P2[:, 1] -= sag * f * fd * np.clip(-N[:, 1], 0, 1) * np.exp(-((P[:, 2] - zc) / ((z1 - z0) * 0.42)) ** 2)
    P2 = P + relax(P, M['I'], P2 - P, rounds)
    N2 = N / np.stack([sx, sy, np.ones(len(P))], 1)
    N2 /= np.linalg.norm(N2, axis=1, keepdims=True)
    RS.write_acc(g, M['acc']['POSITION'], P2.astype(np.float32))
    RS.write_acc(g, M['acc']['NORMAL'], N2.astype(np.float32))
    after = measure(g, P2, f)
    return dict(before=before, after=after, moved=int((fx > 0.01).sum()), verts=len(P))


def measure(g, P, f):
    """trunk width and depth at mid-body (a 3 cm slice half way between hips and chest)"""
    WP = g.fk()[1]
    zm = (WP[g.idx['hips']][2] + WP[g.idx['chest']][2]) / 2
    m = (np.abs(P[:, 2] - zm) < 0.015) & (f > 0.5)
    return dict(width=float(P[m, 0].max() - P[m, 0].min()), depth=float(P[m, 1].max() - P[m, 1].min()), belly_y=float(P[m, 1].min()), back_y=float(P[m, 1].max()), lowest_y=float(P[:, 1].min()))


if __name__ == '__main__':
    g = Glb(sys.argv[1])
    kw = dict(zip(('width', 'depth', 'sag'), map(float, sys.argv[3:6])))
    r = fatten(g, **kw)
    b, a = r['before'], r['after']
    n = g.save(sys.argv[2])
    print(f"{r['moved']} of {r['verts']} vertices moved; file {n} bytes")
    for k in ('width', 'depth'): print(f"  mid-body {k}: {b[k]:.4f} -> {a[k]:.4f} m ({(a[k] / b[k] - 1) * 100:+.0f}%)")
    print(f"  belly line y {b['belly_y']:.4f} -> {a['belly_y']:.4f}, back y {b['back_y']:.4f} -> {a['back_y']:.4f}, lowest vertex y {b['lowest_y']:.4f} -> {a['lowest_y']:.4f}")
