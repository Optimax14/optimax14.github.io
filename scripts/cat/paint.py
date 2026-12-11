"""Touch up the coat texture so the face survives being turned into glyphs at desk scale: big
dark eyes, a dark rim round them, a pale muzzle and cheek pads, pale ear linings against dark ear
backs. Regions are chosen in 3D (on the reshaped mesh) and painted through the UV map."""
import io
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import reshape as RS


def _splat(img, UV, tris, w, colour, strength=1.0):
    """blend `colour` into img where the per-vertex weight w is > 0 (weights interpolated over each UV triangle)"""
    H, W = img.shape[:2]
    col = np.array(colour, float)
    kmap = np.zeros((H, W))
    for t in tris:
        ww = w[t]
        if ww.max() <= 0.01: continue
        p = UV[t] * [W, H]
        x0, y0 = np.floor(p.min(0)).astype(int) - 1; x1, y1 = np.ceil(p.max(0)).astype(int) + 1
        x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, W - 1), min(y1, H - 1)
        if x1 < x0 or y1 < y0 or (x1 - x0) * (y1 - y0) > 200000: continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        d = (p[1, 1] - p[2, 1]) * (p[0, 0] - p[2, 0]) + (p[2, 0] - p[1, 0]) * (p[0, 1] - p[2, 1])
        if abs(d) < 1e-9: continue
        a = ((p[1, 1] - p[2, 1]) * (xs - p[2, 0]) + (p[2, 0] - p[1, 0]) * (ys - p[2, 1])) / d
        b = ((p[2, 1] - p[0, 1]) * (xs - p[2, 0]) + (p[0, 0] - p[2, 0]) * (ys - p[2, 1])) / d
        c = 1 - a - b
        e = -0.08  # bleed a little past the edges so seams do not show
        m = (a >= e) & (b >= e) & (c >= e)
        k = np.clip(a * ww[0] + b * ww[1] + c * ww[2], 0, 1) * strength
        sub = kmap[y0:y1 + 1, x0:x1 + 1]
        sub[:] = np.maximum(sub, np.where(m, k, 0))  # one coat, however many triangles cover a texel
    k = kmap[..., None]
    img[:] = img * (1 - k) + col * k


def paint(g, info):
    j = g.j
    bv = j['bufferViews'][j['images'][0]['bufferView']]
    im = Image.open(io.BytesIO(bytes(g.bin[bv['byteOffset']:bv['byteOffset'] + bv['byteLength']]))).convert('RGB')
    img = np.asarray(im).astype(float)
    M = RS.mesh(g)
    P, UV, tris = M['P'], M['UV'], M['I']
    names = np.array(M['joints'])
    dom = names[M['J'][np.arange(len(P)), M['W'].argmax(1)]]
    head = np.isin(dom, ['head', 'jaw'])
    eyes = dom == 'eyes'
    ec = np.array(info['eye_centres'])
    er = float(np.abs(P[eyes & (P[:, 0] > 0)] - ec[0])[:, :2].max())  # eye radius
    # pale muzzle and cheek pads, under and between the eyes
    mz = np.array([0, ec[0][1] - er * 1.9, ec[0][2] + 0.004])
    d = (P - mz) / np.array([er * 2.7, er * 1.5, er * 3.0])
    _splat(img, UV, tris, np.where(head, np.exp(-(d ** 2).sum(1) * 1.2) * 1.25, 0), (243, 235, 220), 0.9)
    # a dark rim round each eye (kohl): makes the dark eye area bigger than the eyeball
    w = np.zeros(len(P))
    for c in ec:
        r = np.linalg.norm((P - c) * [1, 1, 0.6], axis=1) / er
        w = np.maximum(w, np.exp(-((r - 1.05) / 0.36) ** 2))
    _splat(img, UV, tris, np.where(head, w, 0), (30, 22, 18), 0.92)
    # ears: dark backs, pale linings (the lining faces forward)
    ear = np.isin(dom, ['ear.L', 'ear.R'])
    N = M['N']
    _splat(img, UV, tris, np.where(ear & (N[:, 2] < 0.1), 0.55, 0), (70, 54, 44), 1.0)
    _splat(img, UV, tris, np.where(ear & (N[:, 2] > 0.35), 0.6, 0), (246, 214, 205), 1.0)
    out = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    # the eyes themselves: wide dark pupils in a thin bright ring, one glint
    dr = ImageDraw.Draw(out)
    W, H = out.size
    for sg in (1, -1):
        m = eyes & (np.sign(P[:, 0]) == sg)
        uv = UV[m] * [W, H]
        (x0, y0), (x1, y1) = uv.min(0), uv.max(0)
        cx, cy, rx, ry = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2
        dr.ellipse([cx - rx * 1.3, cy - ry * 1.3, cx + rx * 1.3, cy + ry * 1.3], fill=(16, 13, 10))
        dr.ellipse([cx - rx * 0.88, cy - ry * 0.88, cx + rx * 0.88, cy + ry * 0.88], fill=(70, 84, 24))
        dr.ellipse([cx - rx * 0.78, cy - ry * 0.8, cx + rx * 0.78, cy + ry * 0.8], fill=(6, 6, 6))
        dr.ellipse([cx - rx * 0.42, cy - ry * 0.46, cx - rx * 0.26, cy - ry * 0.3], fill=(225, 225, 215))
    buf = io.BytesIO()
    out.save(buf, 'JPEG', quality=88, optimize=True)
    data = buf.getvalue()
    while len(g.bin) % 4: g.bin.append(0)
    j['bufferViews'].append({'buffer': 0, 'byteOffset': len(g.bin), 'byteLength': len(data)})
    g.bin += data
    j['images'][0]['bufferView'] = len(j['bufferViews']) - 1
    return out
