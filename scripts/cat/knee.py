"""How far the knees / elbows rise above their own hip / shoulder joint (a knee above the back
line shows as a bump on the silhouette)."""
import sys, numpy as np
from glbrig import Glb
import author_gaits as A
g = Glb(sys.argv[1]); rig = A.Rig(g)
for name in sys.argv[2:]:
    fn, P = A.CLIPS[name]; N = int(round(P['T'] * A.FPS)); P = dict(P, T=N / A.FPS)
    worst = {}
    for k in range(N):
        R, T, over, WP = rig.solve(fn(rig, k / N, P))
        for a, b in (('tibia.L', 'femur.L'), ('tibia.R', 'femur.R'), ('radius.L', 'humerus.L'), ('radius.R', 'humerus.R')):
            d = (WP[g.idx[a]][1] - WP[g.idx[b]][1]) * 1000
            if d > worst.get(a, (-99, 0))[0]: worst[a] = (round(d, 1), round(k / N, 2))
    print(name, worst)
