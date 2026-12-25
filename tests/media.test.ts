import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { GET } from "@/app/media/[...key]/route";
import { getViewer } from "@/server/auth/viewer";
import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { limitedPeople, setAmount } from "@/server/services/feed-settings";
import { addListMember, createList, getListMembers } from "@/server/services/lists";
import { suspendUser, unsuspendUser } from "@/server/services/moderation";
import { follow } from "@/server/services/relationships";
import { getUserById, updateProfile } from "@/server/services/users";
import { storage } from "@/server/storage";
import { dbAvailable, makeUser, png, truncateAll } from "./helpers";

// Who's asking comes from a cookie, and there's no request here.
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/viewer", async (original) => ({ ...(await original<object>()), getViewer: vi.fn(async () => null) }));

const load = async (key: string, userId?: string) => {
  vi.mocked(getViewer).mockResolvedValue(userId ? await getUserById(userId) : null);
  const res = await GET(new Request("http://x"), { params: Promise.resolve({ key: key.split("/") }) });
  return { status: res.status, cache: res.headers.get("Cache-Control") };
};
const PUBLIC = { status: 200, cache: "public, max-age=86400" };
const HIDDEN = { status: 404, cache: "no-store" };

describe.skipIf(!dbAvailable())("a suspended account's picture and banner", () => {
  beforeEach(truncateAll);

  async function setup() {
    const [mod, member, bad] = [await makeUser("mod"), await makeUser("member"), await makeUser("bad")];
    await db.update(users).set({ role: "moderator" }).where(eq(users.id, mod.id));
    await updateProfile(bad.id, { displayName: "SLUR name", bio: "SLUR bio", location: "", website: "" }, { avatar: await png(), banner: await png() });
    const { avatarKey, bannerKey } = (await getUserById(bad.id))!;
    return { mod, member, bad, keys: [avatarKey!, bannerKey!] };
  }

  it("stop loading, and come back if the suspension is lifted", async () => {
    const { mod, member, bad, keys } = await setup();
    for (const key of keys) expect(await load(key)).toEqual(PUBLIC);

    await suspendUser(mod.id, bad.id, "hate", "");
    for (const key of keys) {
      expect(await load(key)).toEqual(HIDDEN);
      expect(await load(key, member.id)).toEqual(HIDDEN);
    }

    await unsuspendUser(mod.id, bad.id, "");
    for (const key of keys) expect(await load(key)).toEqual(PUBLIC);
  });

  it("still load for moderators, in a copy no shared cache may keep", async () => {
    const { mod, bad, keys } = await setup();
    await suspendUser(mod.id, bad.id, "hate", "");
    for (const key of keys) expect(await load(key, mod.id)).toEqual({ status: 200, cache: "private, no-store" });
  });

  it("aren't shown to someone who picked them, for a list or to see less of", async () => {
    const { mod, member, bad } = await setup();
    const list = await createList(member.id, { name: "Friends", description: "", isPrivate: true });
    await addListMember(member.id, list, bad.username);
    await follow(member.id, bad.id);
    await setAmount(member.id, bad.id, "daily");
    const before = { displayName: "SLUR name", avatarUrl: expect.any(String) };
    expect(await getListMembers(list)).toMatchObject([{ ...before, bio: "SLUR bio" }]);
    expect(await limitedPeople(member.id)).toMatchObject([before]);

    await suspendUser(mod.id, bad.id, "hate", "");
    // Still there, so they can be taken off again.
    const after = { id: bad.id, username: bad.username, displayName: bad.username, avatarUrl: null };
    expect(await getListMembers(list)).toMatchObject([{ ...after, bio: "" }]);
    expect(await limitedPeople(member.id)).toMatchObject([{ ...after, amount: "daily" }]);
  });

  it("only load while someone is using them", async () => {
    const key = "a/2026/12/leftover.webp";
    await storage.put(key, await png(), "image/webp");
    expect(await load(key)).toEqual(HIDDEN);
    await storage.delete(key);
  });
});
