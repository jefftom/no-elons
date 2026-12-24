import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { setRole } from "@/server/services/moderation";
import { createPost } from "@/server/services/posts";
import { block, follow, whoToFollow } from "@/server/services/relationships";
import { dbAvailable, makeUser, truncateAll } from "./helpers";

describe.skipIf(!dbAvailable())("who to follow", () => {
  beforeEach(truncateAll);

  async function poster(prefix = "p") {
    const u = await makeUser(prefix);
    await createPost(u.id, { body: "hello" });
    return u;
  }
  const names = async (viewerId: string | null, limit = 10) => (await whoToFollow(viewerId, limit)).map((u) => u.username);

  it("suggests people with something to read, and never staff, the suspended, the blocked or yourself", async () => {
    const me = await poster("me");
    const [good, staff, gone, blocked] = [await poster("good"), await poster("staff"), await poster("gone"), await poster("blocked")];
    await makeUser("silent");
    await setRole(staff.username, "moderator");
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, gone.id));
    await block(me.id, blocked.id);
    expect(await names(me.id)).toEqual([good.username]);
  });

  it("applies the same rules to friends of friends, and puts them first", async () => {
    const [me, friend] = [await makeUser("me"), await poster("friend")];
    const [popular, theirs, silent, staff] = [await poster("popular"), await poster("theirs"), await makeUser("silent"), await poster("staff")];
    await setRole(staff.username, "admin");
    for (let i = 0; i < 3; i++) await follow((await makeUser("fan")).id, popular.id);
    await follow(me.id, friend.id);
    for (const u of [theirs, silent, staff]) await follow(friend.id, u.id);
    expect(await names(me.id)).toEqual([theirs.username, popular.username]);
  });

  it("stops suggesting someone once you follow them", async () => {
    const [me, a, b] = [await makeUser("me"), await poster("a"), await poster("b")];
    await follow(me.id, a.id);
    expect(await names(me.id)).toEqual([b.username]);
    expect((await names(null)).sort()).toEqual([a.username, b.username].sort());
  });
});
