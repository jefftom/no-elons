import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { calendarFile, calendarPage, canChangeEvent, DAY, eventState, eventWhen, fromWallClock, parseTimeZone, wallClock, yourTime } from "@/lib/events";
import { reviveDates } from "@/lib/feed-merge";
import { PLAIN_FEED } from "@/lib/feed-settings";
import { LIMITS } from "@/lib/limits";
import { postCard } from "@/lib/share";
import { eventSchema, type EventInput } from "@/lib/validation";
import { db } from "@/server/db";
import { eventGuests, events, posts, users } from "@/server/db/schema";
import { createClub, getClub, joinClub, leaveClub, putBackPost, removeFromClub, setClubClosed, takeOutPost } from "@/server/services/clubs";
import { cancelEvent, clubEvents, eventGuestList, goingTo, setGoing } from "@/server/services/events";
import { exportUserData } from "@/server/services/export";
import { saveFeedSettings } from "@/server/services/feed-settings";
import { clubFeed, everyoneFeed, getPost, homeFeed, profileFeed } from "@/server/services/feeds";
import { listNotifications, unreadCount } from "@/server/services/notifications";
import { createPost, deletePost, editPost, getRevisions } from "@/server/services/posts";
import { block, follow, mute } from "@/server/services/relationships";
import { deleteAccount } from "@/server/services/users";
import { dbAvailable, makeUser, PASSWORD, truncateAll } from "./helpers";

const NY = "America/New_York";
const HOUR = 3_600_000;
const at = (iso: string) => new Date(iso);

describe("clocks", () => {
  it("turns a clock on a wall into a moment and back", () => {
    for (const [clock, zone, iso] of [
      ["2027-01-03T19:00", NY, "2027-01-04T00:00:00.000Z"],
      ["2027-07-03T19:00", NY, "2027-07-03T23:00:00.000Z"],
      ["2027-01-03T19:00", "Asia/Kolkata", "2027-01-03T13:30:00.000Z"],
      ["2027-01-03T00:15", "Pacific/Auckland", "2027-01-02T11:15:00.000Z"],
      ["2027-01-03T19:00", "UTC", "2027-01-03T19:00:00.000Z"],
      ["2028-02-29T00:00", "Pacific/Kiritimati", "2028-02-28T10:00:00.000Z"],
    ] as const) {
      expect(fromWallClock(clock, zone)?.toISOString(), `${clock} ${zone}`).toBe(iso);
      expect(wallClock(at(iso), zone)).toBe(clock);
    }
    expect(fromWallClock("2027-01-03T19:00:30.5", "UTC")?.toISOString()).toBe("2027-01-03T19:00:00.000Z");
  });

  it("has an answer when the clocks change", () => {
    // Forward at 2:00 on March 14, 2027: 2:30 never happens.
    expect(fromWallClock("2027-03-14T01:59", NY)?.toISOString()).toBe("2027-03-14T06:59:00.000Z");
    expect(fromWallClock("2027-03-14T02:30", NY)?.toISOString()).toBe("2027-03-14T07:30:00.000Z");
    expect(wallClock(at("2027-03-14T07:30:00Z"), NY)).toBe("2027-03-14T03:30");
    expect(fromWallClock("2027-03-14T03:00", NY)?.toISOString()).toBe("2027-03-14T07:00:00.000Z");
    // Back at 2:00 on November 7, 2027: 1:30 happens twice, and we mean the first.
    expect(fromWallClock("2027-11-07T01:30", NY)?.toISOString()).toBe("2027-11-07T05:30:00.000Z");
    expect(fromWallClock("2027-11-07T02:00", NY)?.toISOString()).toBe("2027-11-07T07:00:00.000Z");
    // The same, south of the equator and by half an hour.
    expect(fromWallClock("2027-10-03T02:15", "Australia/Lord_Howe")?.toISOString()).toBe("2027-10-02T15:45:00.000Z");
    expect(fromWallClock("2027-04-04T01:45", "Australia/Lord_Howe")?.toISOString()).toBe("2027-04-03T14:45:00.000Z");
  });

  it("agrees with itself through a year of clocks, in awkward places", () => {
    for (const zone of [NY, "Europe/London", "Africa/Casablanca", "Asia/Kathmandu", "Pacific/Chatham", "America/St_Johns", "Asia/Tehran"]) {
      for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2028, 0, 1); t += 7.25 * HOUR) {
        const clock = wallClock(new Date(t), zone);
        const back = fromWallClock(clock, zone)!;
        expect(wallClock(back, zone), `${zone} ${clock}`).toBe(clock);
        expect(back.getTime()).toBeLessThanOrEqual(t);
      }
    }
  });

  it("turns down what isn't a date or a place", () => {
    for (const bad of ["", "tomorrow", "2027-02-30T10:00", "2027-02-29T10:00", "2027-13-01T10:00", "2027-01-01T25:00", "2027-01-01", "2027-01-01T10:00Z", "02027-01-01T10:00"]) {
      expect(fromWallClock(bad, "UTC"), bad).toBeNull();
    }
    for (const bad of ["", "Mars/Base", "+05:00", "-08", "America/New_York\n", "../etc", "x".repeat(80)]) expect(parseTimeZone(bad), bad).toBeNull();
    expect(parseTimeZone(NY)).toBe(NY);
    expect(parseTimeZone("UTC")).toBe("UTC");
    expect(parseTimeZone("Etc/GMT+5")).toBe("Etc/GMT+5");
  });
});

describe("saying when", () => {
  const now = at("2027-01-02T17:00:00Z"); // Saturday noon in New York
  const e = (start: string, end: string | null = null, timeZone = NY) => ({ startsAt: at(start), endsAt: end ? at(end) : null, timeZone });

  it("uses the event's own clock", () => {
    expect(eventWhen(e("2027-01-09T00:00:00Z"), now)).toBe("Fri, Jan 8 · 7:00 PM EST");
    expect(eventWhen(e("2027-01-09T00:00:00Z", "2027-01-09T02:00:00Z"), now)).toBe("Fri, Jan 8 · 7:00 – 9:00 PM EST");
    expect(eventWhen(e("2027-01-08T15:00:00Z", "2027-01-08T18:30:00Z"), now)).toBe("Fri, Jan 8 · 10:00 AM – 1:30 PM EST");
    expect(eventWhen(e("2027-07-09T00:00:00Z"), now)).toBe("Thu, Jul 8 · 8:00 PM EDT");
  });

  it("says today and tomorrow by the clock there, not here", () => {
    expect(eventWhen(e("2027-01-03T00:00:00Z"), now)).toBe("Today · 7:00 PM EST");
    expect(eventWhen(e("2027-01-03T15:00:00Z"), now)).toBe("Tomorrow · 10:00 AM EST");
    // Noon in New York is already Sunday in Auckland.
    expect(eventWhen(e("2027-01-02T20:00:00Z", null, "Pacific/Auckland"), now)).toBe("Today · 9:00 AM GMT+13");
    expect(eventWhen(e("2027-01-01T20:00:00Z"), now)).toBe("Fri, Jan 1 · 3:00 PM EST");
  });

  it("gives the year when it isn't this one, or when it can't know", () => {
    expect(eventWhen(e("2028-01-09T00:00:00Z"), now)).toBe("Sat, Jan 8, 2028 · 7:00 PM EST");
    expect(eventWhen(e("2027-01-03T00:00:00Z"), null)).toBe("Sat, Jan 2, 2027 · 7:00 PM EST");
  });

  it("keeps a late night to one date, and a weekend to two", () => {
    expect(eventWhen(e("2027-01-09T02:00:00Z", "2027-01-09T07:00:00Z"), now)).toBe("Fri, Jan 8 · 9:00 PM – 2:00 AM EST");
    expect(eventWhen(e("2027-01-08T15:00:00Z", "2027-01-10T21:00:00Z"), now)).toBe("Fri, Jan 8, 10:00 AM – Sun, Jan 10, 4:00 PM EST");
  });

  it("adds your time only when your clock says something else", () => {
    const event = e("2027-01-09T00:00:00Z");
    expect(yourTime(event, now, NY)).toBeNull();
    expect(yourTime(event, now, "America/Toronto")).toBeNull();
    expect(yourTime(event, now, "America/Los_Angeles")).toBe("4:00 PM your time");
    expect(yourTime(event, now, "Europe/London")).toBe("Sat, Jan 9, 12:00 AM your time");
  });

  it("knows what's ahead, on, over and called off", () => {
    const state = (start: string, end: string | null, cancelled = false) => eventState({ ...e(start, end), cancelled }, now);
    expect(state("2027-01-02T17:00:01Z", null)).toBe("ahead");
    expect(state("2027-01-02T17:00:00Z", null)).toBe("on");
    expect(state("2027-01-02T14:00:01Z", null)).toBe("on");
    expect(state("2027-01-02T14:00:00Z", null)).toBe("over");
    expect(state("2027-01-02T10:00:00Z", "2027-01-02T17:30:00Z")).toBe("on");
    expect(state("2027-01-05T10:00:00Z", null, true)).toBe("cancelled");
    expect(calendarPage(e("2027-01-09T00:00:00Z"))).toEqual({ month: "Jan", day: "8" });
    const club = { takenOut: false, closed: false, joined: true };
    const event = { ...e("2027-01-05T10:00:00Z"), cancelled: false };
    expect(canChangeEvent(event, club, now)).toBe(true);
    expect(canChangeEvent({ ...event, cancelled: true }, club, now)).toBe(false);
    expect(canChangeEvent(event, null, now)).toBe(false);
    for (const change of [{ takenOut: true }, { closed: true }, { joined: false }]) expect(canChangeEvent(event, { ...club, ...change }, now)).toBe(false);
  });
});

describe("the calendar file", () => {
  const event = { id: "abc", title: "Bread, cheese; wine", place: "12\\14 Mill Rd", about: "Line one\r\nLine two", url: "https://noelons.test/p/abc", startsAt: at("2027-01-09T00:00:00Z"), endsAt: null, timeZone: NY, revision: 2, cancelled: false };
  const lines = (text: string) => text.replace(/\r\n /g, "").split("\r\n");

  it("says when, where and what, and reminds you an hour before", () => {
    const file = lines(calendarFile(event, at("2027-01-02T17:00:00Z")));
    expect(file).toEqual(expect.arrayContaining(["UID:abc@noelons", "SEQUENCE:2", "DTSTAMP:20270102T170000Z", "DTSTART:20270109T000000Z", "SUMMARY:Bread\\, cheese\\; wine", "LOCATION:12\\\\14 Mill Rd", "DESCRIPTION:Line one\\nLine two\\n\\nhttps://noelons.test/p/abc", "STATUS:CONFIRMED", "TRIGGER:-PT1H"]));
    expect(file.some((l) => l.startsWith("DTEND"))).toBe(false);
    expect(lines(calendarFile({ ...event, endsAt: at("2027-01-09T02:00:00Z") }))).toContain("DTEND:20270109T020000Z");
    const off = lines(calendarFile({ ...event, cancelled: true }));
    expect(off).toContain("STATUS:CANCELLED");
    expect(off).not.toContain("BEGIN:VALARM");
  });

  it("can't be made to say anything else", () => {
    const file = lines(calendarFile({ ...event, title: "Hi\r\nATTENDEE:mailto:x@example.com\u0000", place: "a\nEND:VEVENT" }));
    expect(file.filter((l) => /^(ATTENDEE|END:VEVENT)/.test(l))).toEqual(["END:VEVENT"]);
  });

  it("folds long lines without splitting a letter", () => {
    const about = "パンとチーズ🥖".repeat(40);
    const raw = calendarFile({ ...event, about });
    for (const line of raw.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(raw).not.toContain("\ufffd");
    expect(raw.replace(/\r\n /g, "")).toContain(about);
  });
});

describe("what an event needs", () => {
  const now = at("2027-01-02T17:00:00Z");
  const input: EventInput = { title: " Walk ", place: " The gate ", start: "2027-01-08T19:00", end: "", timeZone: NY };
  const check = (change: Partial<EventInput>, before?: Parameters<typeof eventSchema>[1]) => {
    const r = eventSchema(now, before).safeParse({ ...input, ...change });
    return r.success ? r.data : r.error.issues[0].message;
  };

  it("is a name, a time and a place", () => {
    expect(check({})).toEqual({ title: "Walk", place: "The gate", startsAt: at("2027-01-09T00:00:00Z"), endsAt: null, timeZone: NY });
    expect(check({ title: " " })).toMatch(/name/);
    expect(check({ title: "x".repeat(LIMITS.eventTitleChars + 1) })).toMatch(/80/);
    expect(check({ place: "" })).toMatch(/where/);
    expect(check({ place: "x".repeat(LIMITS.eventPlaceChars + 1) })).toMatch(/120/);
    expect(check({ start: "" })).toMatch(/starts/);
    expect(check({ timeZone: "Mars/Base" })).toMatch(/time zone/);
    expect(check({ end: "later" })).toMatch(/end/);
  });

  it("is ahead of us, but not by years, and doesn't go on forever", () => {
    expect(check({ start: "2027-01-02T12:00" })).toMatch(/future/);
    expect(check({ start: "2027-01-02T12:01" })).toMatchObject({ title: "Walk" });
    expect(check({ start: "2028-01-10T12:00" })).toMatch(/year/);
    expect(check({ end: "2027-01-08T19:00" })).toMatch(/after/);
    expect(check({ end: "2027-01-22T19:00" })).toMatchObject({ title: "Walk" });
    expect(check({ end: "2027-01-22T19:01" })).toMatch(/14 days/);
  });

  it("can be fixed while it's on", () => {
    const before = { title: "Walk", place: "The gate", startsAt: at("2027-01-02T16:00:00Z"), endsAt: null, timeZone: NY };
    expect(check({ start: "2027-01-02T11:00", place: "The café" }, before)).toMatchObject({ place: "The café" });
    expect(check({ start: "2027-01-02T10:59" }, before)).toMatch(/future/);
    expect(check({ start: "2027-01-02T11:00", end: "2027-01-02T11:30" }, before)).toMatch(/over already/);
  });
});

type Person = { id: string; username: string };
/** Tomorrow at 7, or some other number of days away. */
const when = (days = 1, time = "19:00") => `${wallClock(new Date(Date.now() + days * DAY), NY).slice(0, 10)}T${time}`;
const input = (change: Partial<EventInput> = {}): EventInput => ({ title: "Sunrise walk", place: "The gate", start: when(), end: "", timeZone: NY, ...change });

async function setup(...names: string[]) {
  const people = await Promise.all(["ana", ...names].map((n) => makeUser(n)));
  await createClub(people[0].id, { name: "Walkers", handle: "walkers", about: "", rules: "" });
  const club = (await getClub("walkers", null))!;
  for (const p of people.slice(1)) await joinClub(p.id, club.id);
  return { club, people };
}
const make = (who: Person, clubId: string, change: Partial<EventInput> = {}, body = "Bring a coat.") => createPost(who.id, { body, clubId, event: input(change) });
/** Nobody can make one in the past, so make one and move it. */
async function move(id: string, hours: number, length = 1) {
  const startsAt = new Date(Date.now() + hours * HOUR);
  await db.update(events).set({ startsAt, endsAt: null, overAt: new Date(startsAt.getTime() + length * HOUR) }).where(eq(events.postId, id));
}
const count = async (id: string) => (await db.select().from(events).where(eq(events.postId, id)))[0].goingCount;
const titles = (list: { items: Array<{ event: { title: string } }> } | Array<{ event: { title: string } }>) => ("items" in list ? list.items : list).map((p) => p.event.title);
const news = async (who: Person) => (await listNotifications(who.id, null)).items.map((n) => n.type);

describe.skipIf(!dbAvailable())("events in clubs", () => {
  beforeEach(truncateAll);

  it("is a post in the club, with whoever made it going", async () => {
    const { club, people: [ana, bo] } = await setup("bo");
    const id = await make(ana, club.id, { end: when(1, "21:00") });
    const post = (await getPost(id, ana.id))!;
    expect(post.body).toBe("Bring a coat.");
    expect(post.event).toMatchObject({ title: "Sunrise walk", place: "The gate", timeZone: NY, cancelled: false, goingCount: 1, going: true, revision: 0 });
    expect((await getPost(id, bo.id))!.event).toMatchObject({ goingCount: 1, going: false });
    expect((await getPost(id, null))!.event).toMatchObject({ goingCount: 1, going: false });
    expect((await clubFeed(club.id, null, null)).items[0].post.event?.title).toBe("Sunrise walk");
    expect((await everyoneFeed(null, null)).items).toEqual([]);
    expect((await homeFeed(bo.id, null)).items[0].post.event?.title).toBe("Sunrise walk");
    // It doesn't need anything more said about it.
    expect((await getPost(await make(bo, club.id, {}, ""), null))!.event).toBeTruthy();
    const [plain] = (await profileFeed(ana.id, null, "posts", null)).items;
    expect(plain.post.event).toBeTruthy();
    expect((await getPost(await createPost(ana.id, { body: "just words", clubId: club.id }), null))!.event).toBeNull();
  });

  it("belongs to a club, and to someone in it", async () => {
    const { club, people: [ana] } = await setup();
    const zed = await makeUser("zed");
    await expect(createPost(ana.id, { body: "x", event: input() })).rejects.toThrow(/belong to a club/);
    await expect(make(zed, club.id)).rejects.toThrow("Join Walkers to post in it.");
    const first = await make(ana, club.id);
    await expect(createPost(ana.id, { body: "x", replyToId: first, event: input() })).rejects.toThrow(/belong to a club/);
    await expect(createPost(ana.id, { body: "x", quoteOfId: first, clubId: club.id, event: input() })).rejects.toThrow(/belong to a club/);
    await expect(make(ana, club.id, { start: "2020-01-01T10:00" })).rejects.toThrow(/future/);
    await setClubClosed(ana.id, club.id, true);
    await expect(make(ana, club.id)).rejects.toThrow(/closed/);
    expect(await db.select().from(events)).toHaveLength(1);
  });

  it("counts everyone once, however hard they press", async () => {
    const { club, people: [ana, bo, cy] } = await setup("bo", "cy");
    const id = await make(ana, club.id);
    await Promise.all([setGoing(bo.id, id, true), setGoing(bo.id, id, true), setGoing(cy.id, id, true)]);
    expect(await count(id)).toBe(3);
    await Promise.all([setGoing(bo.id, id, false), setGoing(bo.id, id, false)]);
    expect(await count(id)).toBe(2);
    await setGoing(ana.id, id, false);
    expect(await count(id)).toBe(1);
    expect((await getPost(id, cy.id))!.event).toMatchObject({ goingCount: 1, going: true });
  });

  it("won't take a yes from outside the club, across a block, or when there's nothing to go to", async () => {
    const { club, people: [ana, bo, cy] } = await setup("bo", "cy");
    const zed = await makeUser("zed");
    const id = await make(ana, club.id);
    await expect(setGoing(zed.id, id, true)).rejects.toThrow(/Join the club/);
    await block(bo.id, ana.id);
    await expect(setGoing(bo.id, id, true)).rejects.toThrow(/can't interact/);
    await expect(setGoing(cy.id, await createPost(ana.id, { body: "words", clubId: club.id }), true)).rejects.toThrow(/isn't an event/);
    await takeOutPost(ana.id, id, "");
    await expect(setGoing(cy.id, id, true)).rejects.toThrow(/took this event out/);
    await putBackPost(ana.id, id);
    await move(id, -2);
    await expect(setGoing(cy.id, id, true)).rejects.toThrow(/over/);
    await move(id, 5);
    await cancelEvent(ana.id, id);
    await expect(setGoing(cy.id, id, true)).rejects.toThrow(/cancelled/);
    await deletePost(ana.id, id);
    await expect(setGoing(cy.id, id, true)).rejects.toThrow(/isn't available/);
    expect(await db.select().from(eventGuests)).toHaveLength(0);
  });

  it("takes you off what's coming up when you leave, and leaves where you've been", async () => {
    const { club, people: [ana, bo, cy] } = await setup("bo", "cy");
    const [soon, been] = [await make(ana, club.id), await make(ana, club.id, { title: "Last week" })];
    for (const who of [bo, cy]) for (const id of [soon, been]) await setGoing(who.id, id, true);
    await move(been, -48);
    await leaveClub(bo.id, club.id);
    await removeFromClub(ana.id, club.id, cy.id);
    expect(await count(soon)).toBe(1);
    expect(await count(been)).toBe(3);
    // Changing your mind about a thing that's happened doesn't undo it.
    await setGoing(ana.id, been, false);
    expect(await count(been)).toBe(3);
  });

  it("can't leave someone on the list who left at the same moment", async () => {
    const { club, people: [ana, ...rest] } = await setup("bo", "cy", "di", "ed", "flo", "gus");
    const id = await make(ana, club.id);
    await Promise.allSettled(rest.flatMap((p) => [setGoing(p.id, id, true), leaveClub(p.id, club.id)]));
    expect(await db.select().from(eventGuests)).toHaveLength(1);
    expect(await count(id)).toBe(1);
  });

  it("parts two people who block each other", async () => {
    const { club, people: [ana, bo, cy] } = await setup("bo", "cy");
    const [anas, bos] = [await make(ana, club.id), await make(bo, club.id)];
    for (const [who, id] of [[bo, anas], [cy, anas], [ana, bos], [cy, bos]] as const) await setGoing(who.id, id, true);
    await block(ana.id, bo.id);
    expect([await count(anas), await count(bos)]).toEqual([2, 2]);
    expect((await clubEvents(club.id, ana.id)).items.map((p) => p.id)).toEqual([anas]);
    expect((await clubEvents(club.id, bo.id)).items.map((p) => p.id)).toEqual([bos]);
  });

  it("shows members who's going, but never someone they've been blocked by", async () => {
    const { club, people: [ana, bo, cy, di] } = await setup("bo", "cy", "di");
    const zed = await makeUser("zed");
    const id = await make(ana, club.id);
    for (const p of [bo, cy, di]) await setGoing(p.id, id, true);
    const seen = async (who: Person) => (await eventGuestList(id, who.id)).items.map((g) => g.username);
    expect(await seen(ana)).toEqual([ana, bo, cy, di].map((p) => p.username));
    await expect(eventGuestList(id, zed.id)).rejects.toThrow(/Only the club's members/);
    await block(bo.id, cy.id);
    expect(await seen(cy)).toEqual([ana, cy, di].map((p) => p.username));
    const bos = await eventGuestList(id, bo.id);
    expect(bos.items.map((g) => [g.username, g.youBlocked])).toEqual([[ana.username, false], [bo.username, false], [cy.username, true], [di.username, false]]);
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, di.id));
    expect(await seen(ana)).not.toContain(di.username);
    const page = await eventGuestList(id, ana.id, null, 2);
    expect(page.next).toBe(bo.username);
    expect((await eventGuestList(id, ana.id, page.next, 2)).items.map((g) => g.username)).toEqual([cy.username]);
  });

  it("lists what's coming up soonest first, then what's over", async () => {
    const { club, people: [ana, bo] } = await setup("bo");
    const ids: Record<string, string> = {};
    for (const [title, hours] of [["later", 90], ["soon", 3], ["on now", -0.5], ["last week", -170], ["yesterday", -24]] as const) await move((ids[title] = await make(bo, club.id, { title })), hours);
    const list = async (q: Parameters<typeof clubEvents>[2] = {}, who: Person | null = ana) => titles(await clubEvents(club.id, who?.id ?? null, q));
    expect(await list()).toEqual(["on now", "soon", "later"]);
    expect(await list({ past: true })).toEqual(["yesterday", "last week"]);
    const first = await clubEvents(club.id, null, { limit: 2 });
    expect(titles(first)).toEqual(["on now", "soon"]);
    expect(await list({ limit: 2, after: first.next })).toEqual(["later"]);
    const over = await clubEvents(club.id, null, { past: true, limit: 1 });
    expect(await list({ past: true, limit: 1, after: over.next })).toEqual(["last week"]);

    await cancelEvent(bo.id, ids.soon);
    expect(await list()).toEqual(["on now", "soon", "later"]);
    expect(await list({ onlyOn: true })).toEqual(["on now", "later"]);
    await takeOutPost(ana.id, ids["on now"], "");
    await deletePost(bo.id, ids.later);
    expect(await list()).toEqual(["soon"]);
    await mute(ana.id, bo.id);
    expect(await list()).toEqual([]);
    expect(await list({}, null)).toEqual(["soon"]);
    await db.update(posts).set({ removedAt: new Date() }).where(eq(posts.id, ids.soon));
    expect(await list({}, null)).toEqual([]);
  });

  it("reminds you of what you're going to, and of nothing else", async () => {
    const { club, people: [ana, bo] } = await setup("bo");
    const ids: Record<string, string> = {};
    for (const [title, hours] of [["next week", 170], ["tonight", 6], ["over", -5], ["not mine", 5], ["called off", 8]] as const) {
      await move((ids[title] = await make(ana, club.id, { title })), hours);
      if (title === "not mine") continue;
      if (title === "over") await db.insert(eventGuests).values({ postId: ids[title], userId: bo.id });
      else await setGoing(bo.id, ids[title], true);
    }
    await cancelEvent(ana.id, ids["called off"]);
    expect(titles(await goingTo(bo.id))).toEqual(["tonight", "next week"]);
    expect(titles(await goingTo(bo.id, { within: DAY }))).toEqual(["tonight", "called off"]);
    await takeOutPost(ana.id, ids.tonight, "");
    expect((await goingTo(bo.id)).map((p) => [p.event.title, p.club?.takenOut])).toEqual([["tonight", true], ["next week", false]]);
    await block(ana.id, bo.id);
    expect(await goingTo(bo.id)).toEqual([]);
  });

  it("can change until it's over, says so to everyone going, and keeps what it said", async () => {
    const { club, people: [ana, bo, cy, di] } = await setup("bo", "cy", "di");
    const id = await make(ana, club.id);
    for (const p of [bo, cy]) await setGoing(p.id, id, true);
    await mute(cy.id, ana.id);
    // Well past the hour an ordinary post has.
    await db.update(posts).set({ createdAt: new Date(Date.now() - 3 * DAY) }).where(eq(posts.id, id));
    const change = (who: Person, e: Partial<EventInput>, body = "Bring a coat.") => editPost(who.id, id, { body, event: input(e) });

    await change(ana, {}, "Bring a big coat.");
    expect(await news(bo)).toEqual([]);
    await change(ana, { place: "The other gate" }, "Bring a big coat.");
    await change(ana, { place: "The other gate", start: when(2) }, "Bring a big coat.");
    await change(ana, { place: "The other gate", start: when(2) }, "Bring a big coat.");
    expect(await news(bo)).toEqual(["event_change"]);
    expect(await unreadCount(bo.id)).toBe(1);
    for (const p of [ana, cy, di]) expect(await news(p)).toEqual([]);

    const post = (await getPost(id, bo.id))!;
    expect(post.event).toMatchObject({ place: "The other gate", revision: 2, goingCount: 3, going: true });
    expect(post.editedAt).toBeTruthy();
    expect((await getRevisions(id)).map((r) => [r.body, r.event?.place, r.event?.startsAt])).toEqual([
      ["Bring a coat.", "The gate", fromWallClock(when(), NY)!.toISOString()],
      ["Bring a big coat.", "The gate", fromWallClock(when(), NY)!.toISOString()],
      ["Bring a big coat.", "The other gate", fromWallClock(when(), NY)!.toISOString()],
    ]);

    await expect(change(bo, {})).rejects.toThrow(/your own/);
    await expect(editPost(ana.id, id, { body: "no longer an event" })).rejects.toThrow(/event/);
    const plain = await createPost(ana.id, { body: "words", clubId: club.id });
    await expect(editPost(ana.id, plain, { body: "words", event: input() })).rejects.toThrow(/isn't an event/);
    await change(ana, { place: "The other gate", start: when(2) }, "");
    expect((await getPost(id, null))!.body).toBe("");
  });

  it("can't be changed once it's over, called off, taken out, or you've left", async () => {
    const { club, people: [ana, bo] } = await setup("bo");
    const id = await make(bo, club.id);
    const change = () => editPost(bo.id, id, { body: "new", event: input({ place: "Elsewhere" }) });
    await takeOutPost(ana.id, id, "");
    await expect(change()).rejects.toThrow(/took this event out/);
    await putBackPost(ana.id, id);
    await setClubClosed(ana.id, club.id, true);
    await expect(change()).rejects.toThrow("Walkers is closed, so nobody can change events in it.");
    await setClubClosed(ana.id, club.id, false);
    await leaveClub(bo.id, club.id);
    await expect(change()).rejects.toThrow("Join Walkers to change events in it.");
    await joinClub(bo.id, club.id);
    await move(id, -5);
    await expect(change()).rejects.toThrow(/over or cancelled/);
    await expect(cancelEvent(bo.id, id)).rejects.toThrow(/already over/);
    await move(id, 5);
    await leaveClub(bo.id, club.id);
    await cancelEvent(bo.id, id);
    await joinClub(bo.id, club.id);
    await expect(change()).rejects.toThrow(/over or cancelled/);
    expect((await getPost(id, null))!.event).toMatchObject({ place: "The gate", cancelled: true });
  });

  it("tells everyone going when it's called off, and only its maker can", async () => {
    const { club, people: [ana, bo, cy] } = await setup("bo", "cy");
    const id = await make(bo, club.id);
    await setGoing(cy.id, id, true);
    await expect(cancelEvent(ana.id, id)).rejects.toThrow(/Only whoever made/);
    await editPost(bo.id, id, { body: "", event: input({ place: "Elsewhere" }) });
    await cancelEvent(bo.id, id);
    await expect(cancelEvent(bo.id, id)).rejects.toThrow(/already/);
    // One piece of news, and it's the one that matters.
    expect(await news(cy)).toEqual(["event_cancel"]);
    expect(await news(ana)).toEqual([]);
    await deletePost(bo.id, id);
    expect(await news(cy)).toEqual([]);
    expect(await db.select().from(events)).toHaveLength(0);
  });

  it("goes with its maker's account, and an account goes from what it was going to", async () => {
    const { club, people: [ana, bo, cy] } = await setup("bo", "cy");
    const [bos, anas, been] = [await make(bo, club.id), await make(ana, club.id), await make(ana, club.id)];
    for (const id of [bos, anas, been]) for (const p of [bo, cy]) await setGoing(p.id, id, true);
    await move(been, -48);
    await deleteAccount(bo.id, bo.username, PASSWORD);
    expect((await db.select().from(events)).map((e) => [e.postId, e.goingCount]).sort()).toEqual([[anas, 2], [been, 2]].sort());
    expect(await db.select().from(eventGuests)).toHaveLength(4);
  });

  it("stays out of Home when it mentions a word you've hidden", async () => {
    const { club, people: [ana, bo] } = await setup("bo");
    await make(ana, club.id, { title: "Spider hunt", place: "The barn" });
    await follow(bo.id, ana.id);
    expect((await homeFeed(bo.id, null)).items).toHaveLength(1);
    for (const word of ["spider", "barn"]) {
      await saveFeedSettings(bo.id, { ...PLAIN_FEED, hiddenWords: word });
      expect((await homeFeed(bo.id, null)).items, word).toHaveLength(0);
    }
  });

  it("is in your export, and so is where you're going", async () => {
    const { club, people: [ana, bo] } = await setup("bo");
    const id = await make(ana, club.id);
    await setGoing(bo.id, id, true);
    await editPost(ana.id, id, { body: "", event: input({ place: "Elsewhere" }) });
    const [mine, theirs] = await Promise.all([exportUserData(ana.id, "https://noelons.test"), exportUserData(bo.id, "https://noelons.test")]);
    expect(mine!.posts[0].event).toEqual({ title: "Sunrise walk", place: "Elsewhere", startsAt: expect.any(String), endsAt: null, timeZone: NY, cancelledAt: null });
    expect(mine!.posts[0].previousVersions[0].event).toMatchObject({ place: "The gate" });
    expect(theirs!.posts).toEqual([]);
    expect(theirs!.goingTo).toEqual([{ postId: id, title: "Sunrise walk", startsAt: expect.any(String), since: expect.any(String) }]);
  });

  it("gives a shared link the date in full", async () => {
    const { club, people: [ana] } = await setup();
    const id = await make(ana, club.id);
    const card = postCard(await getPost(id, null));
    const day = eventWhen((await getPost(id, null))!.event!, null);
    expect(card).toMatchObject({ title: "Sunrise walk", description: `${day} · The gate · Bring a coat.` });
    expect(day).toMatch(/, 20\d\d · 7:00 PM E[SD]T$/);
    await cancelEvent(ana.id, id);
    expect(postCard(await getPost(id, null)).description).toMatch(/^Cancelled · /);
  });

  it("still has its dates after a trip through the feed's API", async () => {
    const { club, people: [ana] } = await setup();
    await make(ana, club.id, { end: when(1, "20:00") });
    const page = await clubFeed(club.id, null, null);
    const back = JSON.parse(JSON.stringify(page), reviveDates) as typeof page;
    expect(back.items[0].post.event).toEqual(page.items[0].post.event);
  });
});
