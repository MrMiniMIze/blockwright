// Minimal NBT (Minecraft's binary data format): write and read the tags schematics use. Big-endian, as Java writes.
// Values are tagged explicitly so the writer knows each type: nbt.int(3), nbt.list("int", [1, 2, 3]), ...

export type Tag =
  | { type: "byte" | "short" | "int"; value: number }
  | { type: "long"; value: bigint }
  | { type: "string"; value: string }
  | { type: "byteArray"; value: Uint8Array }
  | { type: "intArray"; value: number[] }
  | { type: "list"; of: ListType; value: Tag[] }
  | { type: "compound"; value: Record<string, Tag> };
type ListType = "byte" | "short" | "int" | "long" | "string" | "compound" | "end";

const ID = { end: 0, byte: 1, short: 2, int: 3, long: 4, byteArray: 7, string: 8, list: 9, compound: 10, intArray: 11 } as const;
const NAME = Object.fromEntries(Object.entries(ID).map(([k, v]) => [v, k])) as Record<number, keyof typeof ID>;

export const nbt = {
  byte: (value: number): Tag => ({ type: "byte", value }),
  short: (value: number): Tag => ({ type: "short", value }),
  int: (value: number): Tag => ({ type: "int", value }),
  long: (value: bigint): Tag => ({ type: "long", value }),
  string: (value: string): Tag => ({ type: "string", value }),
  byteArray: (value: Uint8Array): Tag => ({ type: "byteArray", value }),
  intArray: (value: number[]): Tag => ({ type: "intArray", value }),
  list: (of: ListType, value: Tag[]): Tag => ({ type: "list", of: value.length ? of : "end", value }),
  compound: (value: Record<string, Tag>): Tag => ({ type: "compound", value }),
};

class Writer {
  private chunks: Buffer[] = [];
  private push(b: Buffer) { this.chunks.push(b); }
  u8(n: number) { const b = Buffer.alloc(1); b.writeInt8(n << 24 >> 24); this.push(b); }
  i16(n: number) { const b = Buffer.alloc(2); b.writeInt16BE(n); this.push(b); }
  i32(n: number) { const b = Buffer.alloc(4); b.writeInt32BE(n | 0); this.push(b); }
  i64(n: bigint) { const b = Buffer.alloc(8); b.writeBigInt64BE(n); this.push(b); }
  str(s: string) { const b = Buffer.from(s, "utf8"); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); this.push(l); this.push(b); }
  raw(b: Uint8Array) { this.push(Buffer.from(b)); }
  done() { return Buffer.concat(this.chunks); }
}

function writePayload(w: Writer, t: Tag) {
  switch (t.type) {
    case "byte": w.u8(t.value); break;
    case "short": w.i16(t.value); break;
    case "int": w.i32(t.value); break;
    case "long": w.i64(t.value); break;
    case "string": w.str(t.value); break;
    case "byteArray": w.i32(t.value.length); w.raw(t.value); break;
    case "intArray": w.i32(t.value.length); for (const v of t.value) w.i32(v); break;
    case "list": w.u8(ID[t.of]); w.i32(t.value.length); for (const v of t.value) writePayload(w, v); break;
    case "compound":
      for (const [k, v] of Object.entries(t.value)) { w.u8(ID[v.type]); w.str(k); writePayload(w, v); }
      w.u8(0);
      break;
  }
}

/** Serialize a root compound (uncompressed). Schematic files are this, gzipped. */
export function writeNBT(root: Tag & { type: "compound" }, name = ""): Buffer {
  const w = new Writer();
  w.u8(ID.compound);
  w.str(name);
  writePayload(w, root);
  return w.done();
}

/** Parse uncompressed NBT into plain JS values (compounds -> objects, lists/arrays -> arrays, longs -> bigint). */
export function readNBT(buf: Buffer): { name: string; value: any } {
  let p = 0;
  const str = () => { const l = buf.readUInt16BE(p); p += 2; const s = buf.toString("utf8", p, p + l); p += l; return s; };
  const read = (type: number): any => {
    switch (NAME[type]) {
      case "byte": return buf.readInt8(p++);
      case "short": { const v = buf.readInt16BE(p); p += 2; return v; }
      case "int": { const v = buf.readInt32BE(p); p += 4; return v; }
      case "long": { const v = buf.readBigInt64BE(p); p += 8; return v; }
      case "string": return str();
      case "byteArray": { const n = buf.readInt32BE(p); p += 4; const v = buf.subarray(p, p + n); p += n; return new Uint8Array(v); }
      case "intArray": { const n = buf.readInt32BE(p); p += 4; const v = []; for (let i = 0; i < n; i++) { v.push(buf.readInt32BE(p)); p += 4; } return v; }
      case "list": { const t = buf.readInt8(p++); const n = buf.readInt32BE(p); p += 4; const v = []; for (let i = 0; i < n; i++) v.push(read(t)); return v; }
      case "compound": {
        const o: Record<string, any> = {};
        for (;;) { const t = buf.readInt8(p++); if (!t) break; const k = str(); o[k] = read(t); }
        return o;
      }
      default:
        // Types schematics don't use (float, double, long array) are skipped by size so a reader of level.dat still works.
        if (type === 5) { p += 4; return null; }
        if (type === 6) { p += 8; return null; }
        if (type === 12) { const n = buf.readInt32BE(p); p += 4 + 8 * n; return null; }
        throw new Error(`Unknown NBT tag ${type} at ${p}`);
    }
  };
  if (buf.readInt8(p++) !== ID.compound) throw new Error("NBT root isn't a compound");
  const name = str();
  return { name, value: read(ID.compound) };
}
