import type { FileKind } from "../core/files.ts";

type Size = { width: number; height: number };

/** The parts of a JPEG before its picture: [kind, from, to]. Undefined: it is damaged. */
function partsOf(body: Buffer): { parts: [number, number, number][]; picture: number } | undefined {
  const parts: [number, number, number][] = [];
  let at = 2;
  while (at + 4 <= body.length) {
    if (body[at] !== 0xff) return undefined;
    const kind = body[at + 1] as number;
    if (kind === 0xff) {
      at++; // a filler
      continue;
    }
    if (kind === 0xda) return { parts, picture: at };
    const to = at + 2 + body.readUInt16BE(at + 2);
    if (to < at + 4 || to > body.length) return undefined;
    parts.push([kind, at, to]);
    at = to;
  }
  return undefined;
}

const EXIF = "Exif\0\0";
/** Which way up a photo was taken: 1 to 8, where 1 is as it is. */
function turnOf(part: Buffer): number {
  const tiff = part.subarray(10);
  if (part.toString("latin1", 4, 10) !== EXIF || tiff.length < 14) return 1;
  const small = tiff.toString("latin1", 0, 2) === "II";
  const two = (at: number) =>
    at + 2 > tiff.length ? 0 : small ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const from = small ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let i = 0; i < two(from); i++) {
    const at = from + 2 + i * 12;
    if (two(at) === 0x0112) return two(at + 8) >= 1 && two(at + 8) <= 8 ? two(at + 8) : 1;
  }
  return 1;
}
/** The smallest note that says only which way up it is. */
const turned = (turn: number) =>
  Buffer.concat([
    Buffer.from("ffe10022", "hex"),
    Buffer.from(EXIF, "latin1"),
    Buffer.from("4d4d002a00000008000101120003000000010000000000000000", "hex").fill(turn, 19, 20),
  ]);

/**
 * A camera writes where and when a photo was taken, and with which phone. None of it is needed, so only
 * the picture, its colours and which way up it is are kept. Undefined: it is damaged.
 */
export function cleanJpeg(body: Buffer): Buffer | undefined {
  const found = partsOf(body);
  if (!found) return undefined;
  let turn = 1;
  const kept = found.parts.flatMap(([kind, from, to]) => {
    const part = body.subarray(from, to);
    if (kind === 0xe1 && turn === 1) turn = turnOf(part);
    // E0 to EF are notes for programs. E0, E2 and EE say how to show the colours. FE is a remark.
    const colours =
      kind === 0xe0 || kind === 0xee || (kind === 0xe2 && part.includes("ICC_PROFILE"));
    return (kind >= 0xe0 && kind <= 0xef && !colours) || kind === 0xfe ? [] : [part];
  });
  // What stands after the end of the picture is another file, or a second copy with its own notes.
  const end = endOf(body, found.picture);
  if (!end) return undefined;
  return Buffer.concat([
    ...[body.subarray(0, 2), ...(turn > 1 ? [turned(turn)] : []), ...kept],
    body.subarray(found.picture, end),
  ]);
}

/** Right after the mark that ends the picture. Inside the picture itself that mark can't stand. */
function endOf(body: Buffer, picture: number): number | undefined {
  const end = body.indexOf(Buffer.from("ffd9", "hex"), picture);
  return end < 0 ? undefined : end + 2;
}

/** From the file's own words, without opening the picture. */
export function sizeOf(body: Buffer, kind: FileKind): Size | undefined {
  const at = (place: number, bytes: number, small = false) =>
    place + bytes > body.length
      ? 0
      : small
        ? body.readUIntLE(place, bytes)
        : body.readUIntBE(place, bytes);
  if (kind === "image/png")
    return body.toString("latin1", 12, 16) === "IHDR"
      ? { width: at(16, 4), height: at(20, 4) }
      : undefined;
  if (kind === "image/webp") {
    const way = body.toString("latin1", 12, 16);
    if (way === "VP8X") return { width: at(24, 3, true) + 1, height: at(27, 3, true) + 1 };
    if (way === "VP8 ")
      return { width: at(26, 2, true) & 0x3fff, height: at(28, 2, true) & 0x3fff };
    if (way !== "VP8L" || body[20] !== 0x2f) return undefined;
    const both = at(21, 4, true);
    return { width: (both & 0x3fff) + 1, height: ((both >>> 14) & 0x3fff) + 1 };
  }
  // C0 to CF hold the size, except for three that hold tables.
  const frame = partsOf(body)?.parts.find(
    ([part]) => part >= 0xc0 && part <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(part),
  );
  return frame && { height: at(frame[1] + 5, 2), width: at(frame[1] + 7, 2) };
}
