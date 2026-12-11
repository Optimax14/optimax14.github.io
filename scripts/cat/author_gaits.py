"""Author the fast gaits (trot, run, chase_ball) of client/public/cat/cat.glb procedurally and
inject them into the GLB in place of the old clips. Every other clip keeps its bytes.

    python3 scripts/cat/author_gaits.py IN.glb IN_clips.json OUT.glb OUT_clips.json [--preview DIR]

World space is glTF: +Y up, +Z forward, metres. Clips are in place: a planted paw travels along
-Z at exactly speed_mps, so the site can move the root at speed_mps * playbackRate with no skating.
All three clips start (t = 0) at the touchdown of the LEFT HIND paw, which is what the animator
(client/src/components/yarncat/anim.ts) uses to keep footfalls lined up when it blends gaits.

How a frame is built: the trunk (hips .. chest), neck, head and tail get WORLD-space pitch / yaw /
roll offsets from the rest pose (so "keep the head level" is just a constant), the four paws get
world targets (stance: sliding back at ground speed; swing: an arc), and each leg is solved
analytically in its own plane (scapula roll prescribed, two-bone IK for the rest, carpus /
metatarsus angle prescribed so the paw rolls over its toes and flicks back on lift-off).
"""
import json, sys, math, os
import numpy as np
from glbrig import Glb, qmul, qinv, qrot, qaxis, qnorm

TAU = 2 * math.pi
X, Y, Z = np.eye(3)
rad = math.radians


def pcos(p, pmin, pmax, lo, hi):
    """periodic piecewise cosine: `lo` at phase pmin, `hi` at phase pmax"""
    p = (p - pmin) % 1.0
    up = (pmax - pmin) % 1.0
    u = p / up if p < up else 1 - (p - up) / (1 - up)
    return lo + (hi - lo) * (0.5 - 0.5 * math.cos(math.pi * u))


def keys(u, ks):
    """smooth (cosine) interpolation through [(u, value), ...], u ascending"""
    if u <= ks[0][0]: return ks[0][1]
    for (u0, v0), (u1, v1) in zip(ks, ks[1:]):
        if u <= u1:
            s = (u - u0) / (u1 - u0)
            return v0 + (v1 - v0) * (0.5 - 0.5 * math.cos(math.pi * s))
    return ks[-1][1]


def D(pitch=0.0, yaw=0.0, roll=0.0):
    """world-space offset rotation: pitch = nose up, yaw = nose to the cat's left (+X), roll about +Z"""
    return qmul(qaxis(Y, yaw), qmul(qaxis(Z, roll), qaxis(X, -pitch)))


class Rig:
    SPINE = ['hips', 'spine1', 'spine2', 'spine3', 'chest']
    NECK = ['neck1', 'neck2', 'head']
    TAIL = ['tail%d' % i for i in range(1, 8)]

    def __init__(self, g):
        self.g = g
        self.WR0, self.WP0 = g.fk()
        self.legs = {}
        for s in 'LR':
            self.legs['f' + s] = self._leg(['scapula.' + s, 'humerus.' + s, 'radius.' + s, 'paw_f.' + s, 'toes_f.' + s])
            self.legs['h' + s] = self._leg(['femur.' + s, 'tibia.' + s, 'meta.' + s, 'toes_h.' + s])
        self.ground = {k: self.WP0[g.idx[l['bones'][-1]]][1] for k, l in self.legs.items()}
        # the gaits are written for the original proportions (hip joint 0.195 m up) and scaled to this rig
        y = lambda n: self.WP0[g.idx[n]]
        self.k = y('femur.L')[1] / 0.195
        self.hips_y = y('hips')[1]; self.scap_y = y('scapula.L')[1]; self.head_y = y('head')[1]
        self.mid_z = (y('hips')[2] + y('chest')[2]) / 2
        self.toe_z = {k: l['rest_toe'][2] for k, l in self.legs.items()}

    def _leg(self, bones):
        g = self.g
        P = [self.WP0[g.idx[b]] for b in bones]
        vec = [P[i + 1] - P[i] for i in range(len(P) - 1)]
        return dict(bones=bones, len=[math.hypot(v[1], v[2]) for v in vec], ang=[math.atan2(v[1], v[2]) for v in vec],
                    x0=P[-1][0] - P[0][0], rest_toe=P[-1].copy(), rest_origin=P[0].copy())

    def solve(self, f):
        """f: dict(hips=(x, y, z), spine=[(pitch, yaw, roll) x5], neck=[(pitch, yaw, roll) x3],
        tail=[(elev, side) x7], ears=(l, r), feet={leg: dict(pos=(x, y, z), delta, toe, scap)})
        -> (local rotations by node index, hips translation (local), overreach in metres)"""
        g = self.g
        n = len(g.names)
        WR = [None] * n; WP = [None] * n
        over = 0.0
        offs = {}
        for b, a in zip(self.SPINE, f['spine']): offs[b] = D(*a)
        for b, a in zip(self.NECK, f['neck']): offs[b] = D(*a)
        # a tail bone points backwards: lifting its tip is a nose-down pitch; side > 0 swings the tip to +X
        for b, (el, sd) in zip(self.TAIL, f['tail']): offs[b] = D(-el, -sd, 0)
        legof = {l['bones'][0]: k for k, l in self.legs.items()}
        legbones = {b for l in self.legs.values() for b in l['bones']}
        for i in g.order:
            nm = g.names[i]
            p = g.parent.get(i)
            if p is None:
                WR[i], WP[i] = g.rest_r[i], g.rest_t[i]; continue
            if nm == 'hips':
                WP[i] = np.array(f['hips'], float)
            else:
                WP[i] = WP[p] + qrot(WR[p], g.rest_t[i])
            if nm in offs:
                WR[i] = qmul(offs[nm], self.WR0[i])
            elif nm in legof:
                over = max(over, self._ik(legof[nm], WP[i], f['feet'][legof[nm]], WR))
            elif nm in legbones:
                pass  # set by _ik
            elif nm.startswith('ear'):
                e = f.get('ears', (0, 0))[0 if nm.endswith('L') else 1]
                # fold back about the head's side axis
                WR[i] = qmul(qmul(WR[p], qaxis(qrot(qinv(self.WR0[p]), X), -e)), g.rest_r[i])
            else:
                WR[i] = qmul(WR[p], g.rest_r[i])
        R = [None] * n
        for i in g.order:
            p = g.parent.get(i)
            R[i] = WR[i] if p is None else qnorm(qmul(qinv(WR[p]), WR[i]))
        hi = g.idx['hips']; pr = g.parent[hi]
        T = qrot(qinv(WR[pr]), WP[hi] - WP[pr])
        return R, T, over, WP

    def _ik(self, key, J, ft, WR):
        g = self.g
        L = self.legs[key]
        front = key[0] == 'f'
        d = np.array(ft['pos'], float) - J
        # tilt the leg's plane about +Z so the paw reaches its lateral target
        h = math.hypot(d[0], d[1])
        psi = math.atan2(d[1], d[0]) + math.acos(max(-1, min(1, L['x0'] / h)))
        psi = (psi + math.pi) % TAU - math.pi
        c, s = math.cos(psi), math.sin(psi)
        ty, tz = -d[0] * s + d[1] * c, d[2]  # target in the leg plane, relative to J
        ln = L['len']
        ang = []
        oy = oz = 0.0
        if front:
            a = L['ang'][0] + ft.get('scap', 0.0)
            ang.append(a); oy, oz = ln[0] * math.sin(a), ln[0] * math.cos(a)
            l1, l2, l3 = ln[1], ln[2], ln[3]
        else:
            l1, l2, l3 = ln[0], ln[1], ln[2]
        dl = ft['delta']
        over = 0.0
        best = None
        # carpus / metatarsus: `delta` from straight down, toe forward of the joint when positive.
        # if the leg cannot reach with the asked angle, give the angle up a little before the paw
        for adj in [0] + [k * s2 * rad(4) for k in range(1, 12) for s2 in (1, -1)]:
            dd = dl + adj
            ay, az = ty + l3 * math.cos(dd), tz - l3 * math.sin(dd)  # ankle / wrist
            dist = math.hypot(ay - oy, az - oz)
            o = max(0.0, dist - (l1 + l2) * 0.999, (abs(l1 - l2) * 1.02 + 1e-4) - dist)
            if best is None or o < best[0] - 1e-9: best = (o, dd, ay, az, dist)
            if o == 0: break
        over, dd, ay, az, dist = best
        if over > 0:
            k = min(max(dist, abs(l1 - l2) * 1.02 + 1e-4), (l1 + l2) * 0.999) / dist
            ay, az = oy + (ay - oy) * k, oz + (az - oz) * k
            dist *= k
        base = math.atan2(ay - oy, az - oz)
        A = math.acos(max(-1, min(1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist))))
        cands = []
        for sg in (1, -1):
            a1 = base + sg * A
            ky, kz = oy + l1 * math.sin(a1), oz + l1 * math.cos(a1)
            cands.append((kz, a1, math.atan2(ay - ky, az - kz)))
        kz, a1, a2 = (min if front else max)(cands)  # elbow points back, knee points forward
        ang += [a1, a2, math.atan2(-math.cos(dd), math.sin(dd))]
        rz = qaxis(Z, psi)
        for b, a, a0 in zip(L['bones'][:-1], ang, L['ang']):
            WR[g.idx[b]] = qmul(rz, qmul(qaxis(X, -(a - a0)), self.WR0[g.idx[b]]))
        WR[g.idx[L['bones'][-1]]] = qmul(rz, qmul(qaxis(X, -ft.get('toe', 0.0)), self.WR0[g.idx[L['bones'][-1]]]))
        return over

    def trunk(self, hip_y, sh_y, mid_z, bend, yaw=(0, 0, 0, 0, 0), roll=(0, 0, 0, 0, 0), x=0.0):
        """find the overall pitch that puts the scapula origin at height sh_y with the hips at hip_y,
        for per-bone bend offsets `bend`; centre the trunk on mid_z. -> (hips pos, spine angles)"""
        g = self.g
        chain = self.SPINE
        vec = [self.WP0[g.idx[b]] - self.WP0[g.idx[a]] for a, b in zip(chain, chain[1:])]
        sc = self.WP0[g.idx['scapula.L']] - self.WP0[g.idx['chest']]; sc[0] = 0
        def end(P):
            p = np.zeros(3)
            for k, v in enumerate(vec): p = p + qrot(D(P + bend[k], yaw[k], roll[k]), v)
            return p, p + qrot(D(P + bend[4], yaw[4], roll[4]), sc)
        lo, hi = -0.9, 0.9
        for _ in range(40):
            m = (lo + hi) / 2
            if end(m)[1][1] + hip_y < sh_y: lo = m
            else: hi = m
        P = (lo + hi) / 2
        c, s = end(P)
        return (x - c[0] / 2, hip_y, mid_z - c[2] / 2), [(P + bend[k], yaw[k], roll[k]) for k in range(5)]


def swing(u, z0, z1, vz, lift, y0, rise=0.22, fall=0.62):
    """paw path through the air, u in 0..1: leaves and arrives already moving back at the ground's
    speed (vz, in metres per unit u), so it does not stab the ground"""
    h00 = 2 * u ** 3 - 3 * u ** 2 + 1; h10 = u ** 3 - 2 * u ** 2 + u; h01 = -2 * u ** 3 + 3 * u ** 2; h11 = u ** 3 - u ** 2
    z = h00 * z0 + h10 * vz + h01 * z1 + h11 * vz
    # up quickly (the paw is snatched off the ground), carried folded, put down late
    up = 0.5 - 0.5 * math.cos(math.pi * min(1, u / rise))
    down = 0.5 + 0.5 * math.cos(math.pi * max(0, (u - fall) / (1 - fall)))
    return y0 + lift * up * down * (1 - 0.25 * max(0, u - rise)), z


def paw(rig, key, p, td, duty, z_td, speed, T, lift, st, sw, x_off=0.0, toe_curl=0.9, scap_k=1.1):
    """one paw at cycle phase p. td = touchdown phase, st = [(u, delta)...] over the stance,
    sw = [(u, delta)...] over the swing"""
    L = rig.legs[key]
    y0 = rig.ground[key]
    x = L['rest_toe'][0] + x_off
    travel = speed * duty * T
    u = ((p - td) % 1.0) / duty
    if u < 1:
        z = z_td - travel * u
        y = y0
        delta = keys(u, st)
        toe = 0.0
        # the toes stay flat until the very end of the push, then peel off
    else:
        u = (((p - td) % 1.0) - duty) / (1 - duty)
        y, z = swing(u, z_td - travel, z_td, -speed * (1 - duty) * T, lift, y0)
        delta = keys(u, sw)
        d0 = st[0][1]
        # toes hang off the folded paw, and are flat again for the touchdown
        toe = -toe_curl * max(0.0, d0 - delta) * math.sin(math.pi * min(1, u * 1.15)) ** 0.7 * (1 if u < 0.87 else (1 - u) / 0.13)
    # the shoulder blade rolls with the leg: forward as the paw reaches, back as it pushes
    scap = 0.0
    if key[0] == 'f':
        scap = scap_k * (z - L['rest_toe'][2])
        scap = max(-rad(17), min(rad(17), scap))
    return dict(pos=(x, y, z), delta=delta, toe=toe, scap=scap)


def steady_head(rig, f, head_y, keep=0.3):
    """the head rides a neck that soaks up the trunk's bounce: bend the neck so the head stays near
    head_y (a share `keep` of the bounce is left in, or it looks nailed to a rail)"""
    hi = rig.g.idx['head']
    for _ in range(3):
        y = rig.solve(f)[3][hi][1]
        want = head_y + keep * (y - head_y) if _ == 0 else want
        d = max(-0.5, min(0.5, (want - y) / 0.075))
        n = f['neck']
        f['neck'] = [(n[0][0] + d * 0.6, n[0][1], n[0][2]), (n[1][0] + d * 0.4, n[1][1], n[1][2]), n[2]]
    return f


def tail_wave(p, base, amp, lag0, lag, side_amp=0.0, side_ph=0.0, droop=0.0):
    """a lagging chain: every bone repeats the root's motion a bit later and a bit bigger"""
    out = []
    for i in range(7):
        u = i / 6
        el = base + droop * u + amp * (0.4 + 0.9 * u) * math.sin(TAU * (p - lag0 - lag * i))
        sd = side_amp * (0.3 + 1.0 * u) * math.sin(TAU * (p - side_ph - lag * 1.3 * i))
        out.append((el, sd))
    return out


def td_z(rig, P, key):
    """where a paw lands: `fwd` of its stance travel ahead of where it rests under the body"""
    travel = P['speed'] * P['duty'][key[0]] * P['T']
    lead = P.get('lead', 0) * rig.k if key in ('hR', 'fL') else 0
    return rig.toe_z[key] + P['h_fwd' if key[0] == 'h' else 'f_fwd'] * travel + lead


def gallop(rig, p, P):
    """rotary gallop: hind L, hind R, (extended flight), fore R, fore L, (gathered flight)"""
    T, v = P['T'], P['speed']
    td = P['td']; duty = P['duty']
    # flexion of the back: arched (+) in the gathered flight, stretched (-) after the hind push
    fl = pcos(p, P['ext_at'], P['flex_at'], -P['ext'], P['flex'])
    bend = [fl * k for k in (1.0, 0.62, 0.1, -0.5, -0.95)]
    k = rig.k
    hy, sy, bob = rig.hips_y + P['hip_dy'] * k, rig.scap_y + P['sh_dy'] * k, P['bob'] * k
    hip_y = pcos(p, P['hip_lo_at'], P['hip_hi_at'], hy - bob, hy + bob)
    sh_y = pcos(p, P['sh_lo_at'], P['sh_hi_at'], sy - bob * 1.1, sy + bob * 0.9)
    # a little twist: the hips swing towards the hind paw that lands first, the chest the other way
    tw = P['twist'] * math.sin(TAU * (p - 0.02)); rl = P['roll'] * math.sin(TAU * (p - 0.1))
    yaw = [tw, tw * 0.6, 0, -tw * 0.5, -tw * 0.8]
    roll = [rl, rl * 0.6, 0, -rl * 0.4, -rl * 0.7]
    surge = P['surge'] * k * math.sin(TAU * (p - 0.18))  # ahead after each push
    hips, spine = rig.trunk(hip_y, sh_y, rig.mid_z + surge, bend, yaw, roll)
    # head: level, looking ahead, on a neck that soaks up the chest's pitching
    chest_pitch = spine[4][0]
    nb = P['neck']
    neck = [(nb[0] + 0.35 * chest_pitch, -tw * 0.3, 0), (nb[1] + 0.12 * chest_pitch, 0, 0), (nb[2] + P['head_bob'] * math.sin(TAU * (p - 0.6)), 0, 0)]
    feet = {}
    hs = [(0, P['h_td']), (0.45, rad(8)), (1, P['h_lo'])]
    hw = [(0, P['h_lo']), (0.22, P['h_flick']), (0.62, P['h_tuck']), (1, P['h_td'])]
    fs = [(0, P['f_td']), (0.5, rad(14)), (1, P['f_lo'])]
    fw = [(0, P['f_lo']), (0.2, P['f_flick']), (0.6, P['f_tuck']), (1, P['f_td'])]
    for key, lift in (('hL', P['h_lift']), ('hR', P['h_lift'] * 0.92), ('fR', P['f_lift']), ('fL', P['f_lift'] * 1.08)):
        feet[key] = paw(rig, key, p, td[key], duty[key[0]], td_z(rig, P, key), v, T, lift * k, hs if key[0] == 'h' else fs, hw if key[0] == 'h' else fw, x_off=P['narrow'] * (-1 if key[1] == 'L' else 1))
    # tail: low and streaming, each bone pitching a beat behind the pelvis
    tail = tail_wave(p, P['tail_el'], P['tail_amp'], P['flex_at'] + 0.12, 0.055, side_amp=P['tail_side'], side_ph=0.3, droop=P['tail_droop'])
    e = P['ear'] * (0.5 + 0.5 * math.sin(TAU * (p - P['sh_lo_at'] - 0.12)))
    return steady_head(rig, dict(hips=hips, spine=spine, neck=neck, tail=tail, ears=(e, e * 0.85), feet=feet), rig.head_y + P['head_dy'] * k)


RUN = dict(
    T=0.4, speed=1.9,
    td=dict(hL=0.0, hR=0.075, fR=0.43, fL=0.52), duty=dict(h=0.235, f=0.225), lead=0.035,
    h_fwd=0.70, f_fwd=0.72, h_lift=0.05, f_lift=0.07, narrow=0.006,
    flex=rad(27), ext=rad(11), flex_at=0.88, ext_at=0.36,
    hip_dy=-0.021, sh_dy=-0.013, bob=0.021, hip_lo_at=0.13, hip_hi_at=0.55, sh_lo_at=0.58, sh_hi_at=0.93,
    twist=rad(4), roll=rad(4), surge=0.008,
    neck=(rad(-20), rad(-12), rad(9)), head_bob=rad(2.5), head_dy=-0.044,
    h_td=rad(38), h_lo=rad(-42), h_flick=rad(-88), h_tuck=rad(-70),
    f_td=rad(30), f_lo=rad(-48), f_flick=rad(-112), f_tuck=rad(-55),
    tail_el=rad(15), tail_amp=rad(9), tail_side=rad(5), tail_droop=rad(-3), ear=rad(26),
)
# after the yarn: the same gallop a touch shorter and lower, nose down on the ball
CHASE = dict(RUN, speed=1.7, duty=dict(h=0.26, f=0.25), td=dict(hL=0.0, hR=0.085, fR=0.44, fL=0.54),
             hip_dy=-0.029, sh_dy=-0.035, bob=0.017, flex=rad(24), ext=rad(8), h_fwd=0.66, f_fwd=0.74,
             neck=(rad(-34), rad(-20), rad(-6)), head_bob=rad(2), head_dy=-0.077, tail_el=rad(22), tail_amp=rad(8), h_lift=0.065, f_lift=0.06, ear=rad(12))


def trot(rig, p, P):
    """diagonal pairs with a short float between them; the back snakes side to side"""
    T, v = P['T'], P['speed']
    b2 = math.sin(TAU * (2 * p - 2 * P['lo_at']) - math.pi / 2)  # -1 at the lowest point of each step
    k = rig.k
    hip_y = rig.hips_y + (P['hip_dy'] + P['bob'] * b2) * k
    sh_y = rig.scap_y + P['sh_dy'] * k + P['bob'] * k * 0.8 * math.sin(TAU * (2 * p - 2 * P['lo_at'] - 0.06) - math.pi / 2)
    sw = math.sin(TAU * (p - P['sway_at']))
    # hips swing towards the hind paw that is on the ground, the shoulders the other way
    yaw = [P['yaw'] * sw * k for k in (1.0, 0.55, 0.0, -0.5, -0.85)]
    rl = P['roll'] * math.sin(TAU * (p - P['sway_at'] + 0.05))
    roll = [rl, rl * 0.5, 0, -rl * 0.4, -rl * 0.7]
    arch = P['arch'] * b2
    bend = [arch * k for k in (1.0, 0.5, 0, -0.5, -1.0)]
    hips, spine = rig.trunk(hip_y, sh_y, rig.mid_z + P['surge'] * k * math.sin(TAU * 2 * (p - P['lo_at'] - 0.2)), bend, yaw, roll, x=P['shift'] * math.sin(TAU * (p - P['sway_at'] - 0.02)))
    nb = P['neck']
    neck = [(nb[0], -yaw[4] * 0.9, -roll[4]), (nb[1], -yaw[4] * 0.3, 0), (nb[2] + P['head_bob'] * math.sin(TAU * (2 * p - 2 * P['lo_at'] - 0.3)), 0, 0)]
    td = P['td']; duty = P['duty']
    hs = [(0, P['h_td']), (0.5, rad(10)), (1, P['h_lo'])]
    hw = [(0, P['h_lo']), (0.25, P['h_flick']), (0.62, rad(-50)), (1, P['h_td'])]
    fs = [(0, P['f_td']), (0.5, rad(16)), (1, P['f_lo'])]
    fw = [(0, P['f_lo']), (0.25, P['f_flick']), (0.65, P['f_tuck']), (1, P['f_td'])]
    feet = {}
    for key in ('hL', 'hR', 'fL', 'fR'):
        h = key[0] == 'h'
        asym = 1.0 if key[1] == 'L' else 0.9
        feet[key] = paw(rig, key, p, td[key], duty[key[0]], td_z(rig, P, key), v, T, (P['h_lift'] if h else P['f_lift']) * asym * k, hs if h else fs, hw if h else fw,
                        x_off=P['narrow'] * (-1 if key[1] == 'L' else 1), scap_k=1.4)
    tail = tail_wave(p, P['tail_el'], P['tail_amp'], 0.0, 0.0, side_amp=P['tail_side'], side_ph=P['sway_at'] + 0.2, droop=P['tail_droop'])
    # the up-and-down goes twice a stride
    tail = [(el + P['tail_amp'] * (0.3 + u / 6) * math.sin(TAU * (2 * p - 2 * P['lo_at'] - 0.25 - 0.09 * u)), sd) for u, (el, sd) in enumerate(tail)]
    e = P['ear'] * (0.5 + 0.5 * math.sin(TAU * (2 * p - 2 * P['lo_at'] - 0.35)))
    return steady_head(rig, dict(hips=hips, spine=spine, neck=neck, tail=tail, ears=(e, e * 0.8), feet=feet), rig.head_y + P['head_dy'] * k, 0.4)


TROT = dict(
    T=0.5333, speed=0.7,
    td=dict(hL=0.0, fR=0.03, hR=0.5, fL=0.53), duty=dict(h=0.44, f=0.42),
    h_fwd=0.50, f_fwd=0.50, h_lift=0.036, f_lift=0.045, narrow=0.008,
    hip_dy=-0.015, sh_dy=-0.017, bob=0.006, lo_at=0.2, sway_at=0.02, yaw=rad(7.5), roll=rad(4.5), arch=rad(2.5), surge=0.004, shift=0.006,
    neck=(rad(-6), rad(-4), rad(4)), head_bob=rad(1.5), head_dy=-0.016,
    h_td=rad(30), h_lo=rad(-32), h_flick=rad(-62),
    f_td=rad(28), f_lo=rad(-52), f_flick=rad(-98), f_tuck=rad(-45),
    tail_el=rad(20), tail_amp=rad(4), tail_side=rad(9), tail_droop=rad(8), ear=rad(10),
)

CLIPS = {'run': (gallop, RUN), 'chase_ball': (gallop, CHASE), 'trot': (trot, TROT)}
FPS = 60


def bake(rig, fn, P):
    g = rig.g
    N = int(round(P['T'] * FPS))
    T = N / FPS
    P = dict(P, T=T)
    frames = [rig.solve(fn(rig, k / N, P)) for k in range(N)]
    frames.append(frames[0])
    times = [k / FPS for k in range(N + 1)]
    ch = {}
    skip = {'root', 'Cat', 'CatRig', 'jaw', 'eyes'}
    for i, nm in enumerate(g.names):
        if nm in skip: continue
        q = np.array([f[0][i] for f in frames])
        for k in range(1, len(q)):
            if np.dot(q[k], q[k - 1]) < 0: q[k] = -q[k]
        ch[(nm, 'rotation')] = q
    ch[('hips', 'translation')] = np.array([f[1] for f in frames])
    over = max(f[2] for f in frames)
    return times, ch, over, T, N


def check(g, rig, name, P, T, N):
    """planted paws, measured on the clip as the site will play it (linear between keys):
    how far a paw in stance strays from the line it should slide along at ground speed"""
    c = g.clip(name)
    M = N * 4
    worst = 0.0; lowest = 9.0
    for key, L in rig.legs.items():
        ti = g.idx[L['bones'][-1]]
        pos = []
        for k in range(M):
            R, Tr = g.sample(c, T * k / M); WR, WP = g.fk(R, Tr); pos.append(WP[ti])
        pos = np.array(pos)
        td, duty = P['td'][key], P['duty'][key[0]]
        zt = td_z(rig, P, key)
        for k in range(M):
            u = (k / M - td) % 1.0
            if u < duty:
                want = np.array([L['rest_toe'][0] + P['narrow'] * (-1 if key[1] == 'L' else 1), rig.ground[key], zt - P['speed'] * u * T])
                worst = max(worst, np.linalg.norm(pos[k] - want))
        lowest = min(lowest, (pos[:, 1] - rig.ground[key]).min())
    return dict(plant_err_mm=worst * 1000, lowest_mm=lowest * 1000)


def preview(g, name, T, path, n=12, cols=6):
    """stick figure strip: side view (cat faces right) over a top view"""
    from PIL import Image, ImageDraw
    c = g.clip(name)
    W, H = 400, 300; S = 500
    im = Image.new('RGB', (W * cols, H * ((n + cols - 1) // cols)), (18, 18, 22)); d = ImageDraw.Draw(im)
    col = {'L': (255, 170, 90), 'R': (110, 190, 255)}
    for k in range(n):
        R, Tr = g.sample(c, T * k / n); WR, WP = g.fk(R, Tr)
        ox = (k % cols) * W + W * 0.56; oy = (k // cols) * H
        def sv(p): return (ox + p[2] * S, oy + 185 - p[1] * S)
        def tv(p): return (ox + p[2] * S, oy + 250 - p[0] * S)
        d.line([(ox - W * 0.56, oy + 185), (ox + W * 0.44, oy + 185)], fill=(60, 60, 60))
        for i in g.order:
            pr = g.parent.get(i)
            if pr is None or g.names[pr] in ('root', 'CatRig') or g.names[i] in ('Cat',): continue
            nm = g.names[i]
            cl = col.get(nm[-1], (230, 230, 230)) if '.' in nm else (230, 230, 230)
            for f in (sv, tv): d.line([f(WP[pr]), f(WP[i])], fill=cl, width=2)
        for nm in ('toes_h.L', 'toes_h.R', 'toes_f.L', 'toes_f.R', 'tail7', 'head'):
            i = g.idx[nm]; tip = WP[i] + qrot(WR[i], Y * (0.035 if 'toes' in nm else 0.05))
            cl = col.get(nm[-1], (230, 230, 230)) if '.' in nm else (230, 230, 230)
            for f in (sv, tv): d.line([f(WP[i]), f(tip)], fill=cl, width=2)
        d.text((ox - W * 0.56 + 4, oy + 2), f"{name} {T * k / n:.3f}", fill=(255, 120, 80))
    im.save(path)


def main():
    src, sidecar, dst, dst_side = sys.argv[1:5]
    prev = sys.argv[sys.argv.index('--preview') + 1] if '--preview' in sys.argv else None
    only = sys.argv[sys.argv.index('--only') + 1].split(',') if '--only' in sys.argv else list(CLIPS)
    g = Glb(src)
    rig = Rig(g)
    side = json.load(open(sidecar))
    for name in only:
        fn, P = CLIPS[name]
        times, ch, over, T, N = bake(rig, fn, P)
        g.set_clip(name, times, ch)
        rep = check(g, rig, name, P, T, N)
        info = next(c for c in side['clips'] if c['name'] == name)
        info.update(duration=round(T, 4), frames=N, fps=FPS, loop=True, stride_m=round(P['speed'] * T, 4), speed_mps=P['speed'], max_ik_overreach_mm=round(over * 1000, 1))
        # when each paw lands, as a fraction of the cycle (the clip starts on the left hind's touchdown)
        info['footfalls'] = {k: P['td'][k] for k in ('hL', 'hR', 'fL', 'fR')}
        print(f"{name}: T={T:.4f}s N={N} speed={P['speed']} overreach={over * 1000:.1f}mm  planted paw error {rep['plant_err_mm']:.2f}mm  lowest {rep['lowest_mm']:.1f}mm")
        if prev:
            os.makedirs(prev, exist_ok=True)
            preview(g, name, T, os.path.join(prev, name + '.png'))
    # the older gaits already start on the left hind's touchdown: say so, for the blender in anim.ts
    for name, ff in (('walk', dict(hL=0.0, hR=0.5, fL=0.235, fR=0.735)), ('stalk', dict(hL=0.0, hR=0.5, fL=0.25, fR=0.75))):
        next(c for c in side['clips'] if c['name'] == name)['footfalls'] = ff
    g.compact()
    side['bytes'] = g.save(dst)
    json.dump(side, open(dst_side, 'w'), indent=1)
    print('wrote', dst, side['bytes'], 'bytes')


if __name__ == '__main__':
    main()
