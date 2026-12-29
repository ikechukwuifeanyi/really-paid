import type { Account, Answered, GoingSamples } from "../../src/connections/going.ts";

/** A made-up account, in the shape Zoho describes. See guide.md. */
const [ID, SECRET, CODE, LASTING] = ["1000.MADEUPCLIENT", "madeupsecret", "1000.code", "1000.last"];
const BUSINESS = "10234695";
const json = (status: number, body: object): Answered => ({ status, body: JSON.stringify(body) });
const fine = (body: object, status = 200) => json(status, { code: 0, message: "success", ...body });

type Line = { name: string; rate: number; quantity: number };
type Quote = {
  estimate_id: string;
  estimate_number: string;
  status: string;
  reference_number: string;
  customer_name: string;
  total: number;
};

export function account({ businesses = [BUSINESS], currency = "NGN", tax = 0 } = {}): Account {
  const customers: { contact_id: string; contact_name: string; contact_type: string }[] = [
    // Close, but another person.
    { contact_id: "460000000026049", contact_name: "Ada Obi Stores", contact_type: "customer" },
  ];
  const quotes: Quote[] = [];
  let used = false;
  const answer: Account["answer"] = ({ method, url, headers, body }) => {
    const query = url.searchParams;
    if (url.origin === "https://accounts.zoho.com" && url.pathname === "/oauth/v2/token") {
      if (
        method !== "POST" ||
        query.get("client_id") !== ID ||
        query.get("client_secret") !== SECRET
      )
        return json(200, { error: "invalid_client" });
      const first = query.get("grant_type") === "authorization_code";
      const right = first
        ? query.get("code") === CODE && !used
        : query.get("refresh_token") === LASTING;
      if (!right) return json(200, { error: "invalid_code" });
      used ||= first;
      return json(200, {
        ...{ access_token: "1000.pass", ...(first && { refresh_token: LASTING }) },
        ...{ api_domain: "https://www.zohoapis.com", token_type: "Bearer", expires_in: 3600 },
      });
    }
    if (url.origin !== "https://www.zohoapis.com") return json(404, { code: 5, message: "No" });
    if (headers.authorization !== "Zoho-oauthtoken 1000.pass")
      return json(401, { code: 14, message: "The authentication value you entered is invalid." });
    const path = url.pathname.replace("/books/v3/", "");
    if (path === "organizations")
      return fine({
        organizations: businesses.map((organization_id) => ({
          ...{ organization_id, name: "Made-up Shop", currency_code: currency },
          ...{ is_default_org: false, is_org_active: true, plan_name: "STANDARD" },
        })),
      });
    if (!businesses.includes(query.get("organization_id") ?? ""))
      return json(400, { code: 6041, message: "This user is not associated with the company" });
    const given = method === "POST" ? JSON.parse(body) : {};
    if (path === "contacts" && method === "GET") {
      const name = (query.get("contact_name") ?? "").toLowerCase();
      return fine({
        contacts: customers.filter((c) => c.contact_name.toLowerCase().includes(name)),
        page_context: { page: 1, per_page: 200, has_more_page: false },
      });
    }
    if (path === "contacts") {
      const contact = {
        ...{ contact_id: `98200000056700${customers.length}`, contact_name: given.contact_name },
        contact_type: given.contact_type,
      };
      customers.push(contact);
      return fine({ message: "The contact has been created", contact }, 201);
    }
    if (path !== "estimates") return json(404, { code: 5, message: "No" });
    if (method === "GET")
      return fine({
        estimates: quotes.filter((q) =>
          q.reference_number.includes(query.get("reference_number") ?? ""),
        ),
        page_context: { page: 1, per_page: 200, has_more_page: false },
      });
    const customer = customers.find((c) => c.contact_id === given.customer_id);
    const lines: Line[] = given.line_items ?? [];
    if (!customer || !lines.length || lines.some((l) => l.rate < 0 || l.quantity <= 0 || !l.name))
      return json(400, { code: 15, message: "Please check the values you entered." });
    const sum = lines.reduce((all, { rate, quantity }) => all + rate * quantity, 0);
    const quote: Quote = {
      ...{ estimate_id: `98200000056800${quotes.length}`, status: "draft" },
      ...{ estimate_number: `QT-${String(quotes.length + 1).padStart(6, "0")}` },
      ...{ reference_number: given.reference_number, customer_name: customer.contact_name },
      total: sum * (given.is_inclusive_tax ? 1 : 1.075) + (given.adjustment ?? 0) + tax,
    };
    quotes.push(quote);
    // Their long numbers sometimes come without quotes.
    return fine(
      { message: "The estimate has been created", estimate: { ...quote, line_items: lines } },
      201,
    );
  };
  return {
    answer,
    holds: () =>
      quotes.map(({ reference_number, customer_name, total }) => ({
        ...{ reference: reference_number, customer: customer_name, naira: total },
      })),
  };
}

const samples: GoingSamples = {
  given: { region: "com", client: ID, secret: SECRET, lasting: CODE },
  wrong: [
    { given: { lasting: "1000.old" }, says: "key" },
    { given: { secret: "another" }, says: "key" },
    { given: { business: "999" }, says: "Organization ID" },
  ],
  account,
};
export default samples;
