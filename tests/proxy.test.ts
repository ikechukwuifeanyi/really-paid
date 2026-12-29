import { unstable_doesMiddlewareMatch as passes } from "next/experimental/testing/server.js";
import { expect, test } from "vitest";
import { config } from "../src/proxy.ts";

/** Next.js cuts what passes through the proxy at 10 MB, so files and messages must go around it. */
test("files and messages go around the proxy, and pages pass through it", () => {
  const id = "0198f3a0-0000-7000-8000-000000000001";
  const through = (url: string) => passes({ config, nextConfig: {}, url });
  for (const path of [`/connections/${id}/files`, "/lists/products/files", "/in/made-up-code"])
    expect(through(path), path).toBe(false);
  for (const path of [
    "/",
    "/lists/products",
    `/connections/${id}`,
    `/connections/${id}/files/${id}`,
  ])
    expect(through(path), path).toBe(true);
});
