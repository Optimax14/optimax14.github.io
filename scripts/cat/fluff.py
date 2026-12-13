"""Fluff: a rest-pose VERTEX edit that makes the silhouette furry: a thick blunt tail, a cheek
ruff, a chest bib, a belly fringe, "pants" behind the thighs, and a little loft everywhere. Skin is
pushed out along its normal by an amount that varies slowly over the body (so the outline is soft
and uneven, not an inflated balloon). No bone, clip or weight changes.

    python3 scripts/cat/fluff.py IN.glb OUT.glb
"""
import sys
import numpy as np
from glbrig import Glb, qrot
import reshape as RS
import fatten as FT

FLUFF = dict(tail=1.5, tail_tip=0.5, loft=0.004, ruff=0.013, bib=0.014, fringe=0.005, pants=0.014, haunch=0.006, rough=0.38)
LEGS = ['scapula', 'humerus', 'radius', 'paw_f', 'toes_f', 'femur', 'tibia', 'meta', 'toes_h']
sm = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))


def noise(P, seed=7, freq=24.0):
    """smooth, -1..1, wavelength of a few centimetres"""
    r = np.random.default_rng(seed)
    out = np.zeros(len(P))
    for k in range(5):
        d = r.normal(size=3); d /= np.linalg.norm(d)
        out += np.sin(P @ d * freq * (0.7 + 0.5 * k) + r.uniform(0, 6.28)) / (1 + 0.5 * k)
    return out / 2.3


def regions(g, M):
    """per vertex: which bone it mostly rides, and how much it belongs to the tail"""
    names = np.array(M['joints'])
    dom = names[M['J'][np.arange(len(M['P'])), M['W'].argmax(1)]]
    base = np.array([n.split('.')[0] for n in dom])
    tw = (M['W'] * np.char.startswith(names, 'tail')[M['J']]).sum(1)
    return dom, base, tw


def tail_radius(g, M):
    WR, WP = g.fk()
    dom, base, tw = regions(g, M)
    i = g.idx['tail4']; ax = qrot(WR[i], np.array([0, 1.0, 0]))
    v = M['P'][dom == 'tail4'] - WP[i]
    return float(np.linalg.norm(v - np.outer(v @ ax, ax), axis=1).mean())


def fluff(g, tail=FLUFF['tail'], tail_tip=FLUFF['tail_tip'], loft=FLUFF['loft'], ruff=FLUFF['ruff'], bib=FLUFF['bib'], fringe=FLUFF['fringe'],
          pants=FLUFF['pants'], haunch=FLUFF['haunch'], rough=FLUFF['rough']):
    M = RS.mesh(g)
    P, N = M['P'].copy(), M['N']
    WR, WP = g.fk()
    dom, base, tw = regions(g, M)
    r0 = tail_radius(g, M)
    # normals averaged over vertices that share a position (UV seams), so seams do not open
    _, wid = np.unique(np.round(P, 5), axis=0, return_inverse=True); wid = wid.ravel()
    Nw = np.zeros((wid.max() + 1, 3)); np.add.at(Nw, wid, N); Nn = Nw[wid]; Nn /= np.linalg.norm(Nn, axis=1, keepdims=True) + 1e-12
    k = WP[g.idx['hips']][1] / 0.221  # sizes below are for the original proportions
    eyes = dom == 'eyes'
    ec = P[eyes].mean(0); ec[0] = 0
    head = np.isin(base, ['head', 'jaw'])
    leg = np.isin(base, LEGS)
    trunk = np.isin(base, FT.SPINE)
    ground = sm((P[:, 1] - 0.03) / 0.05)  # paws stay as they are
    d = np.zeros(len(P))
    d += loft * (trunk | leg | np.isin(base, ['neck1', 'neck2'])) * ground
    # cheek ruff: the sides of the head below the eyes
    d += ruff * head * sm((np.abs(P[:, 0]) - 0.012) / 0.02) * sm((ec[1] + 0.004 - P[:, 1]) / 0.03) * sm((ec[2] - P[:, 2] + 0.01) / 0.03) * np.clip(1 - N[:, 1], 0, 1)
    d += loft * 0.8 * head * sm((ec[2] - 0.01 - P[:, 2]) / 0.03)
    # bib: the front of the chest and the underside of the neck
    # (only above the elbows and between the shoulders: pushed out lower down, the skin between the
    # forelegs comes through them)
    d += bib * np.isin(base, ['chest', 'neck1', 'neck2', 'spine3']) * sm((N[:, 2] + 0.1) / 0.6) * sm((0.2 - N[:, 1]) / 0.6) * (~head) * sm((P[:, 1] - 0.125 * k) / (0.04 * k)) * sm((N[:, 2] - 0.15) / 0.4)
    # fringe along the belly
    d += fringe * trunk * sm((-N[:, 1] - 0.2) / 0.5)
    # pants: the back of the thighs; and fuller haunches
    hind = np.isin(base, ['femur', 'tibia'])
    d += pants * hind * sm((-N[:, 2] - 0.05) / 0.5) * sm((P[:, 1] - 0.07 * k) / (0.05 * k))
    d += haunch * (hind | (base == 'hips')) * sm((np.abs(N[:, 0]) - 0.3) / 0.5) * sm((P[:, 1] - 0.1 * k) / (0.05 * k))
    d *= 1 + rough * noise(P)
    P2 = P + Nn * d[:, None]
    # the tail: thicker all along, hardly tapering, with a blunt end
    tb = ['tail%d' % i for i in range(1, 8)]
    org = np.array([WP[g.idx[b]] for b in tb])
    tip = org[-1] + qrot(WR[g.idx['tail7']], np.array([0, 1.0, 0])) * np.linalg.norm(org[-1] - org[-2])
    pts = np.vstack([org, tip])
    best = np.full(len(P), 1e9); C = np.zeros_like(P); U = np.zeros(len(P))
    for s in range(7):
        a, b = pts[s], pts[s + 1]; ab = b - a
        t = np.clip((P - a) @ ab / (ab @ ab), 0, 1)
        c = a + t[:, None] * ab; dist = np.linalg.norm(P - c, axis=1)
        m = dist < best; best[m] = dist[m]; C[m] = c[m]; U[m] = (s + t[m]) / 7
    sc = tail * (1 + tail_tip * U) * (1 + 0.35 * rough * noise(P, 3, 30.0))
    f = sm(tw / 0.8)
    P2 = P2 * (1 - f[:, None]) + (C + (P2 - C) * sc[:, None]) * f[:, None]
    # a blunt end: the last stretch is drawn back towards the tip joint
    end = f * sm((U - 0.93) / 0.07)
    P2 += (tip - C) * (end * -0.35)[:, None]
    P2 = P + FT.relax(P, M['I'], P2 - P, 2)
    RS.write_acc(g, M['acc']['POSITION'], P2.astype(np.float32))
    M2 = RS.mesh(g)
    return dict(tail_radius=(r0, tail_radius(g, M2)), moved=int((np.linalg.norm(P2 - P, axis=1) > 5e-4).sum()))


if __name__ == '__main__':
    g = Glb(sys.argv[1]); r = fluff(g); n = g.save(sys.argv[2])
    print(f"tail radius (mid-tail) {r['tail_radius'][0]:.4f} -> {r['tail_radius'][1]:.4f} m; {r['moved']} vertices moved; {n} bytes")
