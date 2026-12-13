"""Recolour the coat: a short-haired dilute calico (solid blue-gray on top, white underneath and on
the paws, a few peach-brown patches). Colours are chosen per vertex in 3D (which
way the skin faces, which bone it rides, where it is on the face), drawn into the texture through
the UV map, and multiplied by the old texture's light-and-dark so the tabby banding survives faintly.

    python3 scripts/cat/coat.py IN.glb OUT.glb
"""
import io, sys
import numpy as np
from PIL import Image, ImageFilter
from glbrig import Glb
import reshape as RS
import fluff as FL

PALETTE = dict(
    gray=(110, 117, 132),      # the whole top: head, back, sides, the outsides of the legs, the tail
    white=(244, 241, 234),     # bib, belly, chin and muzzle, mittens and socks
    tan=(196, 142, 104),       # peach-brown patches: cheek and brow, and a few on the back and flank
    nose=(150, 110, 110),
    ear_in=(226, 170, 158),    # pinkish
    stripes=0.12,              # how much of the old texture's banding is kept (faint tabby, tail rings)
    old_white=1.0,             # how far the old coat's white parts on the trunk and head go to white
    # patches on the body: centre (x, y, z) in metres (+x her left, +z forward), radius, strength
    patches=(((0.06, 0.21, -0.17), 0.042, 0.85), ((-0.03, 0.25, -0.12), 0.034, 0.75), ((0.065, 0.19, -0.03), 0.028, 0.65), ((-0.075, 0.17, -0.15), 0.03, 0.6)),
)
sm = FL.sm


def raster(UV, tris, vals, H, W, slack=-0.08):
    out = np.zeros((H, W, vals.shape[1])); cov = np.zeros((H, W), bool)
    for t in tris:
        p = UV[t] * [W, H]
        x0, y0 = np.maximum(np.floor(p.min(0)).astype(int) - 1, 0); x1, y1 = np.minimum(np.ceil(p.max(0)).astype(int) + 1, [W - 1, H - 1])
        if x1 < x0 or y1 < y0: continue
        d = (p[1, 1] - p[2, 1]) * (p[0, 0] - p[2, 0]) + (p[2, 0] - p[1, 0]) * (p[0, 1] - p[2, 1])
        if abs(d) < 1e-9: continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        a = ((p[1, 1] - p[2, 1]) * (xs - p[2, 0]) + (p[2, 0] - p[1, 0]) * (ys - p[2, 1])) / d
        b = ((p[2, 1] - p[0, 1]) * (xs - p[2, 0]) + (p[0, 0] - p[2, 0]) * (ys - p[2, 1])) / d
        c = 1 - a - b
        m = (a >= slack) & (b >= slack) & (c >= slack)
        inside = (a >= 0) & (b >= 0) & (c >= 0)
        sub, sc = out[y0:y1 + 1, x0:x1 + 1], cov[y0:y1 + 1, x0:x1 + 1]
        w = m & (inside | ~sc)  # the bleed past an edge never overwrites a texel that has its own triangle
        v = np.clip(a, 0, 1)[..., None] * vals[t[0]] + np.clip(b, 0, 1)[..., None] * vals[t[1]] + np.clip(c, 0, 1)[..., None] * vals[t[2]]
        sub[w] = v[w]; sc |= m
    return out, cov


def colours(g, M, pal):
    P, N = M['P'], M['N']
    dom, base, tw = FL.regions(g, M)
    c = lambda k: np.array(pal[k], float)
    mix = lambda col, to, w: col * (1 - w[:, None]) + c(to) * w[:, None] if isinstance(to, str) else col * (1 - w[:, None]) + to * w[:, None]
    ny = N[:, 1]
    gs = lambda centre, rad: np.exp(-(((P - centre) / rad) ** 2).sum(1))
    col = np.tile(c('gray'), (len(P), 1))
    leg = np.isin(base, FL.LEGS)
    trunk = np.isin(base, ['hips', 'spine1', 'spine2', 'spine3', 'chest'])
    tail = sm(tw / 0.5)
    # peach-brown patches on the back and flank (soft-edged, a little ragged)
    for centre, rad, k in pal['patches']:
        col = mix(col, 'tan', (1 - tail) * (1 - leg) * np.clip(gs(np.array(centre), rad) * (1.25 + 0.5 * FL.noise(P, 11, 60.0)) * k, 0, 1))
    # white underneath: the underside of the trunk only (the sides are gray right down)
    col = mix(col, 'white', trunk * sm((-ny - 0.3) / 0.35))
    # bib: the front of the chest and the underside of the neck
    col = mix(col, 'white', np.isin(base, ['chest', 'neck1', 'neck2']) * sm((N[:, 2] - 0.1) / 0.4) * sm((0.35 - ny) / 0.4))
    # (and a broad white front from the throat down between the forelegs)
    col = mix(col, 'white', ~np.isin(base, ['head', 'jaw']) * sm((P[:, 1] - 0.085) / 0.03) * np.clip(gs(np.array([0, 0.16, 0.115]), np.array([0.045, 0.085, 0.06])) * 2.2, 0, 1) * sm((N[:, 2] + 0.3) / 0.4))
    # mittens in front, socks behind (a little higher)
    hind = np.isin(base, ['femur', 'tibia', 'meta', 'toes_h'])
    col = mix(col, 'white', leg * np.where(hind, sm((0.062 - P[:, 1]) / 0.02), sm((0.045 - P[:, 1]) / 0.018)))
    # the face
    eyes = dom == 'eyes'
    head = np.isin(base, ['head', 'jaw'])
    ec = np.array([P[eyes & (P[:, 0] > 0)].mean(0), P[eyes & (P[:, 0] < 0)].mean(0)])
    er = float(np.abs(P[eyes & (P[:, 0] > 0)] - ec[0])[:, :2].max())
    mz = np.array([0, ec[0][1] - er * 1.9, ec[0][2] + 0.004])
    col = mix(col, 'white', head * np.clip(gs(mz, np.array([er * 2.6, er * 1.5, er * 3.0])) * 1.3, 0, 1))
    col = mix(col, 'white', head * sm((-ny - 0.35) / 0.4) * sm((P[:, 2] - ec[0][2] + er * 3) / (er * 2)) * 0.9)  # chin
    # a peach patch over her left brow and down that cheek; only a trace on the other side
    for sg, e, k in ((1, ec[0], 0.85), (-1, ec[1], 0.3)):
        col = mix(col, 'tan', head * k * np.clip(gs(e + [sg * er * 0.3, er * 1.7, -er * 0.3], er * 1.25) + gs(e + [sg * er * 1.9, -er * 1.3, -er * 0.8], er * 1.6), 0, 1))
    hz = P[head, 2].max()
    nose = np.array([0, P[head & (P[:, 2] > hz - 0.004)][:, 1].mean(), hz])
    col = mix(col, 'nose', head * np.clip(gs(nose, er * 0.5) * 1.4, 0, 1))
    ear = np.char.startswith(dom, 'ear')
    col = mix(col, 'gray', ear * sm((0.25 - N[:, 2]) / 0.3))
    col = mix(col, 'ear_in', ear * sm((N[:, 2] - 0.2) / 0.3))
    return col, eyes, np.maximum(leg.astype(float), tail)


def coat(g, pal=PALETTE, keep_eyes=True):
    j = g.j
    bv = j['bufferViews'][j['images'][0]['bufferView']]
    im = Image.open(io.BytesIO(bytes(g.bin[bv['byteOffset']:bv['byteOffset'] + bv['byteLength']]))).convert('RGB')
    img = np.asarray(im).astype(float)
    H, W = img.shape[:2]
    M = RS.mesh(g)
    col, eyes, leg = colours(g, M, pal)
    base, cov = raster(M['UV'], M['I'], col, H, W)
    # the old coat's banding, as light and dark about its local average
    L = img @ [0.299, 0.587, 0.114]
    Lb = np.asarray(Image.fromarray(np.clip(L, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(24))).astype(float) + 1
    det = np.clip(L / Lb, 0.5, 1.5) - 1
    new = np.clip(base * (1 + pal['stripes'] * det[..., None] * 1.6), 0, 255)
    # where the old coat was white (the artist's bib, belly, socks and muzzle) the new one is cream-gray
    mn, mx = img.min(2) / 255, img.max(2) / 255
    wm = sm((mn - 0.6) / 0.22) * sm((0.22 - (mx - mn)) / 0.12) * pal.get('old_white', 0)
    # (not on the legs or the tail: she has white paws only, and a gray tail)
    legm, _ = raster(M['UV'], M['I'], leg[:, None], H, W)
    wm *= 1 - legm[..., 0]
    new = new * (1 - wm[..., None]) + np.array(pal['white'], float) * wm[..., None]
    out = np.where(cov[..., None], new, img)
    # the gutters between the UV islands take the colour next to them (the old coat's brown would
    # bleed in along every seam when the texture is sampled small)
    done = cov.copy()
    for _ in range(10):
        acc = np.zeros_like(out); cnt = np.zeros(done.shape)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            acc += np.roll(out * done[..., None], (dy, dx), (0, 1)); cnt += np.roll(done, (dy, dx), (0, 1))
        grow = ~done & (cnt > 0)
        out[grow] = acc[grow] / cnt[grow][:, None]; done |= grow
    if keep_eyes:
        et = M['I'][eyes[M['I']].all(1)]
        _, ecov = raster(M['UV'], et, col, H, W, slack=-0.02)
        out = np.where(ecov[..., None], img, out)
    buf = io.BytesIO()
    Image.fromarray(out.astype(np.uint8)).save(buf, 'JPEG', quality=86, optimize=True)
    data = buf.getvalue()
    while len(g.bin) % 4: g.bin.append(0)
    j['bufferViews'].append({'buffer': 0, 'byteOffset': len(g.bin), 'byteLength': len(data)})
    g.bin += data
    j['images'][0]['bufferView'] = len(j['bufferViews']) - 1
    return len(data)


if __name__ == '__main__':
    g = Glb(sys.argv[1]); n = coat(g); g.compact(); print('texture', n, 'bytes; file', g.save(sys.argv[2]), 'bytes')
