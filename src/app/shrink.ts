/** Enough to read small handwriting on a full page. */
const LONGEST_SIDE = 2000;

/**
 * Draws a photo again, smaller. It then costs less to send from a phone and to read, and holds nothing of
 * where or when it was taken. A file that this browser can't draw is sent as it is.
 */
export async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
    const by = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(picture.width * by);
    canvas.height = Math.round(picture.height * by);
    const pen = canvas.getContext("2d");
    if (!pen) return file;
    // What is see-through would become black.
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const drawn = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    return drawn ?? file;
  } catch {
    return file;
  }
}
