"""Generate static WebGL payloads with NumPy. Keep the raw exports untouched."""
from pathlib import Path
import gzip
import json
import numpy as np

root = Path(__file__).resolve().parents[1] / "assets/world-model"
output = root / "packed-v1"
output.mkdir(exist_ok=True)

def write(name, raw):
    encoded = gzip.compress(raw, compresslevel=6, mtime=0)
    (output / (name + ".bin")).write_bytes(encoded)
    print(name, len(encoded), flush=True)

def deltas(values):
    # Modular differences on unsigned bit patterns, including the float32 bits.
    diff = np.diff(values, axis=0, prepend=np.zeros_like(values[:1]))
    zz = (diff << 1) ^ -(diff >> (8 * diff.itemsize - 1))
    return np.ascontiguousarray(zz.T).view("u1").reshape(-1, diff.itemsize).T.tobytes()

def mesh(name, parts):
    raw = gzip.decompress((root / "data" / (name + ".bin")).read_bytes())
    packed = bytearray(raw)
    for p in parts:
        offset, n, width = p["off"], p["n"], p["indexBytes"]
        start = offset + n * 12
        points = np.frombuffer(raw, "<u4", n * 3, offset).reshape(n, 3)
        indices = np.frombuffer(raw, "<u" + str(width), p["idx"], start)
        packed[offset:start] = deltas(points)
        packed[start:start + indices.nbytes] = deltas(indices)
    write(name, packed)

def clip(name, meta):
    source = next(p for p in (root / "complete" / (name+'.bin'), root / "data" / (name+'.bin')) if p.exists())
    u = np.frombuffer(gzip.decompress(source.read_bytes()), "<u4")
    total, n = meta["total"], meta["n"]
    assert len(u) == total * 36 + n * 32 * 41
    gt = u[:total * 36]
    predictions = u[gt.size:gt.size + n * 32 * 36].reshape(n, 32, 36)
    metrics = u[gt.size + predictions.size:].reshape(n, 32, 5)
    # The UI is fixed to 32 steps. Store exactly the four ghost poses and
    # all five displayed error channels. Do not resample frames or quantize.
    write(name, gt.tobytes() + predictions[:, 7::8].tobytes() + metrics[:, 31].tobytes())

for robot, data in json.loads((root / "complete/meta.json").read_text()).items():
    mesh(robot, data["parts"])
    for key, trace in data["traces"].items():
        clip(key, trace)
