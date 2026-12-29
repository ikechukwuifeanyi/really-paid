/** Is the program running? It asks nothing else, so a slow database can't cause a restart loop. */
export const dynamic = "force-dynamic";
export const GET = () => Response.json({ status: "ok" });
