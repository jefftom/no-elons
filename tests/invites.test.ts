import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { invites, users } from "@/server/db/schema";
import { exportUserData } from "@/server/services/export";
import { setRole, suspendUser, transparencyLog } from "@/server/services/moderation";
import { listNotifications } from "@/server/services/notifications";
import { block, getRelationship } from "@/server/services/relationships";
import { cancelInvite, createInvite, getSignupMode, inviteFrom, invitedBy, listInvites, setSignupMode, signUp } from "@/server/services/signups";
import { createUser, deleteAccount, getUserById } from "@/server/services/users";
import { LIMITS } from "@/lib/limits";
import { dbAvailable, makeUser, truncateAll } from "./helpers";

describe.skipIf(!dbAvailable())("who can join", () => {
  let n = 0;
  beforeEach(truncateAll);

  const details = (username = `new${++n}`) => ({ username, displayName: "New", email: `${username}@example.com`, password: "a-strong-password" });
  const join = (code: string | null = null, input = details()) => signUp(input, code);
  async function admin() {
    const u = await makeUser("admin");
    await setRole(u.username, "admin");
    return (await getUserById(u.id))!;
  }
  async function invite(userId: string, people = 1) {
    await createInvite(userId, people);
    return (await listInvites((await getUserById(userId))!)).open[0];
  }
  const uses = async (id: string) => (await db.select().from(invites).where(eq(invites.id, id)))[0].uses;

  it("starts out open, and does what the admin picked after that", async () => {
    const boss = await admin();
    const { code, id } = await invite(boss.id, 5);
    expect(await getSignupMode()).toBe("open");
    await join();

    await setSignupMode(boss.id, "invite");
    await expect(join()).rejects.toThrow("need an invite");
    await expect(join("wrong")).rejects.toThrow("already been used");
    await join(code);

    await setSignupMode(boss.id, "closed");
    await expect(join()).rejects.toThrow("isn't taking new members");
    await expect(join(code)).rejects.toThrow("isn't taking new members");
    expect(await uses(id)).toBe(1);

    await setSignupMode(boss.id, "open");
    await join();
    await join("wrong"); // Anyone can join, so a dead link shouldn't stop them.
  });

  it("lets only an admin choose, and publishes each change without naming them", async () => {
    const boss = await admin();
    const mod = await makeUser("mod");
    await setRole(mod.username, "moderator");
    const before = (await transparencyLog(null)).items.length;
    await expect(setSignupMode(mod.id, "closed")).rejects.toThrow("Only admins");
    await expect(setSignupMode((await makeUser()).id, "closed")).rejects.toThrow("Only admins");
    await expect(setSignupMode(boss.id, "whenever")).rejects.toThrow("Choose who can join");
    expect(await getSignupMode()).toBe("open");

    await setSignupMode(boss.id, "invite");
    await setSignupMode(boss.id, "invite");
    const { items } = await transparencyLog(null);
    expect(items).toHaveLength(before + 1);
    expect(items[0]).toMatchObject({ action: "change_signups", publicNote: "New members need an invite now." });
    expect(JSON.stringify(items[0])).not.toContain(boss.username);
  });

  it("gives the last place to one of two people who press Join together", async () => {
    const host = await makeUser("host");
    const { code, id } = await invite(host.id);
    await setSignupMode((await admin()).id, "invite");
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => join(code)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await uses(id)).toBe(1);
    expect(await inviteFrom(code)).toBeNull();
  });

  it("doesn't use up an invite when the sign-up fails", async () => {
    const host = await makeUser("host");
    const { code, id } = await invite(host.id);
    await expect(join(code, details(host.username))).rejects.toThrow("taken");
    expect(await uses(id)).toBe(0);
    await join(code);
  });

  it("starts them out following whoever invited them, who hears about it", async () => {
    const host = await makeUser("host");
    const { code } = await invite(host.id);
    expect((await inviteFrom(code))?.username).toBe(host.username);
    const guest = await join(code);
    expect((await getRelationship(guest.id, host.id)).following).toBe(true);
    expect((await listNotifications(host.id, null)).items).toHaveLength(1);
    expect((await listInvites(host)).joined.map((u) => u.username)).toEqual([guest.username]);
    expect(await invitedBy(guest.id)).toBe(host.username);
    expect(await invitedBy(host.id)).toBeNull();
    expect(await exportUserData(guest.id, "https://noelons.example")).toMatchObject({ profile: { invitedBy: host.username } });
    expect(await exportUserData(host.id, "https://noelons.example")).toMatchObject({ invites: [{ peopleJoined: 1 }] });
  });

  it("holds members to their limit, even asking many times at once", async () => {
    const host = await makeUser("host");
    await Promise.allSettled(Array.from({ length: LIMITS.invitesPerMember + 3 }, () => createInvite(host.id)));
    const { open, left } = await listInvites(host);
    expect(open).toHaveLength(LIMITS.invitesPerMember);
    expect(left).toBe(0);
    await expect(createInvite(host.id)).rejects.toThrow("used all your invites");

    // A used one is gone for good. A cancelled one comes back.
    await join(open[0].code);
    await cancelInvite(host.id, open[0].id);
    expect((await listInvites(host)).left).toBe(0);
    await cancelInvite(host.id, open[1].id);
    expect((await listInvites(host)).left).toBe(1);
    expect(await inviteFrom(open[1].code)).toBeNull();
  });

  it("only makes links for a group for admins, and stops them if that changes", async () => {
    const host = await makeUser("host");
    await expect(createInvite(host.id, 2)).rejects.toThrow("one person each");
    const boss = await admin();
    for (const people of [0, -1, 1.5, NaN, LIMITS.peoplePerInvite + 1]) await expect(createInvite(boss.id, people)).rejects.toThrow("1 to 100");
    const { code } = await invite(boss.id, 50);
    await Promise.all([join(code), join(code), join(code)]);
    expect((await listInvites(boss)).open[0]).toMatchObject({ uses: 3, maxUses: 50 });
    await setRole(boss.username, "user");
    expect(await inviteFrom(code)).toBeNull();
  });

  it("doesn't let one member cancel another's", async () => {
    const [host, other] = [await makeUser("host"), await makeUser("other")];
    const { id, code } = await invite(host.id);
    await cancelInvite(other.id, id);
    expect(await inviteFrom(code)).not.toBeNull();
  });

  it("asks members to confirm their address before inviting", async () => {
    const unconfirmed = await createUser(details());
    await expect(createInvite(unconfirmed.id)).rejects.toThrow("Confirm your email");
  });

  it("stops a suspended member's invites", async () => {
    const boss = await admin();
    const host = await makeUser("host");
    const { code } = await invite(host.id);
    await setSignupMode(boss.id, "invite");
    await suspendUser(boss.id, host.id, "spam", "");
    expect(await inviteFrom(code)).toBeNull();
    await expect(join(code)).rejects.toThrow("already been used");
    await expect(createInvite(host.id)).rejects.toThrow("not found");
  });

  it("hides someone from their inviter once they block them, and forgets the link if the inviter leaves", async () => {
    const host = await makeUser("host");
    const guest = await join((await invite(host.id)).code);
    await block(guest.id, host.id);
    expect((await listInvites(host)).joined).toEqual([]);
    await deleteAccount(host.id, host.username, "a-strong-password");
    expect((await getUserById(guest.id))?.inviteId).toBeNull();
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("still welcomes them if the follow doesn't work", async () => {
    const host = await makeUser("host");
    const { code } = await invite(host.id);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const relationships = await import("@/server/services/relationships");
    const follow = vi.spyOn(relationships, "follow").mockRejectedValue(new Error("no"));
    const guest = await join(code);
    expect(log).toHaveBeenCalledWith("[invite] couldn't follow the inviter:", "no");
    follow.mockRestore();
    log.mockRestore();
    expect((await getRelationship(guest.id, host.id)).following).toBe(false);
    expect(await invitedBy(guest.id)).toBe(host.username);
  });
});
