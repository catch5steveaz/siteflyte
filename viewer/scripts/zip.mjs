// A zip of a few small files, stored as they are. The same files give the same bytes.
import { crc32 } from 'node:zlib';

/** files: [{ name, data: Buffer }] → Buffer */
export function zip(files) {
  const body = [], list = [];
  let at = 0;
  for (const { name, data } of files) {
    const n = Buffer.from(name, 'utf8'), h = Buffer.alloc(30), c = Buffer.alloc(46), crc = crc32(data);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 28); c.writeUInt32LE(at, 42);
    body.push(h, n, data); list.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
}
