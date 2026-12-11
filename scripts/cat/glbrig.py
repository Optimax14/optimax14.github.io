"""Minimal GLB reader/writer + forward kinematics for client/public/cat/cat.glb (numpy only).

Used by the gait authoring scripts in this directory: the original Blender authoring scripts were
lost, so fast-gait clips are authored directly on the skeleton stored in the GLB and injected back
into it. Clips that are not touched keep their bytes exactly (no Blender round trip, no resampling).
"""
import json, struct
import numpy as np

CT = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def qmul(a, b):
    ax, ay, az, aw = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    bx, by, bz, bw = b[..., 0], b[..., 1], b[..., 2], b[..., 3]
    return np.stack([aw * bx + ax * bw + ay * bz - az * by,
                     aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw,
                     aw * bw - ax * bx - ay * by - az * bz], -1)


def qinv(q):
    return q * np.array([-1, -1, -1, 1.0])


def qrot(q, v):
    qv = np.concatenate([v, np.zeros(v.shape[:-1] + (1,))], -1)
    return qmul(qmul(q, qv), qinv(q))[..., :3]


def qaxis(axis, ang):
    axis = np.asarray(axis, float)
    axis = axis / np.linalg.norm(axis)
    return np.concatenate([axis * np.sin(ang / 2), [np.cos(ang / 2)]])


def qnorm(q):
    return q / np.linalg.norm(q, axis=-1, keepdims=True)


class Glb:
    def __init__(self, path):
        b = open(path, 'rb').read()
        assert b[:4] == b'glTF'
        n = struct.unpack('<I', b[12:16])[0]
        self.j = json.loads(b[20:20 + n])
        o = 20 + n
        m = struct.unpack('<I', b[o:o + 4])[0]
        assert b[o + 4:o + 8] == b'BIN\0'
        self.bin = bytearray(b[o + 8:o + 8 + m])
        j = self.j
        self.names = [nd.get('name', '') for nd in j['nodes']]
        self.idx = {n: i for i, n in enumerate(self.names)}
        self.parent = {}
        for i, nd in enumerate(j['nodes']):
            for c in nd.get('children', []):
                self.parent[c] = i
        self.rest_t = [np.array(nd.get('translation', [0, 0, 0]), float) for nd in j['nodes']]
        self.rest_r = [np.array(nd.get('rotation', [0, 0, 0, 1]), float) for nd in j['nodes']]
        # topological order
        self.order = []
        def walk(i):
            self.order.append(i)
            for c in j['nodes'][i].get('children', []):
                walk(c)
        for r in j['scenes'][0]['nodes']:
            walk(r)

    def acc(self, i):
        a = self.j['accessors'][i]
        bv = self.j['bufferViews'][a['bufferView']]
        off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        assert 'byteStride' not in bv
        n = NC[a['type']]
        arr = np.frombuffer(bytes(self.bin[off:off + a['count'] * n * np.dtype(CT[a['componentType']]).itemsize]), dtype='<' + CT[a['componentType']])
        if a.get('normalized'):
            arr = np.maximum(arr.astype(np.float64) / {5120: 127, 5121: 255, 5122: 32767, 5123: 65535}[a['componentType']], -1.0)
        return arr.reshape(a['count'], n) if n > 1 else arr

    def anim(self, name):
        return next(a for a in self.j['animations'] if a['name'] == name)

    def clip(self, name):
        """-> {(node name, path): (times, values)}"""
        a = self.anim(name)
        out = {}
        for ch in a['channels']:
            s = a['samplers'][ch['sampler']]
            out[(self.names[ch['target']['node']], ch['target']['path'])] = (self.acc(s['input']).astype(float), self.acc(s['output']).astype(float))
        return out

    def sample(self, clip, t):
        """local TRS at time t (linear / nlerp) -> (rot dict, trans dict) by node index"""
        R = [r.copy() for r in self.rest_r]
        T = [x.copy() for x in self.rest_t]
        for (nm, path), (ts, vs) in clip.items():
            i = self.idx[nm]
            k = int(np.clip(np.searchsorted(ts, t, 'right') - 1, 0, len(ts) - 1))
            k1 = min(k + 1, len(ts) - 1)
            u = 0 if k1 == k else float(np.clip((t - ts[k]) / (ts[k1] - ts[k]), 0, 1))
            a, b = vs[k], vs[k1]
            if path == 'rotation':
                if np.dot(a, b) < 0: b = -b
                R[i] = qnorm(a + (b - a) * u)
            elif path == 'translation':
                T[i] = a + (b - a) * u
        return R, T

    def fk(self, R=None, T=None):
        """world rotation + origin of every node -> (WR list, WP list)"""
        R = R or self.rest_r
        T = T or self.rest_t
        WR = [None] * len(self.names)
        WP = [None] * len(self.names)
        for i in self.order:
            p = self.parent.get(i)
            if p is None:
                WR[i], WP[i] = R[i], T[i]
            else:
                WR[i] = qmul(WR[p], R[i])
                WP[i] = WP[p] + qrot(WR[p], T[i])
        return WR, WP

    # ---- writing ----
    def _append(self, arr, ctype, typ, minmax=False, normalized=False):
        if normalized: arr = np.round(np.clip(np.asarray(arr, float), -1, 1) * 32767)
        data = np.ascontiguousarray(arr, dtype='<' + CT[ctype]).tobytes()
        while len(self.bin) % 4: self.bin.append(0)
        off = len(self.bin)
        self.bin += data
        self.j['bufferViews'].append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data)})
        a = {'bufferView': len(self.j['bufferViews']) - 1, 'componentType': ctype, 'count': len(arr), 'type': typ}
        if normalized: a['normalized'] = True
        if minmax:
            a['min'] = [float(np.min(arr))]
            a['max'] = [float(np.max(arr))]
        self.j['accessors'].append(a)
        return len(self.j['accessors']) - 1

    def set_clip(self, name, times, chans):
        """replace (or add) animation `name`, keeping its slot in the animations list.
        chans: {(node name, path): values} sharing `times`, or {(node, path): (times, values)}
        with times=None. Channels with the same key times share one input accessor; rotations are
        stored as normalised int16 (like the original export); the whole clip is one buffer view."""
        a = next((x for x in self.j['animations'] if x['name'] == name), None)
        if a is None:
            a = {'name': name}
            self.j['animations'].append(a)
        a['channels'], a['samplers'] = [], []
        while len(self.bin) % 4: self.bin.append(0)
        start = len(self.bin)
        bvi = len(self.j['bufferViews'])
        blob = bytearray()
        def put(arr, ctype, typ, minmax=False, normalized=False):
            if normalized: arr = np.round(np.clip(np.asarray(arr, float), -1, 1) * 32767)
            data = np.ascontiguousarray(arr, dtype='<' + CT[ctype]).tobytes()
            while len(blob) % 4: blob.append(0)
            acc = {'bufferView': bvi, 'byteOffset': len(blob), 'componentType': ctype, 'count': len(arr), 'type': typ}
            blob.extend(data)
            if normalized: acc['normalized'] = True
            if minmax: acc['min'] = [float(np.min(arr))]; acc['max'] = [float(np.max(arr))]
            self.j['accessors'].append(acc)
            return len(self.j['accessors']) - 1
        tins = {}
        for (nm, path), vals in chans.items():
            ts = times
            if isinstance(vals, tuple): ts, vals = vals
            ts = np.asarray(ts, np.float32)
            key = ts.tobytes()
            if key not in tins: tins[key] = put(ts, 5126, 'SCALAR', True)
            if path == 'rotation':
                v = np.asarray(vals, float)
                out = put(v / np.linalg.norm(v, axis=1, keepdims=True), 5122, 'VEC4', normalized=True)
            else:
                out = put(np.asarray(vals, np.float32), 5126, 'VEC3')
            a['samplers'].append({'input': tins[key], 'interpolation': 'LINEAR', 'output': out})
            a['channels'].append({'sampler': len(a['samplers']) - 1, 'target': {'node': self.idx[nm], 'path': path}})
        self.bin += blob
        self.j['bufferViews'].append({'buffer': 0, 'byteOffset': start, 'byteLength': len(blob)})

    def compact(self):
        """drop buffer views / accessors nothing refers to any more (the replaced clips' data)"""
        j = self.j
        used = set()
        def scan(o, key=None):
            if isinstance(o, dict):
                for k, v in o.items():
                    if k in ('input', 'output', 'indices', 'inverseBindMatrices') and isinstance(v, int): used.add(v)
                    elif k == 'attributes': used.update(v.values())
                    elif k == 'targets': [used.update(t.values()) for t in v]
                    else: scan(v)
            elif isinstance(o, list):
                for v in o: scan(v)
        scan({k: v for k, v in j.items() if k not in ('accessors', 'bufferViews')})
        amap, accs = {}, []
        for i, a in enumerate(j['accessors']):
            if i in used:
                amap[i] = len(accs); accs.append(a)
        def remap(o):
            if isinstance(o, dict):
                for k, v in list(o.items()):
                    if k in ('input', 'output', 'indices', 'inverseBindMatrices') and isinstance(v, int): o[k] = amap[v]
                    elif k == 'attributes': o[k] = {a: amap[b] for a, b in v.items()}
                    else: remap(v)
            elif isinstance(o, list):
                for v in o: remap(v)
        remap({k: v for k, v in j.items() if k not in ('accessors', 'bufferViews')})
        bused = {a['bufferView'] for a in accs} | {im['bufferView'] for im in j.get('images', []) if 'bufferView' in im}
        bmap, bvs, nb = {}, [], bytearray()
        for i, bv in enumerate(j['bufferViews']):
            if i not in bused: continue
            while len(nb) % 4: nb.append(0)
            o = bv.get('byteOffset', 0)
            bv = dict(bv); 
            nb += self.bin[o:o + bv['byteLength']]
            bv['byteOffset'] = len(nb) - bv['byteLength']
            bmap[i] = len(bvs); bvs.append(bv)
        for a in accs: a['bufferView'] = bmap[a['bufferView']]
        for im in j.get('images', []):
            if 'bufferView' in im: im['bufferView'] = bmap[im['bufferView']]
        j['accessors'], j['bufferViews'], self.bin = accs, bvs, nb

    def save(self, path):
        while len(self.bin) % 4: self.bin.append(0)
        self.j['buffers'][0]['byteLength'] = len(self.bin)
        js = json.dumps(self.j, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        out = b'glTF' + struct.pack('<II', 2, 12 + 8 + len(js) + 8 + len(self.bin)) + struct.pack('<I', len(js)) + b'JSON' + js + struct.pack('<I', len(self.bin)) + b'BIN\0' + bytes(self.bin)
        open(path, 'wb').write(out)
        return len(out)
