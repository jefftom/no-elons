/**
 * Link previews: the card under a post that links somewhere.
 *
 * We fetch the page, not the reader, so reading a post tells the linked site
 * nothing. Nobody supplies a card by hand either: a post names a link, and the
 * card is whatever we saw there.
 */
import { and, desc, eq, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import { firstLink, previewableUrl } from "@/lib/links";
import { db } from "../db";
import { linkPreviews, posts } from "../db/schema";
import { discard, eraseLater, eraseNow } from "../erasure";
import { storeLinkImage, type StoredLinkImage } from "../media";
import { readImage, readPage } from "../page-card";
import type { Network } from "../safe-fetch";
import { toLinkView, type LinkView } from "../views";

type PreviewRow = typeof linkPreviews.$inferSelect;

const HOUR = 3_600_000;
/** How long a look counts as current. Failures are retried sooner: sites have bad minutes. */
const FRESH_MS = 24 * HOUR;
const RETRY_MS = 10 * 60_000;
/** Well past FRESH_MS, so nothing is swept while it can still be attached. */
const UNUSED_MS = 48 * HOUR;
const PAGE_MS = 5_000;
const IMAGE_MS = 5_000;
/** Per process. Past this, posts simply go without a card. */
const MAX_AT_ONCE = 20;

/** On globalThis because Next bundles route handlers and actions apart, and each would get its own copy. */
const globalForLinks = globalThis as unknown as { __noelonsLinks?: Map<string, Promise<PreviewRow>> };
const underway = (globalForLinks.__noelonsLinks ??= new Map());

function isOurs(url: string): boolean {
  const own = process.env.PUBLIC_URL;
  return !!own && URL.canParse(own) && new URL(own).hostname === new URL(url).hostname;
}

async function look(url: string, network?: Network) {
  let page: Awaited<ReturnType<typeof readPage>>;
  try {
    page = await readPage(url, AbortSignal.timeout(PAGE_MS), network);
  } catch {
    return null; // refused, unreachable, too slow, not a page: all the same to the reader
  }
  if (!page) return null;
  let image: StoredLinkImage | null = null;
  if (page.card.image) {
    try {
      image = await storeLinkImage(await readImage(page.card.image, AbortSignal.timeout(IMAGE_MS), network));
    } catch {
      /* a card without a picture is still a card */
    }
  }
  return { ...page, image };
}

async function fetchPreview(url: string, network?: Network): Promise<PreviewRow> {
  const found = await look(url, network);
  try {
    const [row] = await db
      .insert(linkPreviews)
      .values({
        url,
        finalUrl: found?.url ?? url,
        title: found?.card.title ?? null,
        description: found?.card.description ?? "",
        imageKey: found?.image?.key,
        imageWidth: found?.image?.width,
        imageHeight: found?.image?.height,
        imageColor: found?.image?.color,
      })
      .returning();
    return row;
  } catch (err) {
    await discard([found?.image?.key]);
    throw err;
  }
}

async function loadPreview(raw: string, network?: Network): Promise<PreviewRow | null> {
  const url = previewableUrl(raw);
  if (!url || isOurs(url)) return null;

  const [latest] = await db.select().from(linkPreviews).where(eq(linkPreviews.url, url)).orderBy(desc(linkPreviews.id)).limit(1);
  if (latest && Date.now() - latest.createdAt.getTime() < (latest.title ? FRESH_MS : RETRY_MS)) return latest;

  // The composer and the post it becomes often ask at the same time. Look once.
  const already = underway.get(url);
  if (already) return already;
  if (underway.size >= MAX_AT_ONCE) return null;
  const job = fetchPreview(url, network).finally(() => underway.delete(url));
  underway.set(url, job);
  void sweepOccasionally();
  return job;
}

/** The card for a link, or null if there's nothing to show. Never says why, so it can't be used to probe networks. */
export async function getLinkPreview(raw: string, options: { network?: Network } = {}): Promise<LinkView | null> {
  const row = await loadPreview(raw, options.network);
  return row && toLinkView(row);
}

/**
 * Give a post the card for its first link. A post shows one attachment, so
 * photos and quotes win. Safe to repeat, and to run long after posting.
 */
export async function attachLinkPreview(postId: string, options: { network?: Network } = {}): Promise<void> {
  const [post] = await db.select().from(posts).where(eq(posts.id, postId));
  if (!post || post.deletedAt || post.repostOfId || post.mediaCount > 0 || post.quoteOfId || post.linkPreviewId) return;
  const url = firstLink(post.body);
  const row = url ? await loadPreview(url, options.network) : null;
  if (!row?.title) return;
  await db
    .update(posts)
    .set({ linkPreviewId: row.id })
    // The post may have been edited or deleted while we were out.
    .where(and(eq(posts.id, postId), eq(posts.body, post.body), isNull(posts.deletedAt)));
}

/** Forget previews that no post uses: drafts never posted, posts since deleted, failures. */
export async function sweepLinkPreviews(now = new Date()): Promise<number> {
  const unused = db
    .select({ id: linkPreviews.id })
    .from(linkPreviews)
    .where(
      and(
        lt(linkPreviews.createdAt, new Date(now.getTime() - UNUSED_MS)),
        notExists(db.select({ one: sql`1` }).from(posts).where(eq(posts.linkPreviewId, linkPreviews.id))),
      ),
    )
    .limit(500);
  const gone = await db.transaction(async (tx) => {
    const rows = await tx.delete(linkPreviews).where(inArray(linkPreviews.id, unused)).returning({ key: linkPreviews.imageKey });
    await eraseLater(tx, rows.map((r) => r.key));
    return rows;
  });
  await eraseNow(gone.map((g) => g.key));
  return gone.length;
}

let sweptAt = Date.now();
async function sweepOccasionally() {
  if (Date.now() - sweptAt < HOUR) return;
  sweptAt = Date.now();
  await sweepLinkPreviews().catch((err) => console.error("[link preview] sweep failed", err));
}
