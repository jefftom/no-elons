/**
 * RFC 9562 UUIDv7: 48-bit unix-ms timestamp + random bits.
 * Ids sort by creation time, which lets every list in the app paginate with
 * a simple `id < cursor` keyset instead of OFFSET.
 */
export function uuidv7(timestampMs: number = Date.now()): string {
  // The global, not node:crypto: browser code shares this file, and that import would drag in a 400 KB stand-in.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let ts = BigInt(Math.max(0, Math.floor(timestampMs)));
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(ts & 0xffn);
    ts >>= 8n;
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Extract the creation time encoded in a UUIDv7. */
export function uuidv7Timestamp(id: string): number {
  return parseInt(id.replace(/-/g, "").slice(0, 12), 16);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Cursors are just the last id seen; validate before they reach SQL. */
export function parseCursor(value: unknown): string | null {
  return isUuid(value) ? value.toLowerCase() : null;
}

/** The cursor for a page that starts with this post instead of the one after it. */
export function startingAt(id: string): string {
  const next = (BigInt(`0x${id.replace(/-/g, "")}`) + 1n).toString(16).padStart(32, "0");
  return next.length > 32 ? id : next.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
