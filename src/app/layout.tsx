import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { isDemo } from "../db/people.ts";
import { database } from "../db/pool.ts";
import { Copilot } from "./copilot/copilot.tsx";
import { readPlace } from "./copilot/place.ts";
import { fonts } from "./fonts.ts";
import { BAR, readTheme } from "./theme.ts";
import { Said } from "./ui/toast.tsx";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/parts.css";
import "./styles/screens.css";
import "./styles/copilot.css";

/** Every page depends on who is asking, so none may be made ahead of time and shared. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Really Paid",
  description: "See which orders are really paid.",
  robots: { index: false, follow: false }, // each copy is a private business tool
  appleWebApp: { title: "Really Paid" },
};
const chosenTheme = async () => readTheme((await cookies()).get("theme")?.value);
export async function generateViewport(): Promise<Viewport> {
  const theme = await chosenTheme();
  return {
    themeColor: (["light", "dark"] as const).map((one) => ({
      media: `(prefers-color-scheme: ${one})`,
      color: BAR[theme === "device" ? one : theme],
    })),
  };
}

export default async function Layout({ children }: { children: ReactNode }) {
  const place = readPlace((await cookies()).get("copilot")?.value);
  return (
    <html lang="en" className={fonts} data-theme={await chosenTheme()}>
      <body>
        {(await isDemo(database())) && (
          <aside className="demo" aria-label="About this copy">
            <p>
              <strong>Demo.</strong> Nothing here is real, so press anything.
            </p>
          </aside>
        )}
        <Copilot place={place}>
          {children}
          <Said />
        </Copilot>
      </body>
    </html>
  );
}
