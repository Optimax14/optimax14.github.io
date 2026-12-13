"""Build client/public/cat/cat.glb + clips.json from the ORIGINAL export (the pre-reshape file with
its 35 Blender-authored clips), entirely with numpy:

    python3 scripts/cat/build_cat.py ORIG.glb ORIG_clips.json OUT.glb OUT_clips.json [--preview DIR] [--only a,b]

  1. reshape.py      mesh + rest skeleton -> cat proportions; texture touched up (paint.py)
  2. reshape.retarget  every original clip carried over to the new proportions
  3. author_gaits.py / author_more.py   clips authored here replace or join them
  4. every channel is thinned to the keys it needs and stored as normalised int16 quaternions
"""
import json, sys, os, math
import numpy as np
from glbrig import Glb, qnorm
import reshape as RS
import author_gaits as AG

ROT_TOL = 0.0012   # quaternion component error allowed when dropping keys (about 0.14 degrees)
POS_TOL = 0.00025  # metres


def thin(ts, vs, tol, rot):
    """drop keys a linear interpolation of their neighbours already gives"""
    n = len(ts)
    if n <= 2: return ts, vs
    vs = np.array(vs, float)
    if rot:
        for k in range(1, n):
            if np.dot(vs[k], vs[k - 1]) < 0: vs[k] = -vs[k]
    if np.abs(vs - vs[0]).max() < tol * 0.5:
        return ts[[0, n - 1]], vs[[0, n - 1]]
    keep = [0]
    a = 0
    while a < n - 1:
        b = a + 1
        # grow the span while every skipped key stays within tol
        while b + 1 < n:
            c = b + 1
            u = ((ts[a + 1:c] - ts[a]) / (ts[c] - ts[a]))[:, None]
            est = vs[a] + (vs[c] - vs[a]) * u
            if rot: est = est / np.linalg.norm(est, axis=1, keepdims=True)
            if np.abs(est - vs[a + 1:c]).max() > tol: break
            b = c
        keep.append(b)
        a = b
    return ts[keep], vs[keep]


def thin_clip(g, chans):
    """thin every channel; a channel that only ever holds the bone's rest value is dropped (the
    mixer leaves an untracked bone at rest), except on the hips so every clip has a duration"""
    out = {}
    for (nm, path), (ts, vs) in chans.items():
        rot = path == 'rotation'
        ts2, vs2 = thin(np.asarray(ts, float), vs, ROT_TOL if rot else POS_TOL, rot)
        if len(ts2) == 2 and nm != 'hips' and path != 'scale':
            rest = g.rest_r[g.idx[nm]] if rot else g.rest_t[g.idx[nm]]
            d = min(np.abs(vs2 - rest).max(), np.abs(vs2 + rest).max()) if rot else np.abs(vs2 - rest).max()
            if d < (ROT_TOL if rot else POS_TOL): continue
        out[(nm, path)] = (ts2, vs2)
    return out


def clip_bytes(chans):
    times = {np.asarray(ts, np.float32).tobytes() for ts, _ in chans.values()}
    return sum(len(t) for t in times) + sum(len(ts) * (8 if k[1] == 'rotation' else 12) for k, (ts, _) in chans.items()) + 290 * len(chans)  # ~290 bytes of JSON per channel


def stance_speed(g, chans, dur, toes=('toes_h.L', 'toes_f.L')):
    """ground speed a locomotion clip's planted paws imply (median backward speed of a paw while it is down)"""
    M = 120
    v = []
    for t in toes:
        i = g.idx[t]
        pos = []
        for k in range(M + 1):
            R, T = g.sample(chans, dur * k / M); pos.append(g.fk(R, T)[1][i])
        pos = np.array(pos)
        down = pos[:-1, 1] < pos[:, 1].min() + 0.004
        vz = -np.diff(pos[:, 2]) / (dur / M)
        if down.any(): v.append(np.median(vz[down]))
    return float(np.mean(v))


def main():
    src, sidecar, dst, dst_side = sys.argv[1:5]
    prev = sys.argv[sys.argv.index('--preview') + 1] if '--preview' in sys.argv else None
    go = Glb(src)
    g = Glb(src)
    side = json.load(open(sidecar))
    info_of = {c['name']: c for c in side['clips']}
    E, info, old_t, _ = RS.reshape(g)
    import fatten
    fat = fatten.fatten(g, **RS.LOOK['fat'])
    print('fatter mid-section: width %.4f -> %.4f m, depth %.4f -> %.4f m' % (fat['before']['width'], fat['after']['width'], fat['before']['depth'], fat['after']['depth']))
    print(f"reshaped: length {info['old_length']:.3f} -> {info['length']:.3f} m, legs x{info['leg_h']:.2f} hind / x{info['leg_f']:.2f} fore, trunk {info['drop'] * 1000:.0f} mm lower")
    clips = RS.retarget(go, g, E, old_t, log=lambda s: None)
    rig = AG.Rig(g)
    import author_more as AM
    made = {}
    for name, (fn, P) in AG.CLIPS.items():
        times, ch, over, T, N = AG.bake(rig, fn, P)
        clips[name] = {k: (np.array(times), v) for k, v in ch.items()}
        made[name] = dict(duration=round(T, 4), frames=N, fps=AG.FPS, loop=True, stride_m=round(P['speed'] * T, 4), speed_mps=P['speed'],
                          max_ik_overreach_mm=round(over * 1000, 1), footfalls={k: P['td'][k] for k in ('hL', 'hR', 'fL', 'fR')})
    for name, (chans, meta) in AM.build(g, go, rig, clips, E, info).items():
        clips[name] = chans
        if meta: made[name] = meta
    total = 0
    order = [c['name'] for c in side['clips']] + [n for n in made if n not in info_of]
    report = []
    for name in order:
        ch = thin_clip(g, clips[name])
        g.set_clip(name, None, ch)
        b = clip_bytes(ch); total += b
        dur = max(float(ts[-1]) for ts, _ in ch.values())
        report.append((name, dur, b))
        if name not in info_of:
            info_of[name] = {'name': name}
            side['clips'].append(info_of[name])
        if name in made: info_of[name].update(made[name])
        info_of[name].setdefault('duration', round(dur, 4))
    # the gaits carried over from the original: what their planted paws now say the ground speed is
    for name in ('stalk',):
        if name in made: continue
        i = info_of[name]
        v = stance_speed(g, clips[name], i['duration'])
        i.update(speed_mps=round(v, 4), stride_m=round(v * i['duration'], 4))
    AM.metadata(g, go, clips, go_clips={c['name']: go.clip(c['name']) for c in side['clips'] if c['name'] in ('held_scruff', 'eat', 'bat_ball')}, info_of=info_of, E=E)
    import paint
    # fluff after every clip is in (it only moves skin; the clips were seated on the smooth body)
    import fluff, coat
    fl = fluff.fluff(g, **RS.LOOK['fluff'])
    print('fluff: tail radius %.4f -> %.4f m' % fl['tail_radius'])
    coat.coat(g)  # the gray coat first, then the face details on top of it
    paint.paint(g, info)
    # animation list in the sidecar's order
    g.j['animations'].sort(key=lambda a: order.index(a['name']))
    g.j['asset']['generator'] = 'Khronos glTF Blender I/O v4.5.51 + scripts/cat/build_cat.py'
    g.compact()
    M = RS.mesh(g)
    # the site draws the cat so that `nominal_length_m` spans one "body length": chosen so the BODY
    # (nose to the root of the tail) is as big on screen as the original model's was, tail or no tail
    Mo = RS.mesh(go)
    rump = lambda G: G.fk()[1][G.idx['tail1']][2]
    body_o, body_n = Mo['P'][:, 2].max() - rump(go), M['P'][:, 2].max() - rump(g)
    side['nominal_length_m'] = round(float(info['old_length'] * body_n / body_o), 4)
    print(f"body (nose to tail root) {body_o:.3f} -> {body_n:.3f} m; nominal length {side['nominal_length_m']} m (whole cat {info['length']:.3f} m)")
    side.update(bytes=g.save(dst), body_length_m=round(info['length'], 4), shoulder_height_m=round(float(rig.scap_y), 4), origin='ground level, roughly under the middle of the trunk')
    json.dump(side, open(dst_side, 'w'), indent=1)
    print(f"{len(order)} clips, {total / 1024:.0f} KB of animation (keys + JSON); file {side['bytes']} bytes ({(1500000 - side['bytes']) / 1024:.0f} KB under the 1.5 MB limit)")
    for name, dur, b in sorted(report, key=lambda r: -r[2])[:8]: print(f"   {name:14s} {dur:5.2f}s {b / 1024:6.1f} KB")
    print(f"   mean {total / len(order) / 1024:.1f} KB per clip, {total / sum(r[1] for r in report) / 1024:.1f} KB per second")
    for name in made:
        m = made[name]
        if 'speed_mps' in m or 'max_ik_overreach_mm' in m:
            print(f"   {name}: {m.get('duration')}s speed {m.get('speed_mps')} overreach {m.get('max_ik_overreach_mm')} mm")
    if prev:
        os.makedirs(prev, exist_ok=True)
        for name in made: AG.preview(g, name, info_of[name]['duration'], os.path.join(prev, name + '.png'))


if __name__ == '__main__':
    main()
