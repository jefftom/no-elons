import { LIMITS } from "@/lib/limits";
import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { addPiece, dropVideo, videoStatus } from "@/server/services/videos";
import { respond } from "../../respond";

type Context = { params: Promise<{ id: string }> };

async function who() {
  const viewer = await getViewer();
  if (!viewer) throw new AppError("Sign in to do that.", "forbidden");
  return viewer.id;
}

/** Reads the whole body, but stops at `max` whatever its sender said it would be. */
async function read(request: Request, max: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (let next; reader && !(next = await reader.read()).done; ) {
    if ((size += next.value.length) > max) {
      await reader.cancel();
      throw new AppError("That piece is too big.");
    }
    parts.push(next.value);
  }
  return Buffer.concat(parts);
}

/** One piece of the file, as the whole body. `?from=` is where it goes. */
export function PUT(request: Request, { params }: Context) {
  return respond(async () => {
    const [me, { id }] = [await who(), await params];
    const from = Number(new URL(request.url).searchParams.get("from"));
    return addPiece(me, id, from, await read(request, LIMITS.videoPieceBytes));
  });
}

/** How it's getting on. */
export function GET(_request: Request, { params }: Context) {
  return respond(async () => videoStatus(await who(), (await params).id));
}

/** Not wanted after all. */
export function DELETE(_request: Request, { params }: Context) {
  return respond(async () => {
    await dropVideo(await who(), (await params).id);
    return { ok: true };
  });
}
