import { expect, test } from "vitest";
import paystack from "../connectors/paystack/connector.ts";
import samples from "../connectors/paystack/samples.ts";
import { ARRIVED } from "../src/connections/samples.ts";

const body = samples.messages[0]?.body ?? "";
const sale = JSON.parse(body);
const refund = JSON.parse(samples.messages[2]?.body ?? "");
const read = (message: object) =>
  paystack.translate(Buffer.from(JSON.stringify(message)), undefined, ARRIVED);
const change = (message: { data: object }, data: object) =>
  read({ ...message, data: { ...message.data, ...data } });

const header = (now: number, secret = "whsec_made-up") =>
  samples.sign?.(body, { signingSecret: secret }, now)["paystack-signature"] ?? "";
const holds = (signature: string, now = ARRIVED, name = "paystack-signature") =>
  paystack.verify?.(Buffer.from(body), new Headers({ [name]: signature }), samples.secrets, now);

test("a message is good for 300 seconds either way, and no longer", () => {
  const good = header(ARRIVED);
  for (const away of [-300_000, 0, 300_000]) expect(holds(good, ARRIVED + away)).toBe(true);
  for (const away of [-300_001, 300_001, 86_400_000])
    expect(holds(good, ARRIVED + away)).toBe(false);
  // Moving the time to look new breaks the signature, because the time is signed too.
  expect(holds(good.replace(/t=\d+/, `t=${ARRIVED / 1000 + 60}`))).toBe(false);
});

test("either signature is enough while the secret is being replaced", () => {
  const [good, other] = [header(ARRIVED), header(ARRIVED, "whsec_older")];
  const [, theirs] = other.split(",");
  const [time, ours] = good.split(",");
  expect(holds(other)).toBe(false);
  expect(holds(`${time},${theirs},${ours}`)).toBe(true);
  expect(holds(`${time}, new=field, ${ours}`)).toBe(true);
  for (const broken of [
    "",
    "t=",
    `${ours}`,
    `${time}`,
    `${time},v1=`,
    `${time},v1=whk_1:zz`,
    `t=1e9,${ours}`,
  ])
    expect(holds(broken), broken).toBe(false);
});

test("the older signature is refused, because it needs a key that can move money", () => {
  expect(holds(header(ARRIVED), ARRIVED, "x-paystack-signature")).toBe(false);
});

test.each([
  ["test mode", sale, { domain: "test" }, "test payment"],
  ["neither real nor a test", sale, { domain: undefined }, "real or a test"],
  ["a refund in test mode", refund, { domain: "test" }, "test payment"],
  ["no payment number", sale, { reference: "" }, "count it twice"],
  ["no date", sale, { paid_at: null }, "date"],
  ["an amount with a fraction", sale, { amount: 1000.5 }, "amount"],
  ["a fee that makes no sense", sale, { fees: "some" }, "fee"],
  ["a refund of an unknown payment", refund, { transaction_reference: null }, "which payment"],
])("is explained, and not counted: %s", (_, message, data, why) => {
  const { reports, problems } = change(message, data);
  expect(reports).toEqual([]);
  expect(problems[0]?.why).toContain(why);
});

test("news that a payment is going back names the payment", () => {
  const { reference } = sale.data;
  const dispute = {
    domain: "live",
    status: "awaiting-merchant-feedback",
    transaction: { reference },
  };
  const pending = { ...refund.data, status: "pending", refund_reference: null };
  for (const message of [
    { event: "charge.dispute.create", data: dispute },
    { event: "refund.pending", data: pending },
    { event: "refund.processing", data: pending },
    { event: "refund.needs-attention", data: pending },
  ])
    expect(read(message), message.event).toMatchObject({
      reports: [],
      problems: [{ back: reference }],
    });
  // A refund that failed left the money here, and tests are never counted.
  expect(read({ event: "refund.failed", data: pending }).problems).toEqual([]);
  const test = read({ event: "refund.pending", data: { ...pending, domain: "test" } });
  expect(test.problems[0]?.back).toBeUndefined();
});

test("a dispute is pointed out, and an unknown event is explained", () => {
  for (const event of ["charge.dispute.create", "something.new"]) {
    const { reports, problems } = read({ ...sale, event });
    expect(reports).toEqual([]);
    expect(problems).toHaveLength(1);
  }
});

test("a refund without its own number still counts, with a warning", () => {
  const { reports, problems } = change(refund, { refund_reference: null });
  expect(reports).toMatchObject([{ kind: "reversal", amount: 300050n, part: undefined }]);
  expect(problems[0]?.why).toContain("only one refund");
});
