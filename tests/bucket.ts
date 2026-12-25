/** Buckets to test with: a pretend one that can misbehave, and a real server if one is running. */
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { AwsClient } from "aws4fetch";
import { S3Storage, type S3Config } from "@/server/storage/s3";

export const SECRET = "test-secret";

/**
 * Keeps files in memory and answers like S3. It asks for a signature but
 * doesn't check it: that's what the real server is for.
 */
export async function pretendBucket() {
  const files = new Map<string, Buffer>();
  const requests: string[] = [];
  /** Set to answer instead of the bucket. Return false to let it answer after all. */
  let interfere: ((res: ServerResponse, n: number) => boolean | void) | null = null;
  let open = false;

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      requests.push(`${req.method} ${req.url}`);
      if (interfere && interfere(res, requests.length) !== false) return;
      const fail = (status: number, code: string) => res.writeHead(status, { "Content-Type": "application/xml" }).end(`<Error><Code>${code}</Code></Error>`);
      if (!req.headers.authorization?.startsWith("AWS4-HMAC-SHA256 ") && !open) return fail(403, "AccessDenied");
      if (!req.url!.startsWith("/photos/")) return fail(404, "NoSuchBucket");
      const key = req.url!.slice("/photos/".length);
      const file = files.get(key);
      if (req.method === "PUT") files.set(key, Buffer.concat(chunks));
      if (req.method === "DELETE") files.delete(key);
      if (req.method === "PUT") return res.writeHead(200).end();
      if (req.method === "DELETE") return res.writeHead(204).end();
      if (!file) return fail(404, "NoSuchKey");
      const [, from, to] = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
      if (from || to) {
        const start = from ? Number(from) : file.length - Number(to);
        const part = file.subarray(start, from && to ? Number(to) + 1 : undefined);
        if (!part.length) return fail(416, "InvalidRange");
        return res.writeHead(206, { "Content-Length": part.length, "Content-Range": `bytes ${start}-${start + part.length - 1}/${file.length}` }).end(part);
      }
      res.writeHead(200, { "Content-Length": file.length }).end(req.method === "HEAD" ? undefined : file);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: S3Config = {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    bucket: "photos",
    region: "auto",
    accessKeyId: "test-key",
    secretAccessKey: SECRET,
  };
  return {
    config,
    files,
    requests,
    storage: new S3Storage(config, 1),
    interfere: (how: typeof interfere) => void (interfere = how),
    letAnyoneIn: (yes: boolean) => void (open = yes),
    reset() {
      files.clear();
      requests.length = 0;
      interfere = null;
      open = false;
    },
    async stop() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

/**
 * A real storage server, which checks every signature. CI always has one.
 * Elsewhere it's optional: `docker compose --profile bucket up -d bucket`, then
 * TEST_S3_ENDPOINT=http://localhost:7070 npm test
 */
export const realBucketConfig = (): S3Config | null => {
  const endpoint = process.env.TEST_S3_ENDPOINT;
  if (!endpoint && process.env.CI) throw new Error("TEST_S3_ENDPOINT isn't set, so photos in a bucket would go untested.");
  return endpoint ? { endpoint, bucket: "noelons-test", region: "us-east-1", accessKeyId: "test-key", secretAccessKey: SECRET } : null;
};

export async function makeBucket({ endpoint, bucket, ...keys }: S3Config): Promise<void> {
  const res = await new AwsClient({ ...keys, service: "s3" }).fetch(`${endpoint}/${bucket}`, { method: "PUT" });
  const text = await res.text();
  if (!res.ok && !/BucketAlready/.test(text)) throw new Error(`Couldn't make a bucket to test with: ${res.status} ${text}`);
}
