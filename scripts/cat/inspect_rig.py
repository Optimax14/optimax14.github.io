"""Print the rest pose and the foot paths of a clip (world space: +Y up, +Z forward, metres)."""
import sys, numpy as np
from glbrig import Glb
g = Glb(sys.argv[1]); np.set_printoptions(precision=3, suppress=True)
WR, WP = g.fk()
if len(sys.argv) < 3:
    for i in g.order:
        if i in g.parent:
            p = g.parent[i]; print(f"{g.names[i]:10s} pos {WP[i]}  len-from-parent {np.linalg.norm(WP[i]-WP[p]):.4f}")
for name in sys.argv[2:]:
    c = g.clip(name); dur = max(ts[-1] for ts, _ in c.values())
    print(name, dur, sorted(k for k in c if k[1] == 'translation'))
    N = 24
    for k in range(N + 1):
        t = dur * k / N
        R, T = g.sample(c, t); WR, WP = g.fk(R, T)
        s = f"{t:.3f} hips {WP[g.idx['hips']][1:]} chest {WP[g.idx['chest']][1:]} head {WP[g.idx['head']][1:]}"
        for f in ('toes_h.L', 'toes_h.R', 'toes_f.L', 'toes_f.R'):
            s += f" {f[5:]} {WP[g.idx[f]][1:]}"
        print(s)
