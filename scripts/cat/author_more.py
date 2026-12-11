"""Clips authored on the reshaped rig besides the fast gaits: the walk, the turns, the sit pose,
the petting clips; and the sidecar's metadata points carried over to the new proportions.

Everything is built from frames for author_gaits.Rig.solve (world-space trunk / neck / tail
angles, paw targets, analytic leg IK), except the flop, which is cut from roll_on_back."""
import math
import numpy as np
from glbrig import qmul, qinv, qrot, qaxis, qnorm
import author_gaits as AG
import reshape as RS

TAU = AG.TAU
rad = math.radians
X, Y, Z = np.eye(3)
FPS = 30
SKIP = {'root', 'Cat', 'CatRig', 'jaw', 'eyes'}
smooth = lambda x: (lambda u: u * u * (3 - 2 * u))(max(0.0, min(1.0, x)))


def rest_delta(L):
    a = L['ang'][-1]
    return math.atan2(math.cos(a), -math.sin(a))


def stand(rig):
    feet = {k: dict(pos=tuple(L['rest_toe']), delta=rest_delta(L), toe=0.0, scap=0.0) for k, L in rig.legs.items()}
    return dict(hips=tuple(rig.WP0[rig.g.idx['hips']]), spine=[(0, 0, 0)] * 5, neck=[(0, 0, 0)] * 3, tail=[(0, 0)] * 7, ears=(0, 0), feet=feet)


def tail_abs(rig, elev, side=None):
    """tail as ABSOLUTE elevations (degrees above the horizontal, root to tip) and sideways angles
    (radians, + = tip towards the cat's left)"""
    g = rig.g
    out = []
    for i, b in enumerate(rig.TAIL):
        d = qrot(rig.WR0[g.idx[b]], Y)
        e0 = math.atan2(d[1], -d[2])
        out.append((rad(elev[i]) - e0, side[i] if side is not None else 0.0))
    return out


def mirror(f):
    sw = lambda k: k[0] + ('R' if k[1] == 'L' else 'L')
    m = lambda a: [(p, -y, -r) for p, y, r in a]
    feet = {sw(k): dict(v, pos=(-v['pos'][0], v['pos'][1], v['pos'][2])) for k, v in f['feet'].items()}
    out = dict(f, hips=(-f['hips'][0], f['hips'][1], f['hips'][2]), spine=m(f['spine']), neck=m(f['neck']),
               tail=[(e, -s) for e, s in f['tail']], ears=(f['ears'][1], f['ears'][0]), feet=feet)
    if 'root_yaw' in f: out['root_yaw'] = -f['root_yaw']
    return out


def bake(rig, fn, T, loop, fps=FPS):
    """fn(u) -> frame (u = 0..1 over the clip). -> (channels {(node, path): (times, values)}, overreach, frames)"""
    g = rig.g
    N = int(round(T * fps))
    fr = [fn(k / N) for k in range(N + (0 if loop else 1))]
    if loop: fr.append(fr[0])
    sol = [rig.solve(f) for f in fr]
    times = np.array([k / fps for k in range(N + 1)])
    ch = {}
    for i, nm in enumerate(g.names):
        if nm in SKIP: continue
        q = np.array([s[0][i] for s in sol])
        for k in range(1, len(q)):
            if np.dot(q[k], q[k - 1]) < 0: q[k] = -q[k]
        ch[(nm, 'rotation')] = (times, q)
    ch[('hips', 'translation')] = (times, np.array([s[1] for s in sol]))
    if 'eyes' in fr[0]:  # squint: the eyeballs sink into the head (what the model's blink does)
        ei = g.idx['eyes']
        ch[('eyes', 'translation')] = (times, np.array([g.rest_t[ei] + np.array([0, -f['eyes'], 0]) for f in fr]))
    if 'root_yaw' in fr[0]:
        ri = g.idx['root']
        ch[('root', 'rotation')] = (times, np.array([qmul(qaxis(Y, f['root_yaw']), g.rest_r[ri]) for f in fr]))
    return ch, max(s[2] for s in sol), N


# ───────────────────────── walk ─────────────────────────

def walk_params(rig):
    """lateral sequence (hind L, fore L, hind R, fore R), three paws down most of the time, and in
    direct register: each hind paw comes down in the print the fore paw of its side has just left"""
    P = dict(AG.TROT,
             T=0.9, td=dict(hL=0.0, fL=0.25, hR=0.5, fR=0.75), duty=dict(h=0.64, f=0.62),
             h_fwd=0.72, f_fwd=0.56, h_lift=0.024, f_lift=0.034, narrow=0.010,
             hip_dy=-0.012, sh_dy=-0.020, bob=0.0035, lo_at=0.14, sway_at=0.07, yaw=rad(6.5), roll=rad(3.2), arch=rad(1.0), surge=0.003, shift=0.007,
             neck=(rad(-13), rad(-9), rad(5)), head_bob=rad(1.0), head_dy=-0.030,
             h_td=rad(26), h_lo=rad(-30), h_flick=rad(-58),
             f_td=rad(24), f_lo=rad(-46), f_flick=rad(-100), f_tuck=rad(-62),
             tail_el=rad(24), tail_amp=rad(2.5), tail_side=rad(7), tail_droop=rad(6), ear=rad(3))
    S = rig.toe_z['fL'] - rig.toe_z['hL']
    gap = (P['td']['hL'] - P['td']['fL']) % 1.0  # the print waits this share of a cycle for the hind paw
    stride = S / (gap - P['f_fwd'] * P['duty']['f'] + P['h_fwd'] * P['duty']['h'])
    P['speed'] = round(stride / P['T'], 4)
    st = P['speed'] * P['T']  # (the speed was rounded: make the register exact again)
    P['f_fwd'] = (gap * st + P['h_fwd'] * P['duty']['h'] * st - S) / (P['duty']['f'] * st)
    return P


# ───────────────────────── turning on the spot ─────────────────────────

def sched(n, lo, hi, first):
    """2n swing slots between lo and hi (fractions of the clip): the `first` paw takes the even ones"""
    w = (hi - lo) / (2 * n)
    return [(lo + (2 * i + (0 if first else 1)) * w, lo + (2 * i + (1 if first else 2)) * w) for i in range(n)]


def turn_frame(rig, u, P):
    """a turn to the cat's LEFT by P['angle'] about the origin (the root carries the yaw). The head
    goes first, the back bends into a C behind it, the paws step round in small quick steps, the
    tail swings out behind and settles."""
    A = P['angle']
    ease = lambda x: smooth(x) * 0.7 + x * 0.3
    th = A * ease(u)
    bell = math.sin(math.pi * u)
    env = lambda x: smooth(x / 0.22) * (1 - smooth((x - 0.5) / 0.48))
    hy = P['head'] * env(u)
    c = P['bend'] * env(u - 0.06)
    k = rig.k
    yaw = [-0.9 * c, -0.45 * c, 0, 0.5 * c, 0.9 * c]
    rl = P['lean'] * bell
    d = P['shift'] * bell
    hips, spine = rig.trunk(rig.hips_y - 0.012 * k * bell, rig.scap_y - 0.016 * k * bell, rig.mid_z + d, [0] * 5, yaw, [rl] * 5)
    neck = [(rad(-8) * bell, yaw[4] + 0.35 * hy, rl), (rad(-5) * bell, yaw[4] + 0.7 * hy, rl * 0.5), (rad(4) * bell, yaw[4] + hy, -0.25 * hy)]
    tw = lambda x: math.sin(math.pi * x) - 0.4 * math.sin(TAU * x) if 0 < x < 1 else 0.0
    tail = tail_abs(rig, [-12, -10, -4, 4, 12, 22, 34], [0.9 * c + P['tail'] * (0.25 + i / 6) * tw(u - 0.03 * i) for i in range(7)])
    feet = {}
    for key, L in rig.legs.items():
        front = key[0] == 'f'
        steps = sched(P['nf'] if front else P['nh'], *(P['f_win'] if front else P['h_win']), first=(key[1] == 'L') == front)
        # the angle (about the origin) at which the paw stands between its steps
        marks = [0.0]
        for i, (a, b) in enumerate(steps):
            nxt = steps[i + 1][0] if i + 1 < len(steps) else None
            marks.append(A if nxt is None else A * ease((b + nxt) / 2))
        ds = [0.0] + [P['shift'] * math.sin(math.pi * (b + steps[i + 1][0]) / 2) if i + 1 < len(steps) else 0.0 for i, (a, b) in enumerate(steps)]
        phi, dz, lift, w = marks[0], ds[0], 0.0, 0.0
        for i, (a, b) in enumerate(steps):
            if u >= b: phi, dz = marks[i + 1], ds[i + 1]
            elif u > a:
                w = (u - a) / (b - a); s = smooth(w)
                phi = marks[i] + (marks[i + 1] - marks[i]) * s; dz = ds[i] + (ds[i + 1] - ds[i]) * s
                lift = math.sin(math.pi * w) ** 0.8
        r = L['rest_toe'] + np.array([0, 0, dz])
        a = phi - th
        pos = (r[0] * math.cos(a) + r[2] * math.sin(a), rig.ground[key] + (P['f_lift'] if front else P['h_lift']) * k * lift, -r[0] * math.sin(a) + r[2] * math.cos(a))
        feet[key] = dict(pos=pos, delta=rest_delta(L) + (rad(-42) if front else rad(-24)) * lift, toe=-0.3 * lift, scap=0.0)
    e = rad(8) * bell
    return dict(hips=hips, spine=spine, neck=neck, tail=tail, ears=(e, e), feet=feet, root_yaw=th)


TURN = dict(angle=math.pi, T=1.3, nf=3, nh=3, f_win=(0.03, 0.93), h_win=(0.10, 0.985), head=rad(38), bend=rad(17), lean=rad(-2.5),
            shift=0.045, tail=rad(34), f_lift=0.030, h_lift=0.022)
TURN90 = dict(TURN, angle=math.pi / 2, T=0.8, nf=2, nh=2, head=rad(30), bend=rad(13), tail=rad(24), shift=0.03)


# ───────────────────────── sitting ─────────────────────────

def sit_frame(rig, knead=0.0, breath=0.0):
    """a cat's sit: haunches down, the back rounded up to shoulders that stand over straight front
    legs, front paws together, neck upright, the tail lying round the left side to the front paws"""
    g = rig.g
    k = rig.k
    bend = [rad(46) * c for c in (1.0, 0.5, -0.1, -0.6, -0.95)]
    bend[3] += rad(1.2) * breath; bend[2] += rad(0.8) * breath
    hip_y, sh_y = 0.074, rig.scap_y + 0.004 + 0.0015 * breath
    h0, _ = rig.trunk(hip_y, sh_y, 0.0, bend)
    hz = rig.WP0[g.idx['hips']][2] + 0.03
    hips, spine = rig.trunk(hip_y, sh_y, hz - h0[2], bend, x=-0.003 * knead)
    f = stand(rig)
    f.update(hips=hips, spine=spine)
    f['neck'] = [(rad(30), 0, 0), (rad(42), 0, 0), (rad(3) + rad(1.5) * breath, 0, 0)]
    f['tail'] = tail_abs(rig, [-52, -24, -6, -2, 0, 0, 2], [rad(a) for a in (48, 102, 140, 163, 178, 190, 204)])
    WP = rig.solve(f)[3]
    sz = WP[g.idx['scapula.L']][2]
    for s, sg in (('L', 1), ('R', -1)):
        L = rig.legs['f' + s]
        up = 0.009 * max(0.0, sg * knead) ** 1.4
        f['feet']['f' + s] = dict(pos=(sg * 0.021, rig.ground['f' + s] + up, sz - 0.004), delta=rest_delta(L) * 0.7 - 50 * up, toe=-12 * up, scap=0.0)
        f['feet']['h' + s] = dict(pos=(sg * 0.052, rig.ground['h' + s], hips[2] + 0.105), delta=rad(84), toe=0.0, scap=0.0)
    return f


SIT_CLIPS = ['sit_idle', 'look_up', 'groom', 'yawn', 'scratch_ear', 'sit_tail_wrap', 'sit_down']


def resit(rig, clips):
    """move the model's own sitting clips onto the new sit: every bone gets the rotation that takes
    the old sit pose to the new one (sit_down eases into it), so what each clip does on top stays"""
    g = rig.g
    Rn, Tn, over, _ = rig.solve(sit_frame(rig))
    Ro, To = g.sample(clips['sit_idle'], 0.0)
    hi = g.idx['hips']
    out = {}
    for name in SIT_CLIPS:
        c = dict(clips[name])
        dur = max(float(ts[-1]) for ts, _ in c.values())
        wt = (lambda t: smooth((t / dur - 0.3) / 0.7)) if name == 'sit_down' else (lambda t: 1.0)
        for i, nm in enumerate(g.names):
            if nm in SKIP or (name == 'sit_tail_wrap' and nm.startswith('tail')): continue
            dq = qmul(Rn[i], qinv(Ro[i]))
            ts, vs = c.get((nm, 'rotation'), (np.array([0.0, dur]), np.array([g.rest_r[i], g.rest_r[i]])))
            if name == 'sit_down' and len(ts) < 8:
                t2 = np.linspace(0, dur, 27); vs = np.array([g.sample({(nm, 'rotation'): (ts, vs)}, t)[0][i] for t in t2]); ts = t2
            new = []
            for t, q in zip(ts, vs):
                q2 = qmul(dq, q)
                if np.dot(q2, q) < 0: q2 = -q2
                w = wt(t)
                new.append(qnorm(q + (q2 - q) * w))
            c[(nm, 'rotation')] = (ts, np.array(new))
        ts, vs = c[('hips', 'translation')]
        if name == 'sit_down' and len(ts) < 8:
            t2 = np.linspace(0, dur, 27); vs = np.array([g.sample({('hips', 'translation'): (ts, vs)}, t)[1][hi] for t in t2]); ts = t2
        c[('hips', 'translation')] = (ts, np.array([v + (Tn - To[hi]) * wt(t) for t, v in zip(ts, vs)]))
        out[name] = (c, {})
    return out, over


# ───────────────────────── being petted ─────────────────────────

QUESTION = [52, 76, 88, 93, 104, 134, 168]  # tail straight up, the tip hooked over


def lean_rub(rig, p):
    """leaning into a hand / a leg on the cat's LEFT and rubbing along it: weight over the near
    legs, cheek and flank pressed in, a slow stroke forward and back, tail up and quivering"""
    a = 0.5 - 0.5 * math.cos(TAU * p)
    st = math.sin(TAU * p)
    lean = 0.55 + 0.45 * a
    rl = rad(-8) * lean
    f = stand(rig)
    yw = rad(3.5) * lean
    f['hips'], f['spine'] = rig.trunk(rig.hips_y - 0.006 * lean, rig.scap_y - 0.008 * lean, rig.mid_z + 0.016 * st, [0] * 5,
                                      [yw * c for c in (-1, -0.5, 0, 0.5, 1)], [rl * c for c in (0.8, 0.9, 1, 1.1, 1.2)], x=0.026 * lean)
    f['neck'] = [(rad(5), yw + rad(7) * lean, rl * 1.2 + rad(-7) * lean), (rad(9), yw + rad(13) * lean, rl * 1.2 + rad(-15) * lean),
                 (rad(9) + rad(7) * st, yw + rad(17) * lean, rl * 1.2 + rad(-26) * lean)]
    f['tail'] = tail_abs(rig, QUESTION, [0.16 * lean * i / 6 + (0.2 * math.sin(TAU * 4 * p) if i >= 5 else 0.03 * math.sin(TAU * 2 * p - i)) for i in range(7)])
    f['ears'] = (rad(10) * lean, rad(4) * lean)
    return f


def arch_back(rig, p):
    """the back arched right up under a stroking hand, up on its toes, tail tall with a hooked tip"""
    b = math.sin(TAU * p)
    fl = rad(40) + rad(2.5) * b
    f = stand(rig)
    f['hips'], f['spine'] = rig.trunk(rig.hips_y + 0.012, rig.scap_y + 0.004, rig.mid_z, [fl * c for c in (1.0, 0.62, 0.1, -0.5, -0.95)])
    cp = f['spine'][4][0]
    f['neck'] = [(cp * 0.6, 0, 0), (cp * 0.3 + rad(4), 0, rad(3) * b), (rad(10) + rad(2) * b, 0, rad(5) * b)]
    f['tail'] = tail_abs(rig, [60, 82, 90, 94, 106, 136, 166], [0.05 * math.sin(TAU * p - i * 0.6) * i / 6 + (0.14 * math.sin(TAU * 3 * p) if i >= 5 else 0) for i in range(7)])
    for key, L in rig.legs.items():
        r = L['rest_toe']
        f['feet'][key] = dict(pos=(r[0] * 0.8, r[1], r[2] + (0.042 if key[0] == 'h' else -0.038)), delta=rest_delta(L) - rad(6), toe=0.0, scap=0.0)
    f['ears'] = (rad(6), rad(6))
    return f


def purr_squint(rig, p):
    """standing, eyes nearly shut, chin up, breathing slowly, treading with the front paws"""
    kn = math.sin(TAU * 2 * p)
    br = math.sin(TAU * p)
    f = stand(rig)
    f['hips'], f['spine'] = rig.trunk(rig.hips_y - 0.004, rig.scap_y - 0.005 + 0.0015 * br, rig.mid_z, [0, 0, rad(0.8) * br, rad(1.3) * br, 0],
                                      roll=[0, 0, 0, rad(-1.5) * kn, rad(-2.5) * kn], x=-0.004 * kn)
    f['neck'] = [(rad(7), 0, 0), (rad(11), 0, rad(2) * br), (rad(11) + rad(2) * br, 0, rad(4) * math.sin(TAU * p - 0.6))]
    f['tail'] = tail_abs(rig, [30, 46, 56, 63, 72, 92, 114], [0.12 * math.sin(TAU * p - i * 0.5) * i / 6 for i in range(7)])
    for s, sg in (('L', 1), ('R', -1)):
        L = rig.legs['f' + s]
        up = 0.012 * max(0.0, sg * kn) ** 1.4
        r = L['rest_toe']
        f['feet']['f' + s] = dict(pos=(r[0], r[1] + up, r[2] + up * 0.4), delta=rest_delta(L) - 45 * up, toe=-14 * up, scap=0.0)
    f['ears'] = (rad(12), rad(12))
    f['eyes'] = 0.0068 + 0.0008 * br
    return f


def purr_squint_sit(rig, p):
    f = sit_frame(rig, knead=math.sin(TAU * 2 * p), breath=math.sin(TAU * p))
    n = f['neck']
    f['neck'] = [n[0], (n[1][0] + rad(4), 0, rad(2) * math.sin(TAU * p)), (n[2][0] + rad(8), 0, rad(4) * math.sin(TAU * p - 0.6))]
    f['ears'] = (rad(12), rad(12))
    f['eyes'] = 0.0068 + 0.0008 * math.sin(TAU * p)
    return f


# ───────────────────────── flop ─────────────────────────

FLOP_ROLL = rad(-42)  # from flat on its back towards lying on its right side, belly to the left


def flop(g, src, t0, t1, dur, roll, loop):
    """a stretch of roll_on_back with the whole body rolled a further `roll(t)` about its length
    and put back down on the ground"""
    sk = RS.Skinner(g)
    hi = g.idx['hips']; pr = g.parent[hi]
    WRr, WPr = g.fk()
    N = int(round(dur * FPS))
    times = np.array([k / FPS for k in range(N + 1)])
    rows = []
    for k in range(N + 1):
        t = t0 + (t1 - t0) * (0 if (loop and k == N) else k / N)
        R, T = g.sample(src, t)
        P0, WR, WP = sk.pose(R, T)
        lo = P0[:, 1].min()
        a = roll(t)
        R[hi] = qnorm(qmul(qinv(WR[pr]), qmul(qaxis(Z, a), WR[hi])))
        P1, _, _ = sk.pose(R, T)
        T[hi] = T[hi] + qrot(qinv(WR[pr]), np.array([0, lo - P1[:, 1].min(), 0]))
        rows.append((R, T))
    ch = {}
    for (nm, path) in src:
        i = g.idx[nm]
        v = np.array([(r[0] if path == 'rotation' else r[1])[i] for r in rows])
        if path == 'rotation':
            for k in range(1, len(v)):
                if np.dot(v[k], v[k - 1]) < 0: v[k] = -v[k]
        ch[(nm, path)] = (times, v)
    return ch, N


def build(g, go, rig, clips, E, info):
    out = {}
    meta = lambda T, N, loop, fps=FPS, **kw: dict(duration=round(T, 4), frames=N, fps=fps, loop=loop, **kw)
    # walk
    P = walk_params(rig)
    times, ch, over, T, N = AG.bake(rig, AG.trot, P)
    out['walk'] = ({k: (np.array(times), v) for k, v in ch.items()},
                   meta(T, N, True, AG.FPS, stride_m=round(P['speed'] * T, 4), speed_mps=P['speed'], max_ik_overreach_mm=round(over * 1000, 1),
                        footfalls={k: P['td'][k] for k in ('hL', 'hR', 'fL', 'fR')}))
    # turns
    for nm, P, deg in (('turn_left', TURN, 180), ('turn_left_90', TURN90, 90)):
        ch, over, N = bake(rig, lambda u: turn_frame(rig, u, P), P['T'], False)
        out[nm] = (ch, meta(P['T'], N, False, root_yaw_deg=float(deg), max_ik_overreach_mm=round(over * 1000, 1)))
        ch, over, N = bake(rig, lambda u: mirror(turn_frame(rig, u, P)), P['T'], False)
        out[nm.replace('left', 'right')] = (ch, meta(P['T'], N, False, root_yaw_deg=-float(deg), max_ik_overreach_mm=round(over * 1000, 1)))
    # the sit
    sit, over = resit(rig, clips)
    out.update(sit)
    print(f"   sit pose: overreach {over * 1000:.1f} mm")
    # petting
    for nm, fn, T in (('lean_rub', lambda p: lean_rub(rig, p), 2.4), ('lean_rub_r', lambda p: mirror(lean_rub(rig, p)), 2.4),
                      ('arch_back', lambda p: arch_back(rig, p), 2.0), ('purr_squint', lambda p: purr_squint(rig, p), 2.6667),
                      ('purr_squint_sit', lambda p: purr_squint_sit(rig, p), 2.6667)):
        ch, over, N = bake(rig, fn, T, True)
        out[nm] = (ch, meta(N / FPS, N, True, max_ik_overreach_mm=round(over * 1000, 1)))
    src = clips['roll_on_back']
    ch, N = flop(g, src, 0.0, 1.75, 1.5, lambda t: FLOP_ROLL * smooth((t - 0.95) / 0.5), False)
    out['flop_side'] = (ch, meta(1.5, N, False))
    ch, N = flop(g, src, 1.75, 2.75, 2.0, lambda t: FLOP_ROLL, True)
    out['flop_idle'] = (ch, meta(2.0, N, True))
    for k, (c, m) in out.items():
        if 'max_ik_overreach_mm' in m: print(f"   {k}: {m['duration']}s overreach {m['max_ik_overreach_mm']} mm" + (f" speed {m['speed_mps']}" if 'speed_mps' in m else ''))
    return out


def carry_point(g, go, E, p, bone, old_clip, new_clip, t):
    """a point given in model space for the OLD model at clip time t, riding `bone`: where it is on the new model"""
    i = go.idx[bone]
    WR0, WP0 = go.fk()
    R, T = go.sample(old_clip, t); WR, WP = go.fk(R, T)
    rest = WP0[i] + qrot(qmul(WR0[i], qinv(WR[i])), np.array(p, float) - WP[i])
    rest2 = E[bone](rest)
    WR0n, WP0n = g.fk()
    Rn, Tn = g.sample(new_clip, t); WRn, WPn = g.fk(Rn, Tn)
    return WPn[i] + qrot(qmul(WRn[i], qinv(WR0n[i])), rest2 - WP0n[i])


def metadata(g, go, clips, go_clips, info_of, E):
    def upd(clip, key, bone, t):
        i = info_of[clip]
        if key not in i: return
        old = i[key]
        if bone == 'paw':  # whichever front paw is nearer the point
            R, T = go.sample(go_clips[clip], t); WP = go.fk(R, T)[1]
            bone = min(('toes_f.L', 'toes_f.R'), key=lambda b: np.linalg.norm(WP[go.idx[b]] - np.array(old)))
        new = carry_point(g, go, E, old, bone, go_clips[clip], clips[clip], t)
        i[key] = [round(float(x), 4) for x in new]
        print(f"   {clip}.{key}: {old} -> {i[key]}  (rides {bone})")
    first = lambda v: v[0] if isinstance(v, list) else v
    upd('held_scruff', 'scruff_gltf', 'neck1', 0.0)
    upd('eat', 'mouth_pos_gltf', 'jaw', info_of['eat']['events']['bite'])
    upd('bat_ball', 'ball_pos_gltf', 'paw', first(info_of['bat_ball']['events']['hit']))
