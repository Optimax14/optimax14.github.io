"""Repack the YarnCat model without its flat albedo texture (the shader paints a tabby).

Source: "Cat" by J-Toastie, poly.pizza/m/DJ9rpAhrh3, CC-BY 3.0.
    python3 scripts/strip-cat.py cat.glb client/public/cat/cat.glb
"""
import json, struct, sys

d = open(sys.argv[1], "rb").read()
assert d[:4] == b"glTF"
jl = struct.unpack("<I", d[12:16])[0]
j = json.loads(d[20:20 + jl])
bo = 20 + jl
blob = d[bo + 8:bo + 8 + struct.unpack("<I", d[bo:bo + 4])[0]]

drop = {im["bufferView"] for im in j.get("images", []) if "bufferView" in im}
for k in ("images", "textures", "samplers"):
    j.pop(k, None)
for m in j.get("materials", []):
    m.get("pbrMetallicRoughness", {}).pop("baseColorTexture", None)
    for k in ("normalTexture", "occlusionTexture", "emissiveTexture"):
        m.pop(k, None)

remap, views, out = {}, [], bytearray()
for i, bv in enumerate(j["bufferViews"]):
    if i in drop:
        continue
    chunk = blob[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
    while len(out) % 4:
        out.append(0)
    nb = dict(bv, byteOffset=len(out))
    out += chunk
    remap[i] = len(views)
    views.append(nb)
j["bufferViews"] = views
for a in j["accessors"]:
    a["bufferView"] = remap[a["bufferView"]]
j["buffers"] = [{"byteLength": len(out)}]
j.setdefault("asset", {})["copyright"] = "Cat by J-Toastie (poly.pizza/m/DJ9rpAhrh3), CC-BY 3.0"

js = json.dumps(j, separators=(",", ":")).encode()
js += b" " * (-len(js) % 4)
while len(out) % 4:
    out.append(0)
total = 12 + 8 + len(js) + 8 + len(out)
with open(sys.argv[2], "wb") as f:
    f.write(struct.pack("<4sII", b"glTF", 2, total))
    f.write(struct.pack("<I4s", len(js), b"JSON") + js)
    f.write(struct.pack("<I4s", len(out), b"BIN\0") + bytes(out))
print("wrote", total, "bytes")
