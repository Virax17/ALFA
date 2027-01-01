"""Minimal read-only .blend reader (Blender 5.x large-BHead and legacy layouts)."""
import re
import struct
from compression import zstd


class Block:
    __slots__ = ("code", "sdna", "old", "size", "nr", "off")

    def __init__(self, code, sdna, old, size, nr, off):
        self.code, self.sdna, self.old, self.size, self.nr, self.off = code, sdna, old, size, nr, off


class Blend:
    def __init__(self, path):
        raw = open(path, "rb").read()
        if raw[:4] == b"\x28\xb5\x2f\xfd":
            raw = zstd.decompress(raw)
        assert raw[:7] == b"BLENDER", path
        self.b = raw
        if raw[7:9].isdigit():
            pos = int(raw[7:9])
            large = True
        else:
            pos = 12
            large = False
        self.blocks = []
        self.ids = []          # (block, datamap)
        cur = None
        dna = None
        while True:
            code = raw[pos:pos + 4]
            if large:
                sdna, old, size, nr = struct.unpack_from("<iQqq", raw, pos + 4)
                off = pos + 32
            else:
                size, old, sdna, nr = struct.unpack_from("<iQii", raw, pos + 4)
                off = pos + 24
            if code == b"ENDB":
                break
            blk = Block(code.rstrip(b"\x00").decode("latin1"), sdna, old, size, nr, off)
            pos = off + size
            if blk.code == "DNA1":
                dna = blk
                continue
            self.blocks.append(blk)
            if blk.code == "DATA":
                if cur is not None:
                    cur[1][old] = blk
            else:
                cur = (blk, {})
                self.ids.append(cur)
        self._dna(raw[dna.off:dna.off + dna.size])
        self.by_old = {blk.old: blk for blk, _ in self.ids}

    def _dna(self, d):
        p = 8

        def align(x):
            return (x + 3) & ~3

        def strings(p):
            n = struct.unpack_from("<i", d, p)[0]
            p += 4
            out = []
            for _ in range(n):
                e = d.index(b"\x00", p)
                out.append(d[p:e].decode("latin1"))
                p = e + 1
            return out, align(p)

        names, p = strings(p)
        p += 4
        types, p = strings(p)
        p += 4
        tlen = struct.unpack_from("<%dH" % len(types), d, p)
        p = align(p + 2 * len(types)) + 4
        n = struct.unpack_from("<i", d, p)[0]
        p += 4
        self.structs = []
        self.struct_by_name = {}
        for _ in range(n):
            t, nf = struct.unpack_from("<HH", d, p)
            p += 4
            fields = {}
            off = 0
            for _f in range(nf):
                ft, fn = struct.unpack_from("<HH", d, p)
                p += 4
                name = names[fn]
                isptr = name.startswith("*") or name.startswith("(*")
                count = 1
                for dim in re.findall(r"\[(\d+)\]", name):
                    count *= int(dim)
                size = (8 if isptr else tlen[ft]) * count
                clean = re.sub(r"\[.*", "", name.lstrip("*(").split(")")[0])
                fields[clean] = (off, size, types[ft], isptr, count)
                off += size
            s = (types[t], fields, off)
            self.structs.append(s)
            self.struct_by_name[types[t]] = s

    # ---------- field access ----------
    def field(self, blk, sname, path, index=0):
        """Read a (possibly nested 'a.b') field of struct `sname` stored in `blk`."""
        s = self.struct_by_name[sname]
        base = blk.off + index * s[2]
        parts = path.split(".")
        for i, part in enumerate(parts):
            off, size, tname, isptr, count = s[1][part]
            base += off
            if i < len(parts) - 1:
                s = self.struct_by_name[tname]
        b = self.b
        if isptr:
            return struct.unpack_from("<Q", b, base)[0] if count == 1 else struct.unpack_from("<%dQ" % count, b, base)
        if tname == "char" and count > 1:
            return b[base:base + size].split(b"\x00")[0].decode("utf8", "replace")
        fmt = {"float": "f", "int": "i", "short": "h", "char": "b", "uchar": "B", "int8_t": "b",
               "uint64_t": "Q", "int64_t": "q", "uint32_t": "I", "int32_t": "i", "int16_t": "h",
               "ushort": "H", "double": "d", "uint8_t": "B"}.get(tname)
        if fmt is None:
            return (base, size, tname)
        v = struct.unpack_from("<%d%s" % (count, fmt), b, base)
        return v[0] if count == 1 else v

    def has(self, sname, name):
        return name in self.struct_by_name.get(sname, ("", {}, 0))[1]

    def idname(self, blk):
        s = self.structs[blk.sdna]
        idoff = 0
        ids = self.struct_by_name["ID"]
        off, size = ids[1]["name"][0], ids[1]["name"][1]
        a = blk.off + idoff + off
        return self.b[a:a + size].split(b"\x00")[0].decode("utf8", "replace")

    def of(self, code):
        return [(b, dm) for b, dm in self.ids if b.code == code]

    def raw(self, blk):
        return memoryview(self.b)[blk.off:blk.off + blk.size]

    def cstr(self, dm, ptr):
        blk = dm.get(ptr)
        return bytes(self.raw(blk)).split(b"\x00")[0].decode("utf8", "replace") if blk else ""
