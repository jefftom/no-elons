import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { canRemoveMember, suggestHandle } from "@/lib/clubs";
import { LIMITS } from "@/lib/limits";
import { db, sql } from "@/server/db";
import { clubs, users } from "@/server/db/schema";
import {
  clubsOf,
  clubStaff,
  createClub,
  findClubs,
  getClub,
  handOverClub,
  joinClub,
  leaveClub,
  letBackIn,
  ordinaryMembers,
  putBackPost,
  removedFromClub,
  removeFromClub,
  setClubClosed,
  setClubInHome,
  setClubMod,
  takeOutPost,
  updateClub,
} from "@/server/services/clubs";
import { exportUserData } from "@/server/services/export";
import { followTopic, resetFeed, saveFeedSettings, setAmount } from "@/server/services/feed-settings";
import { clubFeed, everyoneFeed, getPost, getThread, hashtagFeed, homeFeed, listFeed, loadFeed, newPosts, photosFeed, profileFeed, searchPosts } from "@/server/services/feeds";
import { addListMember, createList } from "@/server/services/lists";
import { dismissReport, openReports, removeClub, reportContent, restoreClub, suspendUser, transparencyLog } from "@/server/services/moderation";
import { createPost, setRepost } from "@/server/services/posts";
import { block, follow, mute } from "@/server/services/relationships";
import { deleteAccount } from "@/server/services/users";
import { dbAvailable, makeUser, PASSWORD, png, truncateAll } from "./helpers";

describe("club addresses and roles", () => {
  it("suggests an address from the name", () => {
    expect(suggestHandle("Maple Street Bakers")).toBe("maple_street_bakers");
    expect(suggestHandle("  Café — Montréal! ")).toBe("cafe_montreal");
    expect(suggestHandle("Lena's Birders")).toBe("lenas_birders");
    expect(suggestHandle("a".repeat(29) + " club")).toBe("a".repeat(29));
    expect(suggestHandle("選挙")).toBe("");
  });

  it("knows who can remove whom", () => {
    expect(canRemoveMember("owner", "mod")).toBe(true);
    expect(canRemoveMember("owner", "member")).toBe(true);
    expect(canRemoveMember("mod", "member")).toBe(true);
    for (const [by, target] of [["mod", "mod"], ["mod", "owner"], ["owner", "owner"], ["member", "member"], [null, "member"]] as const) {
      expect(canRemoveMember(by, target), `${by} → ${target}`).toBe(false);
    }
  });
});

const bodies = (page: { items: { post: { body: string } }[] }) => page.items.map((i) => i.post.body);
const post = (author: { id: string }, body: string, more: Partial<Parameters<typeof createPost>[1]> = {}) => createPost(author.id, { body, ...more });
const words = { name: "Night Bakers", about: "Bread after dark.", rules: "Be kind." };

async function makeClub(owner: { id: string }, handle = "night_bakers", name = words.name) {
  await createClub(owner.id, { ...words, name, handle });
  return (await getClub(handle, owner.id))!;
}

describe.skipIf(!dbAvailable())("clubs", () => {
  beforeEach(truncateAll);

  it("starts a club with you as its owner", async () => {
    const ana = await makeUser("ana");
    expect(await createClub(ana.id, { ...words, handle: " Night_Bakers " })).toBe("night_bakers");
    const club = (await getClub("NIGHT_bakers", ana.id))!;
    expect(club).toMatchObject({ name: "Night Bakers", about: "Bread after dark.", rules: "Be kind.", memberCount: 1, closed: false, membership: { role: "owner", inHome: true } });
    expect((await getClub("night_bakers", null))!.membership).toBeNull();
    expect((await clubStaff(club.id)).map((m) => [m.username, m.clubRole, m.role])).toEqual([[ana.username, "owner", "user"]]);
    expect(await getClub("nope", ana.id)).toBeNull();
  });

  it("turns down bad names, taken addresses and people who can't start one", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    await makeClub(ana);
    const start = (who: { id: string }, change: object) => createClub(who.id, { ...words, handle: "other", ...change });
    await expect(start(bo, { handle: "Night_Bakers" })).rejects.toThrow(/already a club/);
    await expect(start(bo, { handle: "new" })).rejects.toThrow(/reserved/);
    for (const handle of ["ab", "has space", "../admin", "x".repeat(31), ""]) await expect(start(bo, { handle }), handle).rejects.toThrow(/address/);
    await expect(start(bo, { name: "  " })).rejects.toThrow(/name/);
    await expect(start(bo, { name: "x".repeat(LIMITS.clubNameChars + 1) })).rejects.toThrow(/name/i);
    await expect(start(bo, { about: "x".repeat(LIMITS.clubAboutChars + 1) })).rejects.toThrow(/about/);
    await expect(start(bo, { rules: "x".repeat(LIMITS.clubRulesChars + 1) })).rejects.toThrow(/rules/);
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, bo.id));
    await expect(start(bo, {})).rejects.toThrow(/right now/);
  });

  it("caps how many clubs one person can own, even all at once", async () => {
    const ana = await makeUser("ana");
    const tries = await Promise.allSettled(Array.from({ length: LIMITS.clubsOwned + 3 }, (_, i) => createClub(ana.id, { ...words, handle: `club_${i}` })));
    expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(LIMITS.clubsOwned);
    expect(await clubsOf(ana.id)).toHaveLength(LIMITS.clubsOwned);
  });

  it("counts members once each, however they join and leave", async () => {
    const [ana, bo, cy] = [await makeUser("ana"), await makeUser("bo"), await makeUser("cy")];
    const club = await makeClub(ana);
    const size = async () => (await getClub(club.handle, null))!.memberCount;
    await Promise.all([joinClub(bo.id, club.id), joinClub(bo.id, club.id), joinClub(cy.id, club.id)]);
    expect(await size()).toBe(3);
    await Promise.all([leaveClub(bo.id, club.id), leaveClub(bo.id, club.id)]);
    expect(await size()).toBe(2);
    await expect(leaveClub(ana.id, club.id)).rejects.toThrow(/own this club/);
    expect(await size()).toBe(2);
  });

  it("lists clubs by size, and finds them by name, address or topic", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    const small = await makeClub(ana, "small", "Small 100% Club");
    const big = await makeClub(ana, "trams", "Tram Fans");
    await joinClub(bo.id, big.id);
    const names = async (q?: string) => (await findClubs(q)).map((c) => c.name);
    expect(await names()).toEqual(["Tram Fans", "Small 100% Club"]);
    expect(await names("tram")).toEqual(["Tram Fans"]);
    expect(await names("BREAD")).toHaveLength(2);
    expect(await names("100%")).toEqual(["Small 100% Club"]);
    expect(await names("_")).toEqual([]);
    await setClubClosed(ana.id, small.id, true);
    expect(await names()).toEqual(["Tram Fans"]);
    expect((await clubsOf(ana.id)).map((c) => c.name)).toEqual(["Small 100% Club", "Tram Fans"]);
  });

  it("only lets members post and reply", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    const club = await makeClub(ana);
    const first = await post(ana, "loaf one", { clubId: club.id });
    await expect(post(bo, "hi", { clubId: club.id })).rejects.toThrow("Join Night Bakers to post in it.");
    await expect(post(bo, "nice", { replyToId: first })).rejects.toThrow("Join Night Bakers to reply in it.");
    await joinClub(bo.id, club.id);
    await post(bo, "nice", { replyToId: first });
    await post(bo, "my loaf", { clubId: club.id });
    expect(bodies(await clubFeed(club.id, null, null))).toEqual(["my loaf", "loaf one"]);
    const thread = (await getThread(first, bo.id, null))!;
    expect(thread.replies.map((r) => r.post.club?.name)).toEqual(["Night Bakers"]);

    await setClubClosed(ana.id, club.id, true);
    await expect(post(ana, "late", { clubId: club.id })).rejects.toThrow(/closed/);
    await expect(post(ana, "late", { replyToId: first })).rejects.toThrow(/closed/);
    await expect(joinClub((await makeUser("cy")).id, club.id)).rejects.toThrow(/closed/);
    await setClubClosed(ana.id, club.id, false);
    await post(ana, "back", { clubId: club.id });
  });

  it("ignores a club you name on a reply, and uses the one the conversation is in", async () => {
    const ana = await makeUser("ana");
    const club = await makeClub(ana);
    const outside = await post(ana, "outside");
    const reply = await post(ana, "still outside", { replyToId: outside, clubId: club.id });
    expect((await getPost(reply, ana.id))!.club).toBeNull();
  });

  it("keeps club posts inside the club, except where you went looking", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    const club = await makeClub(ana);
    await follow(bo.id, ana.id);
    const list = await createList(bo.id, { name: "l", description: "", isPrivate: false });
    await addListMember(bo.id, list, ana.username);
    const id = await post(ana, "rye tonight #rye", { clubId: club.id, media: [{ data: await png(), alt: "" }] });

    expect(bodies(await homeFeed(bo.id, null))).toEqual([]);
    expect(bodies(await everyoneFeed(null, null))).toEqual([]);
    expect(bodies(await listFeed(list, bo.id, null))).toEqual([]);
    expect((await photosFeed(null, "everyone", null)).posts).toEqual([]);
    expect((await photosFeed(bo.id, "following", null)).posts).toEqual([]);

    expect(bodies(await homeFeed(ana.id, null))).toEqual(["rye tonight #rye"]);
    expect(bodies(await profileFeed(ana.id, bo.id, "posts", null))).toEqual(["rye tonight #rye"]);
    expect(bodies(await hashtagFeed("rye", bo.id, null))).toEqual(["rye tonight #rye"]);
    expect(bodies(await searchPosts("tonight", bo.id, null))).toEqual(["rye tonight #rye"]);

    // Someone they follow shares it, and it travels like any repost.
    const cy = await makeUser("cy");
    await follow(bo.id, cy.id);
    await setRepost(cy.id, id, true);
    const [shared] = (await homeFeed(bo.id, null)).items;
    expect(shared).toMatchObject({ why: { kind: "repost" }, post: { club: { name: "Night Bakers", joined: false, canModerate: false } } });
  });

  it("brings your clubs into Home, once each and in order, until you say otherwise", async () => {
    const [ana, bo, cy] = [await makeUser("ana"), await makeUser("bo"), await makeUser("cy")];
    const [bread, trams] = [await makeClub(ana), await makeClub(ana, "trams", "Tram Fans")];
    for (const c of [bread, trams]) await joinClub(bo.id, c.id);
    await follow(bo.id, cy.id);
    await post(ana, "one", { clubId: bread.id });
    await post(cy, "two");
    const three = await post(ana, "three #rye", { clubId: trams.id });
    await post(ana, "a reply", { replyToId: three });
    await followTopic(bo.id, "rye");

    const home = await homeFeed(bo.id, null);
    expect(home.items.map((i) => [i.post.body, i.why?.kind])).toEqual([["three #rye", "club"], ["two", "follow"], ["one", "club"]]);
    // Same thing, a page at a time.
    const paged: string[] = [];
    for (let cursor: string | null = null, i = 0; i < 5; i++) {
      const page = await homeFeed(bo.id, cursor, 1);
      paged.push(...bodies(page));
      if (!(cursor = page.nextCursor)) break;
    }
    expect(paged).toEqual(["three #rye", "two", "one"]);
    expect((await newPosts({ feed: "home" }, bo.id, home.items[2].key)).count).toBe(2);

    await setClubInHome(bo.id, trams.id, false);
    expect((await homeFeed(bo.id, null)).items.map((i) => [i.post.body, i.why?.kind])).toEqual([["three #rye", "topic"], ["two", "follow"], ["one", "club"]]);
    await expect(setClubInHome(cy.id, trams.id, false)).rejects.toThrow(/Join/);

    await resetFeed(bo.id);
    expect(bodies(await homeFeed(bo.id, null))).toEqual(["two"]);
    expect((await clubsOf(bo.id)).map((c) => c.inHome)).toEqual([false, false]);
  });

  it("applies your other choices to club posts too", async () => {
    const [ana, bo, cy] = [await makeUser("ana"), await makeUser("bo"), await makeUser("cy")];
    const club = await makeClub(ana);
    for (const u of [bo, cy]) await joinClub(u.id, club.id);
    await post(ana, "plain loaf", { clubId: club.id });
    await post(ana, "season finale spoilers", { clubId: club.id });
    await post(cy, "from cy", { clubId: club.id });
    await saveFeedSettings(bo.id, { today: true, reposts: true, replies: true, text: true, photos: true, videos: true, links: true, hiddenWords: "spoilers" });
    expect(bodies(await homeFeed(bo.id, null))).toEqual(["from cy", "plain loaf"]);
    await mute(bo.id, cy.id);
    expect(bodies(await homeFeed(bo.id, null))).toEqual(["plain loaf"]);
    expect(bodies(await clubFeed(club.id, bo.id, null))).toEqual(["season finale spoilers", "plain loaf"]);
    await follow(bo.id, ana.id);
    await setAmount(bo.id, ana.id, "daily");
    await post(ana, "today's one");
    // One a day means one, and a club post doesn't use it up.
    expect(bodies(await homeFeed(bo.id, null))).toEqual(["today's one"]);
    await saveFeedSettings(bo.id, { today: true, reposts: true, replies: true, text: false, photos: true, videos: true, links: true, hiddenWords: "" });
    expect(bodies(await homeFeed(bo.id, null))).toEqual([]);
  });

  it("hides people you've blocked from each other in a club", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    const club = await makeClub(ana);
    await joinClub(bo.id, club.id);
    await post(bo, "from bo", { clubId: club.id });
    await block(ana.id, bo.id);
    expect(bodies(await clubFeed(club.id, ana.id, null))).toEqual([]);
    expect(bodies(await clubFeed(club.id, null, null))).toEqual(["from bo"]);
  });

  it("lets mods take a post out, where its author keeps it", async () => {
    const [ana, bo, cy] = [await makeUser("ana"), await makeUser("bo"), await makeUser("cy")];
    const club = await makeClub(ana);
    for (const u of [bo, cy]) await joinClub(u.id, club.id);
    await setClubMod(ana.id, club.id, bo.id, true);
    const id = await post(cy, "buy my course", { clubId: club.id });
    const reply = await post(cy, "seriously", { replyToId: id });

    await expect(takeOutPost(cy.id, id, "")).rejects.toThrow(/owner and mods/);
    expect((await getPost(id, bo.id))!.club).toMatchObject({ canModerate: true, joined: true, takenOut: false });
    await takeOutPost(bo.id, id, "  Not about bread. ");
    await takeOutPost(bo.id, id, "twice");
    expect(bodies(await clubFeed(club.id, null, null))).toEqual([]);
    expect(bodies(await homeFeed(ana.id, null))).toEqual([]);
    const [onProfile] = (await profileFeed(cy.id, null, "posts", null)).items;
    expect(onProfile.post.club).toMatchObject({ takenOut: true, canModerate: false });
    const log = (await transparencyLog(null, { clubId: club.id })).items;
    expect(log.filter((e) => e.action === "club_take_out_post")).toMatchObject([{ publicNote: "Not about bread.", subjectUsername: "", club: { handle: "night_bakers", name: "Night Bakers" } }]);

    // On its own now, so anyone can answer it, and that answer isn't in the club.
    const outsider = await makeUser("dee");
    const answer = await post(outsider, "how much?", { replyToId: id });
    expect((await getPost(answer, null))!.club).toBeNull();

    await putBackPost(ana.id, id);
    expect(bodies(await clubFeed(club.id, null, null))).toEqual(["buy my course"]);
    // Replies can be taken out too, and leave the conversation.
    await takeOutPost(ana.id, reply, "");
    const thread = (await getThread(id, null, null))!;
    expect([...thread.selfThread.map((p) => p.body), ...thread.replies.map((r) => r.post.body)]).toEqual(["how much?"]);
    await expect(takeOutPost(ana.id, await post(ana, "outside"), "")).rejects.toThrow(/isn't in a club/);
  });

  it("removes people, keeps them out, and lets them back in", async () => {
    const [ana, bo, cy, dee] = [await makeUser("ana"), await makeUser("bo"), await makeUser("cy"), await makeUser("dee")];
    const club = await makeClub(ana);
    for (const u of [bo, cy, dee]) await joinClub(u.id, club.id);
    for (const u of [bo, cy]) await setClubMod(ana.id, club.id, u.id, true);

    await expect(removeFromClub(dee.id, club.id, bo.id)).rejects.toThrow(/owner and mods/);
    await expect(removeFromClub(bo.id, club.id, cy.id)).rejects.toThrow(/Only the owner/);
    await expect(removeFromClub(bo.id, club.id, ana.id)).rejects.toThrow(/nobody can remove the owner/);
    await removeFromClub(bo.id, club.id, dee.id);
    expect(await getClub(club.handle, dee.id)).toMatchObject({ membership: null, shutOut: true, memberCount: 3 });
    await expect(joinClub(dee.id, club.id)).rejects.toThrow(/can't rejoin/);
    expect((await removedFromClub(bo.id, club.id)).map((u) => u.username)).toEqual([dee.username]);
    await expect(removedFromClub(dee.id, club.id)).rejects.toThrow(/owner and mods/);
    const log = (await transparencyLog(null)).items;
    expect(log[0]).toMatchObject({ action: "club_remove_member", subjectUsername: "" });
    expect(log.filter((e) => e.action === "club_add_mod").map((e) => e.subjectUsername).sort()).toEqual([bo.username, cy.username].sort());

    await letBackIn(ana.id, club.id, dee.id);
    await joinClub(dee.id, club.id);
    expect((await getClub(club.handle, dee.id))!.membership).toEqual({ role: "member", inHome: true });
  });

  it("only shows who's in a club to people in it", async () => {
    const [ana, bo, cy, out] = [await makeUser("ana"), await makeUser("bo"), await makeUser("cy"), await makeUser("out")];
    const club = await makeClub(ana);
    for (const u of [cy, bo]) await joinClub(u.id, club.id);
    await expect(ordinaryMembers(club.id, out.id, null)).rejects.toThrow(/Only members/);
    const first = await ordinaryMembers(club.id, ana.id, null, 1);
    expect(first.items.map((m) => m.username)).toEqual([bo.username]);
    expect((await ordinaryMembers(club.id, bo.id, first.next, 1)).items.map((m) => m.username)).toEqual([cy.username]);
  });

  it("changes hands", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    const club = await makeClub(ana);
    await joinClub(bo.id, club.id);
    await expect(handOverClub(ana.id, club.id, bo.id)).rejects.toThrow(/mod first/);
    await setClubMod(ana.id, club.id, bo.id, true);
    await expect(handOverClub(bo.id, club.id, bo.id)).rejects.toThrow(/owner can/);
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, bo.id));
    await expect(handOverClub(ana.id, club.id, bo.id)).rejects.toThrow(/suspended/);
    await db.update(users).set({ suspendedAt: null }).where(eq(users.id, bo.id));
    await handOverClub(ana.id, club.id, bo.id);
    expect((await clubStaff(club.id)).map((m) => [m.username, m.clubRole])).toEqual([[bo.username, "owner"], [ana.username, "mod"]]);
    await leaveClub(ana.id, club.id);
    await expect(updateClub(ana.id, club.id, words)).rejects.toThrow(/owner and mods/);
    await updateClub(bo.id, club.id, { ...words, name: "Dawn Bakers" });
    expect((await getClub(club.handle, null))!.name).toBe("Dawn Bakers");
  });

  it("finds a new owner when the old one deletes their account, or closes", async () => {
    const [ana, bo, cy, dee] = [await makeUser("ana"), await makeUser("bo"), await makeUser("cy"), await makeUser("dee")];
    const [club, alone, plain] = [await makeClub(ana), await makeClub(ana, "alone", "Just Me"), await makeClub(ana, "plain", "No Mods")];
    for (const u of [bo, cy, dee]) await joinClub(u.id, club.id);
    await joinClub(dee.id, plain.id);
    await setClubMod(ana.id, club.id, cy.id, true);
    await post(ana, "gone soon", { clubId: club.id });
    await post(bo, "still here", { clubId: club.id });
    await deleteAccount(ana.id, ana.username, PASSWORD);

    expect((await clubStaff(club.id)).map((m) => [m.username, m.clubRole])).toEqual([[cy.username, "owner"]]);
    expect(await getClub(club.handle, null)).toMatchObject({ memberCount: 3, closed: false });
    expect(bodies(await clubFeed(club.id, null, null))).toEqual(["still here"]);
    expect((await clubStaff(plain.id)).map((m) => m.username)).toEqual([dee.username]);
    expect(await getClub(alone.handle, null)).toMatchObject({ memberCount: 0, closed: true });
    expect((await transparencyLog(null, { clubId: club.id })).items[0]).toMatchObject({ action: "club_new_owner", subjectUsername: cy.username });
  });

  it("can be reported and taken down by NoElons' moderators", async () => {
    const [ana, bo, mod] = [await makeUser("ana"), await makeUser("bo"), await makeUser("mod")];
    await db.update(users).set({ role: "moderator" }).where(eq(users.id, mod.id));
    const club = await makeClub(ana);
    await joinClub(bo.id, club.id);
    const id = await post(bo, "hello", { clubId: club.id });
    await expect(reportContent(ana.id, { clubId: club.id }, { rule: "spam", details: "" })).rejects.toThrow(/your own club/);
    await reportContent(bo.id, { clubId: club.id }, { rule: "spam", details: "All adverts." });
    const [report] = (await openReports(mod.id, null)).items;
    expect(report).toMatchObject({ post: null, subject: { username: ana.username }, club: { name: "Night Bakers", removed: false }, sameTargetCount: 1 });

    await expect(removeClub(bo.id, club.handle, "spam", "")).rejects.toThrow();
    await removeClub(mod.id, club.handle, "spam", "Nothing but adverts.");
    expect((await openReports(mod.id, null)).items).toEqual([]);
    expect(await getClub(club.handle, bo.id)).toBeNull();
    expect(await getClub(club.handle, mod.id, { showRemoved: true })).toMatchObject({ removed: true, removalRule: "spam" });
    await expect(loadFeed({ feed: "club", club: club.handle }, bo.id, null)).rejects.toThrow(/isn't available/);
    expect(await findClubs()).toEqual([]);
    expect(await clubsOf(bo.id)).toEqual([]);
    expect(bodies(await homeFeed(ana.id, null))).toEqual([]);
    // The post is still its author's, and people can carry on talking.
    expect((await getPost(id, null))!.club).toBeNull();
    await post(ana, "so what now", { replyToId: id });
    await expect(post(bo, "more", { clubId: club.id })).rejects.toThrow(/isn't available/);
    await expect(setClubMod(ana.id, club.id, bo.id, true)).rejects.toThrow(/isn't available/);
    // The log says what happened, but doesn't repeat the name.
    expect((await transparencyLog(null)).items[0]).toMatchObject({ action: "remove_club", rule: "spam", subjectUsername: "", club: { handle: "night_bakers", name: null } });
    await leaveClub(bo.id, club.id);

    await restoreClub(mod.id, club.handle, "Sorry.");
    expect(bodies(await clubFeed((await getClub(club.handle, null))!.id, null, null))).toEqual(["hello"]);
  });

  it("keeps a club's report open when its owner is suspended", async () => {
    const [ana, bo, mod] = [await makeUser("ana"), await makeUser("bo"), await makeUser("mod")];
    await db.update(users).set({ role: "moderator" }).where(eq(users.id, mod.id));
    const club = await makeClub(ana);
    await reportContent(bo.id, { clubId: club.id }, { rule: "spam", details: "" });
    await reportContent(bo.id, { userId: ana.id }, { rule: "spam", details: "" });
    await suspendUser(mod.id, ana.id, "spam", "");
    const { items } = await openReports(mod.id, null);
    expect(items.map((r) => r.club?.handle)).toEqual([club.handle]);
    await dismissReport(mod.id, items[0].id);
    expect((await openReports(mod.id, null)).items).toEqual([]);
    expect((await clubStaff(club.id)).length).toBe(0);
  });

  it("puts your clubs in your data export", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    const club = await makeClub(ana);
    await joinClub(bo.id, club.id);
    await setClubInHome(bo.id, club.id, false);
    const id = await post(bo, "mine", { clubId: club.id });
    await takeOutPost(ana.id, id, "");
    const data = (await exportUserData(bo.id, "https://noelons.test"))!;
    expect(data.clubs).toEqual([{ handle: "night_bakers", name: "Night Bakers", role: "member", inHome: false }]);
    expect(data.posts[0].club).toEqual({ handle: "night_bakers", takenOutAt: expect.any(String) });
  });

  it("can't end up with two owners", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    const club = await makeClub(ana);
    await joinClub(bo.id, club.id);
    await expect(sql`update club_members set role = 'owner' where user_id = ${bo.id}`).rejects.toThrow();
    expect(await db.select().from(clubs)).toHaveLength(1);
  });
});
