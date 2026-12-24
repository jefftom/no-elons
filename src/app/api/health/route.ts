import { connection } from "next/server";

/** Is the server running? If this fails, restarting it helps. It ignores the database on purpose: see /api/ready. */
export async function GET() {
  await connection();
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
