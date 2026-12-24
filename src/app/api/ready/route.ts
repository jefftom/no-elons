import { connection } from "next/server";
import { databaseReady } from "@/server/health";

/** Can it serve pages, database included? If not, send visitors elsewhere, but restarting won't help. */
export async function GET() {
  await connection();
  const ok = await databaseReady();
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
