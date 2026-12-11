"""Bake the ARMoR URDF (SO-101 arm on a three-wheel omni base) into one small
binary the site's ASCII renderer can load.

    python scripts/armor-mesh.py ~/Projects/ARMoR-src/the_robot/the_robot_final.urdf \
        client/public/models/armor.bin

Needs: numpy, trimesh, fast-simplification.

Format (little endian):
  header  b"ARM1", u32 json_len, json (utf-8), pad to 4
  then for each part, in json order: f32 verts[nv*3] (link frame, metres), u16 faces[nf*3], pad to 4
The json holds links (parent joint: name, type, xyz, rpy, axis, lower, upper) and parts
(link, material, nv, nf).
"""

import json
import math
import struct
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import fast_simplification
import numpy as np
import trimesh

urdf_path = Path(sys.argv[1]).expanduser()
out_path = Path(sys.argv[2])
root = ET.parse(urdf_path).getroot()


def rpy_matrix(r, p, y):
    cr, sr, cp, sp, cy, sy = math.cos(r), math.sin(r), math.cos(p), math.sin(p), math.cos(y), math.sin(y)
    return np.array(
        [
            [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr],
            [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr],
            [-sp, cp * sr, cp * cr],
        ]
    )


def origin(el):
    o = el.find("origin") if el is not None else None
    xyz = [float(v) for v in (o.get("xyz", "0 0 0") if o is not None else "0 0 0").split()]
    rpy = [float(v) for v in (o.get("rpy", "0 0 0") if o is not None else "0 0 0").split()]
    return xyz, rpy


def material_for(mesh_name: str) -> str:
    n = mesh_name.lower()
    if "servo" in n:
        return "servo"
    if "roller" in n:
        return "roller"
    if "main_wheel" in n:
        return "wheel"
    if "screw" in n or "nut" in n or "insert" in n or "weight" in n:
        return "metal"
    if n in ("base", "top", "base_part"):
        return "deck"
    if "jaw" in n:
        return "jaw"
    return "arm"  # printed SO-101 parts


# triangle budget per mesh file (each roller appears 24 times, so keep it tiny)
BUDGET = {"roller": 60, "main_wheel": 1400, "base_part": 600, "top": 200, "screw_2in": 40, "nut": 30, "weight_2_0": 12,
          "high_strength_free_spinning_gear_insert__276_3881": 40}
DEFAULT_BUDGET = 1300

cache = {}


def cluster(v, f, cell):
    key = np.floor(v / cell).astype(np.int64)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    nv = np.zeros((len(uniq), 3))
    np.add.at(nv, inv, v)
    nv /= np.bincount(inv, minlength=len(uniq))[:, None]
    nf = inv[f]
    ok = (nf[:, 0] != nf[:, 1]) & (nf[:, 1] != nf[:, 2]) & (nf[:, 0] != nf[:, 2])
    nf = np.unique(np.sort(nf[ok], axis=1), axis=0, return_index=True)[1]
    nf = inv[f][ok][np.sort(nf)]
    return nv, nf


def load(mesh_file: str):
    name = Path(mesh_file).stem
    if name in cache:
        return cache[name]
    path = urdf_path.parent / mesh_file.replace("package://", "")
    m = trimesh.load_mesh(path, process=True)
    target = BUDGET.get(name, DEFAULT_BUDGET)
    v, f = np.asarray(m.vertices, dtype=np.float64), np.asarray(m.faces, dtype=np.int64)
    if len(f) > target:
        v, f = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), target_reduction=1 - target / len(f), agg=8)
        v, f = np.asarray(v, np.float64), np.asarray(f, np.int64)
    # CAD meshes often refuse to simplify further; cluster vertices on a grid until under budget
    cell = 0.0012
    while len(f) > target * 1.15:
        v, f = cluster(v, f, cell)
        cell *= 1.25
    cache[name] = (v, f)
    return cache[name]


links = []
parts = []
blobs = []
joint_of = {j.find("child").get("link"): j for j in root.findall("joint")}

for link in root.findall("link"):
    name = link.get("name")
    j = joint_of.get(name)
    entry = {"name": name, "parent": None}
    if j is not None:
        xyz, rpy = origin(j)
        lim = j.find("limit")
        entry.update(
            parent=j.find("parent").get("link"),
            joint=j.get("name"),
            type=j.get("type"),
            xyz=xyz,
            rpy=rpy,
            axis=[float(v) for v in (j.find("axis").get("xyz") if j.find("axis") is not None else "0 0 1").split()],
            lower=float(lim.get("lower", 0)) if lim is not None else 0,
            upper=float(lim.get("upper", 0)) if lim is not None else 0,
        )
    links.append(entry)
    # merge visuals per (link, material)
    groups = {}
    for vis in link.findall("visual"):
        mesh = vis.find("geometry/mesh")
        if mesh is None:
            continue
        v, f = load(mesh.get("filename"))
        xyz, rpy = origin(vis)
        R = rpy_matrix(*rpy)
        scale = [float(s) for s in mesh.get("scale", "1 1 1").split()]
        vw = (v * scale) @ R.T + np.array(xyz)
        mat = material_for(Path(mesh.get("filename")).stem)
        gv, gf = groups.setdefault(mat, ([], []))
        offset = sum(len(a) for a in gv)
        gv.append(vw)
        gf.append(f + offset)
    for mat, (gv, gf) in groups.items():
        V = np.concatenate(gv).astype("<f4")
        F = np.concatenate(gf)
        assert F.max() < 65536
        parts.append({"link": name, "material": mat, "nv": len(V), "nf": len(F)})
        blobs.append(V.tobytes() + F.astype("<u2").tobytes())

meta = json.dumps({"links": links, "parts": parts}, separators=(",", ":")).encode()
pad = lambda b: b + b"\0" * (-len(b) % 4)
out = b"ARM1" + struct.pack("<I", len(meta)) + pad(meta) + b"".join(pad(b) for b in blobs)
out_path.parent.mkdir(parents=True, exist_ok=True)
out_path.write_bytes(out)
tris = sum(p["nf"] for p in parts)
print(f"{len(links)} links, {len(parts)} parts, {tris} triangles, {len(out)/1024:.0f} KiB -> {out_path}")


# ───────── optional: take the base, wheels and rollers from the site's armor.stl ─────────
# python scripts/armor-mesh.py URDF OUT.bin --base-stl armor.stl
# The STL is the real robot (current shell and omni wheels) in one piece. Its parts are
# split into connected components, registered to the URDF frame by the three wheel
# centres, and turned into links: base (static), wheels and rollers (spinning joints).
# The SO-101 arm (rotation_pitch and below) stays articulated from the URDF.
if "--base-stl" in sys.argv:
    from itertools import permutations

    stl = trimesh.load_mesh(Path(sys.argv[sys.argv.index("--base-stl") + 1]).expanduser())
    comps = stl.split(only_watertight=False)
    TOP_Z = 0.0785  # top of the deck plate in the STL frame: anything above is the arm

    # zero-pose FK of the URDF
    def T4(xyz, rpy):
        M = np.eye(4)
        M[:3, :3] = rpy_matrix(*rpy)
        M[:3, 3] = xyz
        return M

    by_name = {l["name"]: l for l in links}
    world = {}

    def X(n):
        if n not in world:
            l = by_name[n]
            world[n] = np.eye(4) if not l["parent"] else X(l["parent"]) @ T4(l["xyz"], l["rpy"])
        return world[n]

    # URDF wheel centres: centroid of each main_wheel link's wheel mesh
    off = 0
    urdf_wheels = []
    for p, blob in zip(parts, blobs):
        if p["material"] == "wheel":
            V = np.frombuffer(blob[: p["nv"] * 12], "<f4").reshape(-1, 3).astype(np.float64)
            M = X(p["link"])
            urdf_wheels.append((V @ M[:3, :3].T + M[:3, 3]).mean(0))
    urdf_wheels = np.array(urdf_wheels)
    big = sorted(comps, key=lambda c: -len(c.faces))
    stl_wheels = big[:3]
    sw = np.array([c.vertices.mean(0) for c in stl_wheels])

    def kabsch(A, B):  # R, t with R A + t ≈ B
        ca, cb = A.mean(0), B.mean(0)
        H = (A - ca).T @ (B - cb)
        U, _, Vt = np.linalg.svd(H)
        D = np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ U.T))])
        R = Vt.T @ D @ U.T
        return R, cb - R @ ca

    best = None
    for perm in permutations(range(3)):
        R, t = kabsch(sw, urdf_wheels[list(perm)])
        err = np.linalg.norm((sw @ R.T + t) - urdf_wheels[list(perm)], axis=1).max()
        if best is None or err < best[0]:
            best = (err, R, t)
    err, R, t = best
    print(f"registered STL to URDF by wheel centres, max error {err*1000:.1f} mm")
    to_urdf = lambda V: V @ R.T + t

    arm_links = set()
    def collect(n):
        arm_links.add(n)
        for l in links:
            if l["parent"] == n:
                collect(l["name"])
    collect("rotation_pitch")

    new_links = [{"name": "base_part", "parent": None}] + [l for l in links if l["name"] in arm_links]
    new_parts, new_blobs = [], []
    for p, blob in zip(parts, blobs):
        if p["link"] in arm_links:
            new_parts.append(p)
            new_blobs.append(blob)

    def simplify(v, f, target):
        v, f = np.asarray(v, np.float64), np.asarray(f, np.int64)
        if len(f) > target:
            v2, f2 = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), target_reduction=1 - target / len(f), agg=8)
            v, f = np.asarray(v2, np.float64), np.asarray(f2, np.int64)
        cell = 0.0008
        while len(f) > target * 1.2:
            v, f = cluster(v, f, cell)
            cell *= 1.25
        return v, f

    def add(link, material, v, f):
        V = np.asarray(v, "<f4")
        new_parts.append({"link": link, "material": material, "nv": len(V), "nf": len(f)})
        new_blobs.append(V.tobytes() + np.asarray(f).astype("<u2").tobytes())

    wheel_frames = []
    static = {}
    for c in comps:
        cz = c.vertices.mean(0)[2]
        if cz > TOP_Z and c is not None and not any(c is w for w in stl_wheels):
            continue  # the arm, as posed in the STL
        is_wheel = any(c is w for w in stl_wheels)
        V = to_urdf(np.asarray(c.vertices))
        ext = np.sort(c.extents)
        if is_wheel:
            k = len(wheel_frames)
            centre = V.mean(0)
            # axis: smallest principal direction
            _, _, vt = np.linalg.svd(V - centre, full_matrices=False)
            axis = vt[2]
            v, f = simplify(V - centre, c.faces, 1200)
            name = f"wheel_{k}"
            new_links.append({"name": name, "parent": "base_part", "joint": name + "_joint", "type": "continuous",
                              "xyz": centre.tolist(), "rpy": [0, 0, 0], "axis": axis.tolist(), "lower": 0, "upper": 0})
            add(name, "wheel", v, f)
            wheel_frames.append((name, centre, axis))
            continue
        static.setdefault("c", []).append((c, V))

    # rollers: small barrel components sitting on a wheel's rim
    rollers = 0
    for c, V in static.pop("c"):
        centre = V.mean(0)
        near = min(wheel_frames, key=lambda w: np.linalg.norm(centre - w[1]))
        d = np.linalg.norm(centre - near[1])
        ext = np.sort(c.extents)
        if 0.025 < d < 0.06 and ext[-1] < 0.025 and len(c.faces) > 300:
            name, wc, wa = near
            radial = centre - wc
            tangent = np.cross(wa, radial)
            tangent /= np.linalg.norm(tangent)
            v, f = simplify(V - centre, c.faces, 50)
            rn = f"{name}_roller_{rollers}"
            rollers += 1
            new_links.append({"name": rn, "parent": name, "joint": rn + "_joint", "type": "continuous",
                              "xyz": (centre - wc).tolist(), "rpy": [0, 0, 0], "axis": tangent.tolist(), "lower": 0, "upper": 0})
            add(rn, "roller", v, f)
            continue
        if ext[-1] < 0.012:
            continue  # screws, nuts, pins: below what a character can show
        if ext[-1] > 0.3:
            mat, budget = "shell", 2400
        elif ext[-1] > 0.2 and ext[0] < 0.008:
            mat, budget = "deck", 500
        elif len(c.faces) == 8238:
            mat, budget = "servo", 300
        else:
            mat, budget = "inner", 600
        v, f = simplify(V, c.faces, budget)
        add("base_part", mat, v, f)
    print(f"base from STL: {len(wheel_frames)} wheels, {rollers} rollers")

    links, parts, blobs = new_links, new_parts, new_blobs
    meta = json.dumps({"links": links, "parts": parts}, separators=(",", ":")).encode()
    out = b"ARM1" + struct.pack("<I", len(meta)) + pad(meta) + b"".join(pad(b) for b in blobs)
    out_path.write_bytes(out)
    print(f"{len(links)} links, {len(parts)} parts, {sum(p['nf'] for p in parts)} triangles, {len(out)/1024:.0f} KiB -> {out_path}")
