"""Reshape the cat (mesh + rest skeleton) so it reads as a cat from the desk camera, and carry the
existing clips over to the new proportions.

The edit is described per bone: points on a bone's axis go through an affine map M_b, and a
vertex's offset from the axis goes through a 3x3 "girth" matrix G_b; a vertex is the skin-weight
blend of what each of its bones would do with it. Joints move with their own bone's M_b, bone
rest ROTATIONS never change, so every clip's rotation channels stay valid; only translations
(mainly the hips height, since the legs are shorter) are re-derived, by keeping the lowest point
of the skinned mesh at the height it had in the original clip, frame by frame.
"""
import math
import numpy as np
from glbrig import Glb, qmul, qinv, qrot, CT

CHAIN = {'hips': 'spine1', 'spine1': 'spine2', 'spine2': 'spine3', 'spine3': 'chest', 'chest': 'neck1', 'neck1': 'neck2', 'neck2': 'head',
         **{'tail%d' % i: 'tail%d' % (i + 1) for i in range(1, 7)}}
for _s in 'LR':
    CHAIN.update({'femur.' + _s: 'tibia.' + _s, 'tibia.' + _s: 'meta.' + _s, 'meta.' + _s: 'toes_h.' + _s,
                  'scapula.' + _s: 'humerus.' + _s, 'humerus.' + _s: 'radius.' + _s, 'radius.' + _s: 'paw_f.' + _s, 'paw_f.' + _s: 'toes_f.' + _s})

# the look: all the numbers that decide the proportions
LOOK = dict(
    leg_h=0.76,        # hind leg length
    paw=0.80,          # paw size (girth and length of the toes)
    leg_girth=1.0,     # legs keep their thickness while getting shorter: stockier
    trunk_z=1.05,      # a slightly longer body
    trunk_girth=(1.13, 1.07),  # wider / deeper: fluffier, lower slung
    belly=0.014,       # the pouch under the belly, metres
    # how fat the mid-section is, on top of trunk_girth (fatten.py: width / depth below the spine /
    # depth above it as factors at mid-body, fading out at the shoulders and hips; sag in metres)
    fat=dict(width=1.26, depth=1.40, top=1.07, sag=0.008),
    # fur (fluff.py). The tail here is already thickened by tail_girth, so it gets less than the
    # live model's 1.5: both end near 3 cm radius at mid-tail
    fluff=dict(tail=0.95, tail_tip=0.45),
    neck=0.72, neck_girth=1.22,  # short thick neck
    head=1.34, head_wide=1.10,   # big round head with cheeks
    ear=1.12, ear_out=0.004,
    eye=1.45,
    tail=1.36, tail_girth=1.55,
)


def qmat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


class Edit:
    """p -> L (p - pivot) + pivot2 on the bone's axis, G for the offset from the axis"""
    def __init__(self, L, pivot, pivot2, G=None):
        self.L = np.array(L, float); self.pivot = np.array(pivot, float); self.pivot2 = np.array(pivot2, float)
        self.G = self.L if G is None else np.array(G, float)

    def __call__(self, p):
        return (p - self.pivot) @ self.L.T + self.pivot2


def edits(g, look=LOOK):
    """the per-bone edit for every bone, built down the hierarchy so the joints stay attached"""
    WR0, WP0 = g.fk()
    o = lambda n: WP0[g.idx[n]]
    I = np.eye(3)
    lh = look['leg_h']; pw = look['paw']
    yh = o('femur.L')[1]; ty = o('toes_h.L')[1]
    drop = (yh - ty) * (1 - lh) + ty * (1 - pw)
    ys = o('scapula.L')[1]; tf = o('toes_f.L')[1]
    lf = 1 - (drop - tf * (1 - pw)) / (ys - tf)
    E = {}
    z0 = -0.06
    tg = look['trunk_girth']
    trunk = Edit(np.diag([1, 1, look['trunk_z']]), [0, 0, z0], [0, -drop, z0], np.diag([tg[0], tg[1], look['trunk_z']]))
    for b in ('root', 'hips', 'spine1', 'spine2', 'spine3', 'chest'): E[b] = trunk
    E['root'] = Edit(I, [0, 0, 0], [0, 0, 0])
    def child(parent, pivot_bone, scale, girth=None, L=None):
        pv = o(pivot_bone)
        Lm = I * scale if L is None else L
        return Edit(Lm, pv, E[parent](pv), None if girth is None else (I * girth if np.isscalar(girth) else girth))
    nk = child('chest', 'neck1', look['neck'], look['neck_girth'])
    E['neck1'] = E['neck2'] = nk
    hd = child('neck1', 'head', look['head'], L=np.diag([look['head'] * look['head_wide'], look['head'], look['head']]))
    E['head'] = E['jaw'] = E['eyes'] = hd
    for s, sg in (('L', 1), ('R', -1)):
        pv = o('ear.' + s)
        E['ear.' + s] = Edit(hd.L * look['ear'], pv, hd(pv) + np.array([sg * look['ear_out'], 0, 0]))
        hl = child('hips', 'femur.' + s, lh, look['leg_girth'])
        for b in ('femur.', 'tibia.', 'meta.'): E[b + s] = hl
        E['toes_h.' + s] = Edit(hl.L, hl.pivot, hl.pivot2, I * pw)
        fl = child('chest', 'scapula.' + s, lf, look['leg_girth'])
        for b in ('scapula.', 'humerus.', 'radius.', 'paw_f.'): E[b + s] = fl
        E['toes_f.' + s] = Edit(fl.L, fl.pivot, fl.pivot2, I * pw)
    tl = child('hips', 'tail1', look['tail'], look['tail_girth'])
    for i in range(1, 8): E['tail%d' % i] = tl
    return E, dict(drop=drop, leg_f=lf, leg_h=lh)


def segments(g):
    WR0, WP0 = g.fk()
    seg = {}
    for i, nm in enumerate(g.names):
        a = WP0[i]
        if nm in CHAIN: b = WP0[g.idx[CHAIN[nm]]]
        else: b = a + qrot(WR0[i], np.array([0, 0.035 if 'toes' in nm or 'tail' in nm else 1e-4, 0.0]))
        seg[nm] = (a, b)
    return seg


def mesh(g):
    pr = g.j['meshes'][0]['primitives'][0]
    A = pr['attributes']
    return dict(P=g.acc(A['POSITION']).astype(float), N=g.acc(A['NORMAL']).astype(float), UV=g.acc(A['TEXCOORD_0']).astype(float),
                J=g.acc(A['JOINTS_0']).astype(int), W=g.acc(A['WEIGHTS_0']).astype(float), I=g.acc(pr['indices']).astype(int).reshape(-1, 3),
                acc=A, joints=[g.names[i] for i in g.j['skins'][0]['joints']])


def write_acc(g, i, arr):
    a = g.j['accessors'][i]
    bv = g.j['bufferViews'][a['bufferView']]
    off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    data = np.ascontiguousarray(arr, dtype='<' + CT[a['componentType']]).tobytes()
    g.bin[off:off + len(data)] = data
    if 'min' in a:
        a['min'] = [float(x) for x in np.asarray(arr).reshape(len(arr), -1).min(0)]
        a['max'] = [float(x) for x in np.asarray(arr).reshape(len(arr), -1).max(0)]


def reshape(g, look=LOOK):
    """edit the mesh, the rest pose and the inverse bind matrices of g in place.
    -> (E, info, old rest translations, old world rest)"""
    E, info = edits(g, look)
    seg = segments(g)
    M = mesh(g)
    P, N, J, W = M['P'], M['N'], M['J'], M['W']
    WR0, WP0 = g.fk()
    old_rest_t = [t.copy() for t in g.rest_t]
    P2 = np.zeros_like(P); N2 = np.zeros_like(N)
    for k in range(4):
        for bi, nm in enumerate(M['joints']):
            m = (J[:, k] == bi) & (W[:, k] > 0)
            if not m.any(): continue
            e = E[nm]; a, b = seg[nm]
            ab = b - a
            t = np.clip(((P[m] - a) @ ab) / (ab @ ab), 0, 1)
            c = a + t[:, None] * ab
            P2[m] += W[m, k][:, None] * (e(c) + (P[m] - c) @ e.G.T)
            N2[m] += W[m, k][:, None] * (N[m] @ np.linalg.inv(e.G))
    dom = np.array(M['joints'])[J[np.arange(len(P)), W.argmax(1)]]
    # ---- per-vertex touches ----
    # the belly pouch: the underside of the trunk hangs a little, most just ahead of the hind legs
    under = np.isin(dom, ['hips', 'spine1', 'spine2', 'spine3', 'chest']) & (N[:, 1] < -0.3)
    zc = E['hips'](np.array([0, 0, -0.085]))[2]
    P2[under, 1] -= look['belly'] * np.exp(-((P2[under, 2] - zc) / 0.07) ** 2) * np.clip(-N[under, 1], 0, 1)
    # big eyes: each eye grows about its own centre, in the plane of the face
    em = dom == 'eyes'
    for sg in (1, -1):
        m = em & (np.sign(P[:, 0]) == sg)
        if not m.any(): continue
        c = P2[m].mean(0)
        d = P2[m] - c
        d[:, :2] *= look['eye']
        d[:, 2] *= 1.0
        P2[m] = c + d + np.array([sg * 0.002, -0.001, 0.0003])
    info['eye_centres'] = [P2[em & (P[:, 0] > 0)].mean(0).tolist(), P2[em & (P[:, 0] < 0)].mean(0).tolist()]
    N2 /= np.linalg.norm(N2, axis=1, keepdims=True) + 1e-12
    write_acc(g, M['acc']['POSITION'], P2.astype(np.float32))
    write_acc(g, M['acc']['NORMAL'], N2.astype(np.float32))
    # ---- skeleton ----
    newWP = [E.get(nm, E['root'])(WP0[i]) if nm in E else WP0[i] for i, nm in enumerate(g.names)]
    for i in g.order:
        p = g.parent.get(i)
        if p is None or g.names[i] not in E: continue
        g.rest_t[i] = qrot(qinv(WR0[p]), newWP[i] - newWP[p])
        g.j['nodes'][i]['translation'] = [float(x) for x in g.rest_t[i]]
        g.j['nodes'][i].pop('scale', None)
    sk = g.j['skins'][0]
    ibm = g.acc(sk['inverseBindMatrices']).astype(float).reshape(-1, 4, 4).copy()  # column-major
    WR1, WP1 = g.fk()
    for k, ni in enumerate(sk['joints']):
        Rm = qmat(WR1[ni])
        m = np.eye(4); m[:3, :3] = Rm.T; m[:3, 3] = -Rm.T @ WP1[ni]
        ibm[k] = m.T
    write_acc(g, sk['inverseBindMatrices'], ibm.reshape(-1, 16).astype(np.float32))
    info['length'] = float(P2[:, 2].max() - P2[:, 2].min()); info['old_length'] = float(P[:, 2].max() - P[:, 2].min())
    info['height'] = float(P2[:, 1].max())
    return E, info, old_rest_t, (WR0, WP0)


class Skinner:
    """lowest point of the skinned mesh in a pose (what touches the ground)"""
    def __init__(self, g):
        M = mesh(g)
        self.g = g
        self.P = np.concatenate([M['P'], np.ones((len(M['P']), 1))], 1)
        self.J, self.W = M['J'], M['W']
        sk = g.j['skins'][0]
        self.joints = sk['joints']
        self.ibm = g.acc(sk['inverseBindMatrices']).astype(float).reshape(-1, 4, 4).transpose(0, 2, 1)

    def pose(self, R, T):
        WR, WP = self.g.fk(R, T)
        mats = np.zeros((len(self.joints), 4, 4))
        for k, ni in enumerate(self.joints):
            m = np.eye(4); m[:3, :3] = qmat(WR[ni]); m[:3, 3] = WP[ni]
            mats[k] = m @ self.ibm[k]
        out = np.zeros((len(self.P), 3))
        for k in range(4):
            out += self.W[:, k][:, None] * np.einsum('nij,nj->ni', mats[self.J[:, k]], self.P)[:, :3]
        return out, WR, WP


def retarget(g_old, g_new, E, old_rest_t, names=None, log=print):
    """carry clips from the old skeleton to the new one. -> {clip: {(node, path): (times, values)}}"""
    so, sn = Skinner(g_old), Skinner(g_new)
    WR0, WP0 = g_old.fk()
    out = {}
    hi = g_old.idx['hips']
    for a in g_old.j['animations']:
        name = a['name']
        if names is not None and name not in names: continue
        c = g_old.clip(name)
        new = {}
        for (nm, path), (ts, vs) in c.items():
            if path != 'translation' or nm == 'hips':
                new[(nm, path)] = (ts.copy(), vs.copy()); continue
            i = g_old.idx[nm]; p = g_old.parent[i]
            Rp = qmat(WR0[p])
            K = Rp.T @ E[nm].L @ Rp
            new[(nm, path)] = (ts.copy(), g_new.rest_t[i] + (vs - old_rest_t[i]) @ K.T)
        if ('hips', 'translation') in c:
            ts, vs = c[('hips', 'translation')]
            pr = g_old.parent[hi]
            Rp = qmat(WR0[pr])
            vals = np.zeros_like(vs)
            worst = 0
            for k, t in enumerate(ts):
                R, T = g_old.sample(c, t)
                Po, _, WPo = so.pose(R, T)
                lo = Po[:, 1].min()
                hw = WPo[hi]
                w2 = E['hips'](hw)  # where the trunk edit alone would put the hips
                Rn, Tn = g_new.sample(new, t)
                Tn[hi] = Rp.T @ (w2 - WP0[pr])
                Pn, _, _ = sn.pose(Rn, Tn)
                dy = lo - Pn[:, 1].min()
                # keep the original drift of the lowest point (a paw in the air stays in the air)
                w2 = w2 + np.array([0, dy, 0])
                worst = max(worst, abs(dy))
                vals[k] = Rp.T @ (w2 - WP0[pr])
            new[('hips', 'translation')] = (ts.copy(), vals)
            log(f"  {name}: hips re-seated, largest correction {worst * 1000:.1f} mm")
        out[name] = new
    return out
