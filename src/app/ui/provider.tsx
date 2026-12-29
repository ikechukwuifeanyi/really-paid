import { Landmark, Mail, Webhook } from "lucide-react";
import type { Drawn } from "../../connections/contract.ts";
import { CONNECTORS } from "../../receiving/connectors.ts";

/** A company's own logo, on the ground it was drawn for. The name beside it says the same in words. */
export const Drawing = ({ from: [x, y] = [0, 0], size: [wide, high], shapes }: Drawn) => (
  <span className="provider" aria-hidden="true">
    <svg viewBox={`${x} ${y} ${wide} ${high}`} role="presentation">
      {shapes.map(({ path, fill }) => (
        <path
          key={path}
          d={path}
          fill={fill === "ink" ? "currentColor" : fill}
          fillRule="evenodd"
        />
      ))}
    </svg>
  </span>
);

/** What a connection is, at a glance: the company behind it, a bank account, or a tool of one's own. */
export function Provider({ connector }: { connector: string }) {
  const logo = CONNECTORS.get(connector)?.logo;
  if (logo) return <Drawing {...logo} />;
  return (
    <span className="provider plain" aria-hidden="true">
      {connector === "statement" ? (
        <Landmark size={22} />
      ) : CONNECTORS.get(connector)?.mail ? (
        <Mail size={22} />
      ) : (
        <Webhook size={22} />
      )}
    </span>
  );
}
