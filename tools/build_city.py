"""Turn the Thane Blender model into a small data file the website can draw.

Usage:  python build_city.py <unzipped Thane_City folder> <website folder>
Needs:  Python 3.14+ (built-in zstd), numpy, Pillow. Blender is not needed.
"""
import base64
import csv
import glob
import io
import json
import math
import os
import re
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blend import Blend

Image.MAX_IMAGE_PIXELS = None
SRC, OUT = (sys.argv[1], sys.argv[2]) if __name__ == "__main__" else ("", "")

X0, Y0, SPAN = -8000.0, -4500.0, 19000.0     # model extent in metres
QXY = SPAN / 65535.0

# Cargo routes, traced from the film camera positions and the model's street detail.
ROUTES = {
    "rail": [(3420, 4915), (3075, 4718), (2780, 4548), (2350, 4750), (1550, 5550), (750, 6270), (60, 6396),
             (-500, 6335), (-1150, 5600), (-1560, 4600), (-1712, 3978), (-2350, 3150), (-2920, 2350),
             (-3140, 1850), (-3197, 1320)],
    "pipe": [(3420, 4895), (3040, 4690), (2800, 4538), (2624, 4429), (1900, 4020), (900, 3340), (-180, 2475),
             (-420, 2262), (-1400, 1800), (-2337, 1618)],
    "agv": [(-3197, 1300), (-3197, 1565), (-2767, 1568), (-2420, 1573)],
    "van": [(-2370, 1573), (-2220, 1573), (-1950, 1573), (-1720, 1600)],
}

DT = {0: ("?", 1), 1: ("i1", 1), 2: ("<i2", 2), 3: ("<i4", 1), 4: ("<i4", 2), 5: ("<f4", 1),
      6: ("<f4", 2), 7: ("<f4", 3)}


def attributes(B, blk, dm, wanted):
    n = B.field(blk, "Mesh", "attribute_storage.dna_attributes_num")
    ptr = B.field(blk, "Mesh", "attribute_storage.dna_attributes")
    out = {}
    if not n or ptr not in dm:
        return out
    arr = dm[ptr]
    for i in range(n):
        name = B.cstr(dm, B.field(arr, "Attribute", "name", i))
        dtype = B.field(arr, "Attribute", "data_type", i)
        if name not in wanted or dtype not in DT:
            continue
        holder = dm.get(B.field(arr, "Attribute", "data", i))
        if holder is None:
            continue
        fmt, w = DT[dtype]
        single = B.field(arr, "Attribute", "storage_type", i) == 1
        sname = "AttributeSingle" if single else "AttributeArray"
        data = dm.get(B.field(holder, sname, "data"))
        if data is None:
            continue
        count = 1 if single else B.field(holder, "AttributeArray", "size")
        a = np.frombuffer(B.b, dtype=fmt, count=count * w, offset=data.off)
        if w > 1:
            a = a.reshape(count, w)
        if single:
            total = B.field(blk, "Mesh", ["totvert", "totedge", "totpoly", "totloop"][B.field(arr, "Attribute", "domain", i)])
            a = np.repeat(a, total, axis=0)
        out[name] = a
    return out


def poly_offsets(B, blk, dm):
    p = B.field(blk, "Mesh", "poly_offset_indices")
    n = B.field(blk, "Mesh", "totpoly")
    return np.frombuffer(B.b, dtype="<i4", count=n + 1, offset=dm[p].off) if p in dm else None


def material_names(B, blk, dm):
    n = B.field(blk, "Mesh", "totcol")
    p = B.field(blk, "Mesh", "mat")
    if not n or p not in dm:
        return []
    ptrs = np.frombuffer(B.b, dtype="<u8", count=n, offset=dm[p].off)
    return [B.idname(B.by_old[x])[2:] if x in B.by_old else "" for x in ptrs.tolist()]


# ---------- "near the film route" lookup ----------
CELL = 50.0
NCELL = int(SPAN // CELL) + 1


def densify(line, step=25.0):
    pts = []
    for (ax, ay), (bx, by) in zip(line, line[1:]):
        n = max(1, int(math.hypot(bx - ax, by - ay) / step))
        for k in range(n):
            pts.append((ax + (bx - ax) * k / n, ay + (by - ay) * k / n))
    pts.append(line[-1])
    return pts


def near_mask(points, radius):
    grid = np.zeros((NCELL, NCELL), bool)
    r = int(radius // CELL) + 1
    yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
    disk = (xx * xx + yy * yy) * CELL * CELL <= radius * radius
    for x, y in points:
        cx, cy = int((x - X0) // CELL), int((y - Y0) // CELL)
        if not (r <= cx < NCELL - r and r <= cy < NCELL - r):
            continue
        grid[cy - r:cy + r + 1, cx - r:cx + r + 1] |= disk
    return grid


def is_near(grid, x, y):
    cx = np.clip(((x - X0) // CELL).astype(int), 0, NCELL - 1)
    cy = np.clip(((y - Y0) // CELL).astype(int), 0, NCELL - 1)
    return grid[cy, cx]


def qx(x):
    return np.clip(np.round((x - X0) / QXY), 0, 65535).astype("<u2")


def qy(y):
    return np.clip(np.round((y - Y0) / QXY), 0, 65535).astype("<u2")


def qz(z):
    return np.clip(np.round(z * 10), -32768, 32767).astype("<i2")


# ---------- camera shots ----------
def read_shots():
    rows = list(csv.DictReader(open(os.path.join(SRC, "higgsfield_v07", "shot_list.csv"), encoding="utf-8-sig")))
    shots, t = [], 0.0
    for row in rows:
        cams = []
        for ab in "AB":
            B = Blend(os.path.join(SRC, "shots", f"{row['clip']}_{ab}.blend"))
            for b, dm in B.of("OB"):
                name = B.idname(b)[2:]
                if name != f"SHOT_{row['clip']}_{ab}":
                    continue
                cam = B.by_old[B.field(b, "Object", "data")]
                rx, ry, rz = B.field(b, "Object", "rot")
                cx, sx, cy, sy, cz, sz = (math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry),
                                          math.cos(rz), math.sin(rz))
                Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
                Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
                Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
                f = (Rz @ Ry @ Rx) @ np.array([0, 0, -1.0])
                cams.append({"p": [round(v, 2) for v in B.field(b, "Object", "loc")],
                             "f": [round(float(v), 4) for v in f],
                             "lens": round(B.field(cam, "Camera", "lens"), 1)})
        dur = float(row["duration_s"])
        shots.append({"id": row["clip"], "title": row["title"], "start": t, "dur": dur, "a": cams[0], "b": cams[1]})
        t += dur
    return shots


def main():
    shots = read_shots()
    hero = []
    for line in ROUTES.values():
        hero += densify(line)
    for s in shots:
        for c in (s["a"], s["b"]):
            p, f = c["p"], c["f"]
            hero += [(p[0] + f[0] * d, p[1] + f[1] * d) for d in (0, 120, 260)]
    near_road = near_mask(hero, 420)
    near_deck = near_mask(hero, 900)
    near_tree = near_mask(hero, 500)
    near_car = near_mask(hero, 600)
    near_ppl = near_mask(hero, 260)

    # terrain grid (40 m)
    TG = 40.0
    tn = int(SPAN / TG) + 1
    tsum = np.zeros((tn, tn))
    tcnt = np.zeros((tn, tn))

    ROADMAP = 4096
    roadimg = Image.new("L", (ROADMAP, ROADMAP), 0)
    draw = ImageDraw.Draw(roadimg)

    bld = {k: [] for k in ("x", "y", "z", "h", "w", "d", "a", "t")}
    road_v, road_i, road_c = [], [], []
    deck_v, deck_i = [], []
    trees, cars, people = [], [], []
    nroad = ndeck = 0
    rng = np.random.default_rng(7)

    tiles = sorted(glob.glob(os.path.join(SRC, "tiles", "*.blend")))
    for ti, path in enumerate(tiles):
        B = Blend(path)
        for blk, dm in B.of("ME"):
            name = B.idname(blk)[2:]
            if name.startswith("TERRAIN"):
                P = attributes(B, blk, dm, {"position"})["position"]
                ix = np.clip(np.round((P[:, 0] - X0) / TG).astype(int), 0, tn - 1)
                iy = np.clip(np.round((P[:, 1] - Y0) / TG).astype(int), 0, tn - 1)
                np.add.at(tsum, (iy, ix), P[:, 2])
                np.add.at(tcnt, (iy, ix), 1)

            elif name.startswith("BLD_"):
                A = attributes(B, blk, dm, {"position", ".corner_vert", "bid", "base", "typ", "material_index"})
                P, cv = A["position"], A[".corner_vert"]
                off = poly_offsets(B, blk, dm)
                sizes = np.diff(off)
                mats = material_names(B, blk, dm)
                bid = np.unique(A["bid"].astype(np.int64), return_inverse=True)[1]
                n = int(bid.max()) + 1
                V = len(P)
                key = np.unique(np.repeat(bid, sizes).astype(np.int64) * V + cv)
                kb, kv = key // V, key % V
                starts = np.searchsorted(kb, np.arange(n))
                pts = P[kv]
                x, y = pts[:, 0].astype(np.float64), pts[:, 1].astype(np.float64)
                best = np.full(n, np.inf)
                bang = np.zeros(n)
                box = np.zeros((n, 4))
                for ang in np.radians(np.arange(0, 90, 3.0)):
                    c, s = math.cos(ang), math.sin(ang)
                    u, v = x * c + y * s, -x * s + y * c
                    u0, u1 = np.minimum.reduceat(u, starts), np.maximum.reduceat(u, starts)
                    v0, v1 = np.minimum.reduceat(v, starts), np.maximum.reduceat(v, starts)
                    area = (u1 - u0) * (v1 - v0)
                    better = area < best - 1e-6
                    best[better] = area[better]
                    bang[better] = ang
                    box[better] = np.stack([u0, u1, v0, v1], 1)[better]
                top = np.maximum.reduceat(pts[:, 2], starts)
                base = np.full(n, np.inf)
                np.minimum.at(base, bid, A["base"])
                uc, vc = (box[:, 0] + box[:, 1]) / 2, (box[:, 2] + box[:, 3]) / 2
                c, s = np.cos(bang), np.sin(bang)
                wx, wy = uc * c - vc * s, uc * s + vc * c
                # category from wall materials: 0 plaster, 1 tin roof, 2 glass, 3 metal, 4 temple
                cat = np.zeros(n, np.uint8)
                mi = A.get("material_index")
                if mi is not None:
                    for code, tag in ((1, "tin_roof"), (3, "metal_sheet"), (2, "curtain_glass"), (4, "temple")):
                        ids = [i for i, m in enumerate(mats) if tag in m]
                        if ids:
                            cat[np.unique(bid[np.isin(mi, ids)])] = code
                w, d = box[:, 1] - box[:, 0], box[:, 3] - box[:, 2]
                keep = (w > 1.5) & (d > 1.5) & (top - base > 1.5)
                bld["x"].append(qx(wx[keep]))
                bld["y"].append(qy(wy[keep]))
                bld["z"].append(qz(base[keep]))
                bld["h"].append(np.clip(np.round((top - base)[keep] * 10), 0, 65535).astype("<u2"))
                bld["w"].append(np.clip(np.round(w[keep] * 2), 1, 255).astype("u1"))
                bld["d"].append(np.clip(np.round(d[keep] * 2), 1, 255).astype("u1"))
                bld["a"].append(np.round(bang[keep] / (math.pi / 2) * 255).astype("u1"))
                bld["t"].append(cat[keep])

            elif name.startswith(("ROAD_", "SIDEWALK", "DECK", "METRO_DECK")):
                A = attributes(B, blk, dm, {"position", ".corner_vert"})
                if "position" not in A or ".corner_vert" not in A:
                    continue
                P, cv = A["position"], A[".corner_vert"]
                off = poly_offsets(B, blk, dm)
                if off is None:
                    continue
                sizes = np.diff(off)
                cx = np.add.reduceat(P[cv, 0], off[:-1]) / sizes
                cy = np.add.reduceat(P[cv, 1], off[:-1]) / sizes
                is_deck = "DECK" in name
                if name.startswith("ROAD_"):
                    shade = 255 if "MAJOR" in name else 205 if "SECONDARY" in name else 130 if "LOCAL" in name else 90
                    px = (P[:, 0] - X0) / SPAN * ROADMAP
                    py = (Y0 + SPAN - P[:, 1]) / SPAN * ROADMAP
                    xy = np.stack([px, py], 1)[cv]
                    for a, b in zip(off[:-1].tolist(), off[1:].tolist()):
                        draw.polygon(xy[a:b].ravel().tolist(), fill=shade, outline=shade)
                mask = is_near(near_deck if is_deck else near_road, cx, cy)
                if not mask.any():
                    continue
                tris = []
                for size in np.unique(sizes[mask]):
                    first = off[:-1][mask & (sizes == size)]
                    for k in range(1, size - 1):
                        tris.append(np.stack([cv[first], cv[first + k], cv[first + k + 1]], 1))
                tris = np.concatenate(tris)
                used, inv = np.unique(tris, return_inverse=True)
                verts = np.stack([qx(P[used, 0]), qy(P[used, 1]), qz(P[used, 2]).astype("<u2")], 1)
                inv = inv.reshape(-1, 3)
                if is_deck:
                    deck_v.append(verts)
                    deck_i.append((inv + ndeck).astype("<u4"))
                    ndeck += len(used)
                else:
                    road_v.append(verts)
                    road_i.append((inv + nroad).astype("<u4"))
                    road_c.append(np.full(len(used), 2 if "SIDEWALK" in name else (1 if "MAJOR" in name or "SECONDARY" in name else 0), np.uint8))
                    nroad += len(used)

            elif name.startswith(("SINST_veg", "TINST_traffic", "TINST_people")):
                A = attributes(B, blk, dm, {"position", "proto", "rot", "scl"})
                if "position" not in A:
                    continue
                P = A["position"]
                proto = A.get("proto", np.zeros(len(P), int))
                rot = A.get("rot", np.zeros(len(P)))
                scl = A.get("scl", np.ones((len(P), 3)))
                roll = rng.random(len(P))
                if name.startswith("SINST_veg"):
                    m = (is_near(near_tree, P[:, 0], P[:, 1]) & (roll < 0.75)) | (roll < 0.09)
                    dest, extra = trees, np.clip(np.round(scl[:, 2] * 100), 0, 255)
                elif name.startswith("TINST_traffic"):
                    m = is_near(near_car, P[:, 0], P[:, 1]) & (roll < 0.35)
                    dest, extra = cars, None
                else:
                    m = is_near(near_ppl, P[:, 0], P[:, 1]) & (roll < 0.3)
                    dest, extra = people, None
                if extra is None:
                    extra = np.round((np.mod(rot, 2 * math.pi)) / (2 * math.pi) * 255)
                dest.append(np.stack([qx(P[m, 0]), qy(P[m, 1]), qz(P[m, 2]).astype("<u2"),
                                      (proto[m].astype("<u2") & 255) | (extra[m].astype("<u2") << 8)], 1))
        print(f"{ti + 1}/{len(tiles)} {os.path.basename(path)}", flush=True)

    # ---------- terrain ----------
    h = np.where(tcnt > 0, tsum / np.maximum(tcnt, 1), np.nan)
    for _ in range(6):                      # fill small holes from neighbours
        if not np.isnan(h).any():
            break
        stack = np.stack([np.roll(h, s, a) for s in (1, -1) for a in (0, 1)])
        with np.errstate(all="ignore"):
            import warnings
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                fill = np.nanmean(stack, 0)
        h = np.where(np.isnan(h), fill, h)
    h = np.nan_to_num(h, nan=0.0)

    # ---------- ground texture: R urban, G green cover, B water ----------
    # The mask is stored south-up. Red holds one of 16 land-use classes (code * 16, as read by the
    # model's GROUND_landcover material), green marks built-up land.
    lc = np.asarray(Image.open(os.path.join(SRC, "textures", "Thane_landcover_4m.png")).convert("RGB"))[::-1]
    code = lc[:, :, 0] // 16
    water = code == 8
    cover = np.zeros(16, np.uint8)
    for k, strength in ((2, 255), (3, 230), (11, 200), (13, 200), (1, 160), (6, 160), (15, 160)):
        cover[k] = strength
    green = np.where(water, 0, cover[code]).astype("u1")
    urban = ((lc[:, :, 1] > 120) & ~water).astype("u1") * 255
    chans = [Image.fromarray(m).resize((1536, 1536), Image.BOX) for m in (urban, green, water.astype("u1") * 255)]
    ground = Image.merge("RGB", chans)

    def data_url(img, fmt, **kw):
        buf = io.BytesIO()
        img.save(buf, fmt, **kw)
        return f"data:image/{fmt.lower()};base64," + base64.b64encode(buf.getvalue()).decode()

    def enc(a):
        return base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()

    def cat(lst, shape=(0,), dtype="<u2"):
        return np.concatenate(lst) if lst else np.zeros(shape, dtype)

    B_ = {k: np.concatenate(v) for k, v in bld.items()}
    # Most important buildings first (near the film route, then biggest), so slower
    # devices can draw only the front of each map block.
    wx = B_["x"] * QXY + X0
    wy = B_["y"] * QXY + Y0
    volume = B_["w"].astype(float) * B_["d"] * B_["h"]
    order = np.lexsort((-volume, ~is_near(near_deck, wx, wy)))
    B_ = {k: v[order] for k, v in B_.items()}
    trees_, cars_, people_ = cat(trees, (0, 4)), cat(cars, (0, 4)), cat(people, (0, 4))
    for name_, arr, cap in (("trees", trees_, 70000), ("cars", cars_, 3500), ("people", people_, 1800)):
        if len(arr) > cap:
            sel = np.sort(rng.choice(len(arr), cap, replace=False))
            if name_ == "trees":
                trees_ = arr[sel]
            elif name_ == "cars":
                cars_ = arr[sel]
            else:
                people_ = arr[sel]
    road_v_, road_i_ = cat(road_v, (0, 3)), cat(road_i, (0, 3), "<u4")
    deck_v_, deck_i_ = cat(deck_v, (0, 3)), cat(deck_i, (0, 3), "<u4")

    stats = {"buildings": int(len(B_["x"])), "areaKm2": round(SPAN * SPAN / 1e6),
             "trees": int(len(trees_)), "roadTris": int(len(road_i_)), "deckTris": int(len(deck_i_)),
             "cars": int(len(cars_)), "people": int(len(people_))}
    data = {
        "meta": {"x0": X0, "y0": Y0, "span": SPAN, "terrainN": tn, "stats": stats, "routes": ROUTES},
        "shots": shots,
        "bld": {k: enc(v) for k, v in B_.items()},
        "terrain": enc(qz(h)),
        "ground": data_url(ground, "PNG", optimize=True),
        "roads": data_url(roadimg.resize((2048, 2048), Image.LANCZOS), "PNG", optimize=True),
    }
    detail = {
        "roadV": enc(road_v_), "roadI": enc(road_i_), "roadC": enc(cat(road_c, (0,), "u1")),
        "deckV": enc(deck_v_), "deckI": enc(deck_i_),
        "trees": enc(trees_), "cars": enc(cars_), "people": enc(people_),
    }
    note = "/* Generated by tools/build_city.py from the Thane City model. Do not edit by hand. */\n"
    sizes = {}
    for fname, var, obj in (("city-core.js", "ALFA_CITY", data), ("city-detail.js", "ALFA_DETAIL", detail)):
        out = os.path.join(OUT, "js", fname)
        with open(out, "w", encoding="utf-8") as fh:
            fh.write(note + "window." + var + " = " + json.dumps(obj, separators=(",", ":")) + ";\n")
        sizes[fname] = round(os.path.getsize(out) / 1e6, 2)

    # ---------- film stills ----------
    for s in shots:
        src = os.path.join(SRC, "higgsfield_v07", "frames", f"{s['id']}_start.jpg")
        Image.open(src).resize((960, 540), Image.LANCZOS).save(
            os.path.join(OUT, "assets", "frames", f"{s['id']}.webp"), "WEBP", quality=80, method=6)
    og = Image.open(os.path.join(SRC, "higgsfield_v07", "frames", "S04_start.jpg")).resize((1200, 675), Image.LANCZOS)
    og.crop((0, 22, 1200, 652)).save(os.path.join(OUT, "assets", "share-card.jpg"), quality=86)

    print(json.dumps(stats))
    print(sizes)


if __name__ == "__main__":
    main()
