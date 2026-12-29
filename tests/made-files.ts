import { crc32, deflateSync } from "node:zlib";

/** Made-up PDFs and photos, written by hand, so that no real order is ever in a test. */
type At = [x: number, y: number, words: string];

/** Pages of placed words. A page without any stands for a scan. `more` goes into the first object. */
export function pdf(pages: At[][], more = ""): Buffer {
  const objects = [
    `<</Type/Catalog/Pages 2 0 R${more}>>`,
    `<</Type/Pages/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}]/Count ${pages.length}>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>",
  ];
  pages.forEach((page, i) => {
    const drawn = page.length
      ? page.map(
          ([x, y, words]) =>
            `BT /F1 12 Tf ${x} ${y} Td (${words.replaceAll(/[()\\]/g, "\\$&")}) Tj ET`,
        )
      : ["0.8 g 50 50 400 700 re f"];
    const text = drawn.join("\n");
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`,
      `<</Length ${text.length}>>\nstream\n${text}\nendstream`,
    );
  });
  let file = "%PDF-1.4\n";
  const places = objects.map((object, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(at).padStart(10, "0")} 00000 n \n`;
  });
  const end = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${end}\n%%EOF`;
  return Buffer.from(file, "latin1");
}

/** A purchase order as programs write one: all the products first, and then all the numbers. */
export const PURCHASE_ORDER = pdf([
  [
    ...([
      [50, 780, "Purchase order 0117"],
      [50, 740, "Rice 50kg"],
      [50, 720, "Milo refill"],
      [300, 740, "2 bags"],
      [300, 720, "3"],
    ] as At[]),
  ],
]);
export const SCAN = pdf([[]]);

/** One grey picture of this size. */
export function png(width: number, height: number): Buffer {
  const part = (name: string, body: Buffer) => {
    const all = Buffer.concat([Buffer.from(name), body]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(body.length);
    sum.writeUInt32BE(crc32(all));
    return Buffer.concat([size, all, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.writeUInt8(8, 8);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    part("IHDR", head),
    part("IDAT", deflateSync(Buffer.alloc((width + 1) * height, 0x80))),
    part("IEND", Buffer.alloc(0)),
  ]);
}

/** One grey dot. */
const DOT = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);
const part = (kind: number, body: Buffer) => {
  const head = Buffer.from([0xff, kind, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
/** What a phone writes beside a photo. Here, that it lies on its side, and a made-up place and remark. */
const NOTES = Buffer.concat([
  Buffer.from("Exif\0\0", "latin1"),
  Buffer.from("49492a0008000000010012010300010000000600000000000000", "hex"),
  Buffer.from("GPS 6.5244 N 3.3792 E", "latin1"),
]);
export const PHOTO = Buffer.concat([
  ...[
    DOT.subarray(0, 2),
    part(0xe1, NOTES),
    part(0xfe, Buffer.from("Ada's phone")),
    DOT.subarray(2),
  ],
  Buffer.from("a second file after the end"),
]);
