import { readSought, type Sought } from "../../../core/customer.ts";
import { MOST, PIECES, type Pick, type PieceKind } from "../../../db/customers.ts";
import { text, UUID } from "../../form-data.ts";

const isKind = (kind: string): kind is PieceKind => (PIECES as readonly string[]).includes(kind);

/** What was ticked, and who was looked for. */
export function chosen(form: FormData): { picks: Pick[]; sought: Sought } {
  const picks = form
    .getAll("pick")
    .slice(0, MOST * PIECES.length)
    .flatMap((one): Pick[] => {
      const [, kind = "", id = "", place = ""] =
        /^([a-z]+):([0-9a-f-]{36})(:\d{1,6})?$/.exec(typeof one === "string" ? one : "") ?? [];
      const whole = isKind(kind) && UUID.test(id) && (kind === "line") === (place !== "");
      return whole ? [{ kind, id: `${id}${place}` }] : [];
    });
  const read = readSought(text(form, "name", 200), text(form, "phone", 40));
  return { picks, sought: "sought" in read ? read.sought : { name: "" } };
}
