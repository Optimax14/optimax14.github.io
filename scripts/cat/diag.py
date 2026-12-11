"""Per-leg diagnostics for an authored gait: IK overreach and stance error by phase."""
import sys, numpy as np
from glbrig import Glb
import author_gaits as A
g = Glb(sys.argv[1]); rig = A.Rig(g)
for name in sys.argv[2:]:
    fn, P = A.CLIPS[name]; N = int(round(P['T'] * A.FPS)); P = dict(P, T=N / A.FPS)
    print(name)
    for k in range(N):
        p = k / N; f = fn(rig, p, P)
        WR = [None] * len(g.names); s = f"{p:.3f} hipY {f['hips'][1]:.3f} hipZ {f['hips'][2]:.3f} pitch {np.degrees([a[0] for a in f['spine']]).round(0)}"
        R, T, over, WP = rig.solve(f)
        for key, L in rig.legs.items():
            e = np.linalg.norm(WP[g.idx[L['bones'][-1]]] - np.array(f['feet'][key]['pos'])) * 1000
            st = ((p - P['td'][key]) % 1) < P['duty'][key[0]]
            s += f" {key}{'*' if st else ' '}{e:5.1f}"
        s += f"  sh {WP[g.idx['scapula.L']][1:].round(3)} hip {WP[g.idx['femur.L']][1:].round(3)} head {WP[g.idx['head']][1:].round(3)}"
        print(s)
