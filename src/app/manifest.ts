import type { MetadataRoute } from "next";
import { FILE_KINDS } from "../core/files.ts";

/** Lets a phone keep it on its first screen, like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Really Paid",
    short_name: "Really Paid",
    description: "See which orders are really paid.",
    start_url: "/",
    display: "standalone",
    background_color: "#f5f8f0",
    theme_color: "#2c4f34",
    // On Android, "Share" in a chat then offers Really Paid, once it is on the first screen.
    share_target: {
      action: "/orders/shared",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        ...{ text: "text", url: "url" },
        files: [{ name: "file", accept: [...FILE_KINDS] }],
      } as { text: string; url: string },
    },
    icons: [192, 512].map((size) => ({
      src: `/icon-${size}.png`,
      sizes: `${size}x${size}`,
      type: "image/png",
    })),
  };
}
