"use client";

import { useLinkStatus } from "next/link";

/** Inside a link: a thin line along the top while its screen is still being fetched. */
export const Going = () => (useLinkStatus().pending ? <span className="going" /> : null);
