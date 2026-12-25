/**
 * Copies the photos in MEDIA_DIR to the bucket in your settings, for moving to
 * one. It tries the bucket out first, and if it's interrupted it can be run
 * again: it only sends what isn't there yet. Stop the site while it runs, and
 * don't run it again once the site uses the bucket: that would bring back
 * photos people have deleted since.
 *   npm run media:copy
 */
import { checkSettings } from "../src/server/settings";
import { explainStorageError, tryBucket } from "../src/server/storage/check";
import { copyToBucket } from "../src/server/storage/copy";
import { s3Config, S3Storage } from "../src/server/storage/s3";

function stop(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

const problem = checkSettings(process.env).problems.find((p) => /S3_/.test(p));
if (problem) stop(problem);
const config = s3Config(process.env);
if (!config) stop('No bucket is set up in .env. See "Keeping photos safe" in the README.');
const bucket = new S3Storage(config);
const folder = process.env.MEDIA_DIR ?? "./.data/media";

let access;
try {
  access = await tryBucket(bucket);
} catch (err) {
  stop(explainStorageError(err));
}
if (access === "open") stop("Anyone can read the files in this bucket. Turn off its public access first.");
console.log(`✓ ${config.bucket} works, and it's private`);

let shown = 0;
const result = await copyToBucket(folder, bucket, (done, of) => {
  if (done !== of && Date.now() - shown < 1000) return;
  shown = Date.now();
  console.log(`  ${done} of ${of}`);
}).catch((err: NodeJS.ErrnoException) => stop(err.code === "ENOENT" ? `There's no folder at ${folder}. Is MEDIA_DIR right?` : err.message));

console.log(`✓ ${result.copied} copied, ${result.already} there already`);
if (result.ignored.length) console.log(`  ${result.ignored.length} left out because they aren't photos of ours, like ${result.ignored[0]}`);
if (result.failed.length) stop(`${result.failed.length} didn't copy, like ${result.failed[0].key}. ${explainStorageError(result.failed[0].error)} Run this again to try them.`);
