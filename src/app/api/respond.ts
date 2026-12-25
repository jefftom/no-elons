import { AppError } from "@/server/errors";

const STATUS: Record<AppError["code"], number> = {
  invalid: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  unavailable: 503,
};

/** Answers depend on who's asking, so nothing in between may keep a copy. */
const headers = { "Cache-Control": "private, no-store" };

export async function respond(load: () => Promise<object>): Promise<Response> {
  try {
    return Response.json(await load(), { headers });
  } catch (err) {
    if (err instanceof AppError) return Response.json({ error: err.message }, { status: STATUS[err.code], headers });
    console.error("[api] unexpected error", err);
    return Response.json({ error: "Something went wrong on our side." }, { status: 500, headers });
  }
}
