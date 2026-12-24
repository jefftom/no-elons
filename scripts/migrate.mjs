// Applies SQL migrations from ./drizzle. Plain JS so it also runs inside the
// slim production image (no TypeScript toolchain there).
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.DATABASE_URL && process.env.NODE_ENV === "production") {
  console.error("✗ DATABASE_URL is missing. Set it to your Postgres connection string.");
  process.exit(1);
}
const url = process.env.DATABASE_URL ?? "postgres://noelons:noelons@localhost:5432/noelons";
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = process.env.MIGRATIONS_DIR ?? path.join(here, "..", "drizzle");

const sql = postgres(url, { max: 1, onnotice: () => {} });
const lock = postgres(url, { max: 1, onnotice: () => {} });
try {
  // Servers starting at the same moment take turns. The lock belongs to a
  // transaction, so it's always let go, and works through a connection pooler.
  await lock.begin(async (tx) => {
    await tx`set local idle_in_transaction_session_timeout = 0`;
    await tx`select pg_advisory_xact_lock(hashtext('noelons:migrate'))`;
    await migrate(drizzle(sql), { migrationsFolder });
  });
  console.log("✓ migrations applied");
} catch (err) {
  console.error("✗ migration failed:", err);
  process.exitCode = 1;
} finally {
  await Promise.all([sql.end(), lock.end()]);
}
