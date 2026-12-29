/** Some words on a page, and where they stand. The last two of `transform` are across and up. */
export type Piece = { str: string; width: number; height: number; transform: number[] };

/**
 * The words of a page in lines, as an eye reads them. A PDF only says where each piece stands: a table is
 * often written column by column, and then a product and its number would end up far apart.
 */
export function wordsOn(pieces: Piece[]): string {
  const placed = pieces
    .filter(({ str }) => str.trim())
    .map(({ str, width, height, transform: at }) => ({
      ...{ str, height: height || 1, x: at[4] ?? 0, y: at[5] ?? 0 },
      end: (at[4] ?? 0) + width,
    }))
    .sort((a, b) => b.y - a.y);
  const lines: (typeof placed)[] = [];
  for (const piece of placed) {
    const line = lines.at(-1);
    const first = line?.[0];
    if (line && first && first.y - piece.y < Math.min(first.height, piece.height) / 2)
      line.push(piece);
    else lines.push([piece]);
  }
  return lines
    .map((line) => {
      let [text, end] = ["", 0];
      for (const { str, x, height, ...piece } of line.sort((a, b) => a.x - b.x)) {
        // A letter may be placed on its own, right after the one before it.
        text += text && x - end > height / 5 ? ` ${str}` : str;
        end = piece.end;
      }
      return text.replaceAll(/\s+/g, " ").trim();
    })
    .join("\n");
}
