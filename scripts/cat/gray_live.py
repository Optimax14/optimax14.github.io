"""The live (original-proportions) model made fatter, fluffier and gray, from the pre-fat backup:
    python3 scripts/cat/gray_live.py PRE_FAT.glb OUT.glb
Vertex positions and the texture only: bones, clips and the sidecar numbers do not change."""
import sys
from glbrig import Glb
import fatten, fluff, coat

FAT_LIVE = dict(width=1.3, depth=1.55, top=1.06, sag=0.012, front=0.1, rounds=20)
# a short, sleek coat: no ruff, pants or fringe, an ordinary thin tail; only a hair's loft
FLUFF_LIVE = dict(tail=1.12, tail_tip=0.0, loft=0.0015, ruff=0.0, bib=0.003, fringe=0.0, pants=0.0, haunch=0.0, rough=0.0)

if __name__ == '__main__':
    g = Glb(sys.argv[1])
    f = fatten.fatten(g, **FAT_LIVE)
    fl = fluff.fluff(g, **FLUFF_LIVE)
    t = coat.coat(g)
    g.compact()
    n = g.save(sys.argv[2])
    b, a = f['before'], f['after']
    print(f"mid-body width {b['width']:.4f} -> {a['width']:.4f} m ({(a['width'] / b['width'] - 1) * 100:+.0f}%), depth {b['depth']:.4f} -> {a['depth']:.4f} m ({(a['depth'] / b['depth'] - 1) * 100:+.0f}%)")
    print(f"tail radius {fl['tail_radius'][0]:.4f} -> {fl['tail_radius'][1]:.4f} m (x{fl['tail_radius'][1] / fl['tail_radius'][0]:.2f}); texture {t} bytes; file {n} bytes")
