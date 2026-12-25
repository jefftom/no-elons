/**
 * Demo data: a small, lively NoElons with photos, threads, quotes, reposts,
 * lists, an edited post and a public moderation history.
 *
 * Everything goes through the real service layer (createPost, follow, ...),
 * so counters, hashtags, mentions and notifications are exactly what the app
 * would have produced. Images are generated locally (scripts/art.ts).
 *
 *   npm run db:seed            # into an empty database
 *   npm run db:reset           # wipe + migrate + seed
 */
import { eq } from "drizzle-orm";
import { db, sql } from "../src/server/db";
import { events, linkPreviews, posts, users } from "../src/server/db/schema";
import { hashPassword } from "../src/server/auth/password";
import { storeAvatar, storeBanner, storeLinkImage } from "../src/server/media";
import { createPost, editPost, setBookmark, setLike, setPinned, setRepost } from "../src/server/services/posts";
import { followTopic } from "../src/server/services/feed-settings";
import { createClub, getClub, joinClub, setClubMod, takeOutPost } from "../src/server/services/clubs";
import { setGoing } from "../src/server/services/events";
import { follow } from "../src/server/services/relationships";
import { createUser } from "../src/server/services/users";
import { addVideoFile } from "../src/server/services/videos";
import { videoProblem } from "../src/server/video/convert";
import { dismissReport, removePost, reportContent, suspendUser } from "../src/server/services/moderation";
import { addToday, setTodayLike, type NewToday } from "../src/server/services/today";
import { addListMember, createList } from "../src/server/services/lists";
import { DAY, fromWallClock, wallClock } from "../src/lib/events";
import { timeCaptions, type CaptionLine } from "../src/lib/captions";
import { firstLink } from "../src/lib/links";
import { DEMO_PASSWORD } from "../src/server/settings";
import { requireLocalDatabase } from "./local-only";
import { withFilm, type Film } from "./film";
import { avatarArt, render, rng, SCENES, type SceneName } from "./art";

const PASSWORD = process.env.SEED_PASSWORD ?? DEMO_PASSWORD;
const HOUR = 3_600_000;
const now = Date.now();
const ago = (hours: number) => new Date(now - hours * HOUR);

type Person = {
  username: string;
  displayName: string;
  bio: string;
  location?: string;
  website?: string;
  role?: "user" | "moderator" | "admin";
  avatar?: number;
  banner?: [SceneName, number];
  joinedDaysAgo: number;
};

const PEOPLE: Person[] = [
  { username: "maya", displayName: "Maya Okafor", bio: "Landscape photographer. Chasing light on foot. 📷 #goldenhour devotee.", location: "Cascadia", website: "mayaokafor.example", avatar: 11, banner: ["mountains", 4], joinedDaysAgo: 120 },
  { username: "theo", displayName: "Theo Lindqvist", bio: "Making a tiny cozy farming game, one bug at a time. Previously: too many startups.", location: "Malmö", website: "theogames.example", avatar: 12, banner: ["forest", 9], joinedDaysAgo: 110 },
  { username: "priya", displayName: "Priya Raman", bio: "Climate scientist. Bikes everywhere. Opinions are my cat's.", location: "Toronto", avatar: 13, banner: ["ocean", 21], joinedDaysAgo: 98 },
  { username: "sam", displayName: "Sam Rivera", bio: "Baker at Crumb & Co. Up at 4am so you don't have to. 🍞", location: "Oakland", avatar: 14, banner: ["dunes", 5], joinedDaysAgo: 90 },
  { username: "june", displayName: "June Park", bio: "Illustrator. Daily sketch since 2019. Commissions open.", location: "Seoul", website: "junepark.example", avatar: 15, banner: ["sketch", 77], joinedDaysAgo: 86 },
  { username: "kofi", displayName: "Kofi Mensah", bio: "Local news + transit nerd. If it has a timetable, I have feelings about it.", location: "Chicago", avatar: 16, banner: ["city", 3], joinedDaysAgo: 80 },
  { username: "lena", displayName: "Lena Fischer", bio: "Birder. 412 species and counting. Will stop mid-sentence for a warbler.", location: "Hamburg", avatar: 17, banner: ["forest", 33], joinedDaysAgo: 75 },
  { username: "ravi", displayName: "Ravi Shah", bio: "Dad jokes, distributed systems, and occasionally both at once.", location: "Austin", avatar: 18, joinedDaysAgo: 60 },
  { username: "demo", displayName: "Demo Account", bio: "Kicking the tyres on NoElons. Log in as me with the seed password!", location: "localhost", avatar: 19, banner: ["night", 8], joinedDaysAgo: 30 },
  { username: "mod_alex", displayName: "Alex (Community Mod)", bio: "Volunteer moderator. Every action I take shows up in the transparency log.", role: "moderator", avatar: 20, joinedDaysAgo: 100 },
  { username: "spambot3000", displayName: "Crypto Gains 🚀🚀🚀", bio: "DM for 1000x returns. Not financial advice (it is).", joinedDaysAgo: 2 },
];

type Seeded = Record<string, string>; // username -> id

async function photo(scene: SceneName, seed: number, w?: number, h?: number) {
  return render(SCENES[scene](seed, w, h));
}

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.SEED_ALLOW_PRODUCTION !== "1") {
    console.error("Refusing to seed demo accounts (with a known password and an admin) into production.");
    process.exitCode = 1;
    return;
  }
  if (process.env.SEED_ALLOW_PRODUCTION !== "1") requireLocalDatabase(sql.options.host, "add demo accounts");
  const [existing] = await db.select({ id: users.id }).from(users).limit(1);
  if (existing) {
    console.log("Database already has users — skipping seed. Run `npm run db:reset` to start fresh.");
    return;
  }
  console.log("Seeding NoElons…");
  const ids: Seeded = {};

  // The team account uses a reserved name, so it's inserted directly.
  const [team] = await db
    .insert(users)
    .values({
      username: "noelons",
      email: "team@noelons.example",
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(PASSWORD),
      displayName: "NoElons",
      bio: "The team behind NoElons. Chronological forever. Read the Charter, then go post something.",
      website: "https://noelons.example/charter",
      role: "admin",
      avatarKey: null,
      createdAt: ago(24 * 150),
    })
    .returning();
  ids.noelons = team.id;

  for (const p of PEOPLE) {
    const user = await createUser(
      { username: p.username, displayName: p.displayName, email: `${p.username}@example.com`, password: PASSWORD },
      { createdAt: ago(24 * p.joinedDaysAgo), emailVerified: true },
    );
    const patch: Partial<typeof users.$inferInsert> = { bio: p.bio, location: p.location ?? "", website: p.website ? `https://${p.website}` : "" };
    if (p.role) patch.role = p.role;
    if (p.avatar) patch.avatarKey = await storeAvatar(await render(avatarArt(p.avatar)));
    if (p.banner) patch.bannerKey = await storeBanner(await photo(p.banner[0], p.banner[1], 1500, 500));
    await db.update(users).set(patch).where(eq(users.id, user.id));
    ids[p.username] = user.id;
  }
  console.log(`  ✓ ${Object.keys(ids).length} accounts`);

  // ── Follow graph ───────────────────────────────────────────────────────
  const graph: Record<string, string[]> = {
    maya: ["lena", "june", "sam", "priya", "noelons"],
    theo: ["ravi", "june", "kofi", "noelons", "maya"],
    priya: ["kofi", "maya", "lena", "theo", "noelons"],
    sam: ["maya", "june", "priya", "noelons"],
    june: ["maya", "theo", "sam", "lena", "noelons"],
    kofi: ["priya", "theo", "ravi", "noelons", "sam"],
    lena: ["maya", "priya", "june", "noelons"],
    ravi: ["theo", "kofi", "priya", "noelons", "demo"],
    demo: ["maya", "theo", "priya", "sam", "june", "kofi", "lena", "ravi", "noelons"],
    mod_alex: ["noelons", "kofi"],
  };
  let edges = 0;
  for (const [who, list] of Object.entries(graph)) {
    for (const target of list) {
      await follow(ids[who], ids[target], ago(24 * (20 + (edges % 9))));
      edges++;
    }
  }
  console.log(`  ✓ ${edges} follows`);

  // ── Clubs ──────────────────────────────────────────────────────────────
  const clubIds: Record<string, string> = {};
  const club = async (owner: string, handle: string, name: string, about: string, rules: string, members: string[], mods: string[] = []) => {
    await createClub(ids[owner], { handle, name, about, rules });
    clubIds[handle] = (await getClub(handle, null))!.id;
    for (const m of members) await joinClub(ids[m], clubIds[handle]);
    for (const m of mods) await setClubMod(ids[owner], clubIds[handle], ids[m], true);
  };
  await club(
    "maya",
    "golden_hour",
    "Golden Hour Club",
    "One hour, twice a day. Post what the light did where you are.",
    "Your own photos only.\nSay where it was, roughly.\nPhone photos are photos.",
    ["lena", "june", "sam", "demo", "priya", "ravi"],
    ["lena"],
  );
  await club("sam", "night_bakers", "Night Bakers", "Bread after dark: starters, bakes, and what went wrong with yours.", "Be kind to beginners.\nShare the recipe if you share the loaf.", ["demo", "june", "priya", "maya"]);
  await club("kofi", "frequent_buses", "Frequent Buses", "For people who believe a timetable you don't need is the best timetable.", "", ["priya", "theo", "ravi"]);
  console.log(`  ✓ ${Object.keys(clubIds).length} clubs`);

  // ── Posts ──────────────────────────────────────────────────────────────
  const P: Record<string, string> = {};
  type Img = { scene: SceneName; seed: number; w?: number; h?: number; alt: string };
  /** What a link's page would have said, since these sites are made up and seeding works offline. */
  type Card = { title: string; description: string; image: [scene: SceneName, seed: number, w: number, h: number] };
  const post = async (
    key: string,
    author: string,
    hoursAgo: number,
    body: string,
    opts: { images?: Img[]; film?: Film & { alt: string; captions?: CaptionLine[] }; cw?: string; replyTo?: string; quote?: string; card?: Card; club?: string; event?: Parameters<typeof createPost>[1]["event"] } = {},
  ) => {
    const media = [];
    for (const img of opts.images ?? []) media.push({ data: await photo(img.scene, img.seed, img.w, img.h), alt: img.alt });
    P[key] = await createPost(
      ids[author],
      {
        body,
        contentWarning: opts.cw ?? null,
        replyToId: opts.replyTo ? P[opts.replyTo] : null,
        quoteOfId: opts.quote ? P[opts.quote] : null,
        clubId: opts.club ? clubIds[opts.club] : null,
        event: opts.event,
        media,
        video: opts.film ? { uploadId: await withFilm(opts.film, (file) => addVideoFile(ids[author], file)), alt: opts.film.alt, captions: timeCaptions(opts.film.captions ?? []) } : null,
      },
      { createdAt: ago(hoursAgo) },
    );
    if (opts.card) {
      const url = firstLink(body)!;
      const image = await storeLinkImage(await photo(...opts.card.image));
      const [preview] = await db
        .insert(linkPreviews)
        .values({
          url,
          finalUrl: url,
          title: opts.card.title,
          description: opts.card.description,
          imageKey: image?.key,
          imageWidth: image?.width,
          imageHeight: image?.height,
          imageColor: image?.color,
          createdAt: ago(hoursAgo),
        })
        .returning({ id: linkPreviews.id });
      await db.update(posts).set({ linkPreviewId: preview.id }).where(eq(posts.id, P[key]));
    }
    return P[key];
  };

  await post("welcome", "noelons", 24 * 6, "Welcome to NoElons 👋\n\nYour Home timeline is the people you follow, newest first. That's it. No “For You”, no paid reach, no owner override.\n\nRead the Charter (it's short), set up your profile, and say hi. #welcome #introductions");
  await post("maya1", "maya", 24 * 5.8, "First light on the north ridge. Hiked up at 4am for twelve minutes of this. Worth it. #goldenhour #photography", {
    images: [{ scene: "mountains", seed: 101, alt: "Layered blue mountain ridges fading into morning haze, with a soft sun glowing behind the peaks." }],
  });
  await post("kofi1", "kofi", 24 * 5.5, "Big news for the 14 bus: from Monday it runs every 8 minutes at peak instead of every 15. Frequency is freedom. #transit");
  await post("theo1", "theo", 24 * 5.4, "Shipped the save-game fix. Three weeks of debugging. One semicolon. I am fine. #gamedev");
  await post("ravi1", "ravi", 24 * 5.2, "I told my wife she should embrace her mistakes.\n\nShe hugged me.");
  await post("ravi1r", "theo", 24 * 5.1, "Ravi I'm reporting this to the authorities (my wife, who laughed)", { replyTo: "ravi1" });
  await post("intro_lena", "lena", 24 * 5, "Hi NoElons! Birder from Hamburg. Mostly here to post blurry photos of warblers and argue about gull identification. #introductions #birding");
  await post("june1", "june", 24 * 4.9, "Daily sketch #1,412 — “the laundromat at 11pm, but make it a painting”. #sketchaday", {
    images: [{ scene: "sketch", seed: 1412, w: 1200, h: 1500, alt: "Abstract illustration: overlapping blue, orange and yellow shapes with loose black ink lines on cream paper." }],
  });
  await post("priya_q", "priya", 24 * 4.8, "This is what climate policy looks like when it actually reaches people. More of this, everywhere. 🚌", { quote: "kofi1" });
  await post("sam1", "sam", 24 * 4.6, "4am starter check: she's alive, she's bubbly, she's named Doughlores. #sourdough");
  await post("maya2", "maya", 24 * 4.3, "Ocean days. Shot from the jetty, waves were doing their best impression of glass. #nofilter", {
    images: [
      { scene: "ocean", seed: 202, alt: "Sun setting over a calm sea, a path of golden reflections on the water." },
      { scene: "ocean", seed: 205, alt: "A violet-and-orange sunset over a flat ocean horizon." },
    ],
  });
  await post("lena_cw", "lena", 24 * 4.1, "Found this one on the hide's window frame. Very polite, very large. Spider fans, this is for you. #nature", {
    cw: "spider (a very polite one)",
    images: [{ scene: "forest", seed: 909, w: 1200, h: 1500, alt: "Misty pine forest in muted greens — the spider is out of frame, sorry arachnophobes and fans alike." }],
  });
  await post("kofi_thread1", "kofi", 24 * 3.9, "Thread: why bus frequency matters more than almost anything else in transit planning 🧵 #transit");
  await post("kofi_thread2", "kofi", 24 * 3.89, "1/ If a bus comes every 30 min, you plan your life around it. If it comes every 8, you just… go. The schedule disappears.", { replyTo: "kofi_thread1" });
  await post("kofi_thread3", "kofi", 24 * 3.88, "2/ That's the whole trick. Ridership follows frequency far more than it follows shiny new vehicles or apps.", { replyTo: "kofi_thread2" });
  await post("kofi_thread4", "kofi", 24 * 3.87, "3/ So when your city says “we can't afford more frequency”, ask what they spent on the app instead. /end", { replyTo: "kofi_thread3" });
  await post("theo2", "theo", 24 * 3.6, "Devlog: the chickens now have pathfinding. They use it exclusively to stand in doorways. #gamedev #indiedev", {
    images: [{ scene: "dunes", seed: 31, alt: "Placeholder game art: rolling golden hills under a pastel sky." }],
  });
  await post("june_cw", "june", 24 * 3.4, "Okay I need to talk about that season finale. The lighthouse scene?? The colour grading alone. I sketched it three times.", {
    cw: "spoilers: Tidewater season finale",
  });
  await post("maya3", "maya", 24 * 3.1, "City at blue hour. Usually I'm a mountains person but the river was doing something special tonight. #bluehour #photography", {
    images: [{ scene: "city", seed: 77, alt: "City skyline at dusk with lit windows reflected in a dark river." }],
  });
  await post("priya1", "priya", 24 * 2.9, "Rode to the lab in the rain again. Bike lanes are climate policy you can feel in your legs. #bikes #climate");
  await post("ravi2", "ravi", 24 * 2.7, "Distributed systems tip: there are only two hard problems.\n\n2. Exactly-once delivery\n1. Guaranteed order\n2. Exactly-once delivery");
  await post("ravi2r", "kofi", 24 * 2.65, "This is also how my bus arrives", { replyTo: "ravi2" });
  await post("lena1", "lena", 24 * 2.5, "Dawn chorus count this morning: 23 species before 6am. The wren was loudest, as is tradition. @maya the herons were back on the north pond btw #birding", {
    images: [{ scene: "forest", seed: 444, w: 1200, h: 1500, alt: "Pale misty forest at dawn, rows of pines fading into fog." }],
  });
  await post("maya_r", "maya", 24 * 2.45, "@lena going tomorrow, thank you!! bringing the long lens", { replyTo: "lena1" });
  await post("sam2", "sam", 24 * 2.2, "Today's bake. The ear on the left loaf is my magnum opus. #sourdough #bread", {
    images: [
      { scene: "dunes", seed: 88, alt: "Warm golden curves, like the crust of a loaf seen up close." },
      { scene: "dunes", seed: 89, alt: "Layered caramel and brown tones in soft waves." },
      { scene: "bokeh", seed: 90, alt: "Soft out-of-focus warm lights from the bakery's string lights." },
    ],
  });
  await post("demo1", "demo", 24 * 2, "Hello NoElons! Testing the chronological timeline. It's… in order? Incredible technology. #introductions");
  await post("demo1r", "ravi", 24 * 1.9, "Welcome! Wait till you discover the Edit button that shows its homework", { replyTo: "demo1" });
  await post("june2", "june", 24 * 1.8, "Night walk sketch. I keep trying to paint stars and they keep looking like stars, which is rude. #sketchaday", {
    images: [{ scene: "night", seed: 2024, alt: "Starry night sky with a bright full moon above a silhouetted pine treeline." }],
  });
  await post("kofi_q", "kofi", 24 * 1.6, "Two weeks in and my timeline is just… my friends? In order? Is this what the internet was supposed to be?", { quote: "welcome" });
  await post("priya2", "priya", 24 * 1.4, "New paper out today on urban heat islands. Short version: trees are air conditioning that also makes oxygen. Plant more trees. #climate\n\nhttps://openclimate.example/papers/urban-heat", {
    card: {
      title: "Street trees and urban heat: a five-year study of 40 neighbourhoods",
      description: "Blocks with mature canopy were up to 6°C cooler on summer afternoons. Open access, with data and code.",
      image: ["forest", 1977, 1200, 630],
    },
  });
  await post("theo3", "theo", 24 * 1.2, "Hot take: every game should have a button that just lets you pet the dog. Non-negotiable. #gamedev");

  // Last 24h: give the trends something to chew on.
  await post("maya4", "maya", 20, "Golden hour, take 47. The light just doesn't get old. #goldenhour", {
    images: [
      { scene: "mountains", seed: 4747, alt: "Purple and orange mountains at sunset with a hazy glow." },
      { scene: "mountains", seed: 4748, alt: "Teal dusk over jagged ridgelines." },
      { scene: "ocean", seed: 4749, alt: "Sunset over the sea with streaks of light on the water." },
      { scene: "night", seed: 4750, w: 1600, h: 1000, alt: "The same coast after dark: stars and a bright moon over a dark treeline." },
    ],
  });
  await post("sam3", "sam", 18, "Golden hour at the bakery means the 6pm discount rack. Come get your croissants. #goldenhour #sourdough");
  await post("lena2", "lena", 16, "Golden hour at the marsh: 4 bitterns, 1 marsh harrier, 0 phone signal. Perfect evening. #goldenhour #birding", {
    images: [{ scene: "dunes", seed: 515, alt: "Low golden sun over soft rolling reed beds." }],
  });
  await post("kofi2", "kofi", 14, "City council voted 9-2 to make the 14 bus frequency permanent. Thank you to everyone who showed up and gave public comment. #transit");
  await post("priya3", "priya", 13, "Bike to work week starts Monday. I'll be the one at the lights grinning like an idiot. #bikes #transit");
  await post("june3", "june", 12, "Sketch #1,420 — commuters on the 14 bus, inspired by @kofi's posts. #sketchaday #transit", {
    images: [{ scene: "sketch", seed: 1420, w: 1200, h: 1500, alt: "Abstract illustration of bold shapes and lines suggesting a crowded bus." }],
  });
  await post("theo4", "theo", 10, "Playtest tonight! If you've ever wanted to name a chicken after your manager, now's your chance. #gamedev #indiedev https://henhouse.example/playtest", {
    card: {
      title: "Henhouse: public playtest",
      description: "A farming game about doorways. Free, no sign-up, runs in the browser.",
      image: ["dunes", 64, 600, 600],
    },
  });
  await post("ravi3", "ravi", 9, "Why do programmers prefer dark mode?\n\nBecause light attracts bugs.\n\n(NoElons has dark mode btw. It follows your system setting. No, I don't work here.)");
  await post("maya5", "maya", 7, "Midnight sky from the ridge camp. Ten-second exposure, cold hands, happy heart. #astrophotography #photography", {
    images: [{ scene: "night", seed: 777, alt: "Dense field of stars and a bright moon over a black silhouette of pines." }],
  });
  await post("sam4", "sam", 5, "Doughlores update: she's been fed and she's thriving. More than I can say for myself at 4am. #sourdough");
  await post("lena3", "lena", 4, "PSA: if you find a baby bird on the ground it's probably fine and its parents are nearby. Leave it be! #birding #nature");
  await post("priya4", "priya", 3, "Cities with good transit and bike lanes: lower emissions AND happier people. Funny how that works. #climate #bikes", {
    images: [{ scene: "city", seed: 303, alt: "Evening city skyline over the water, many windows lit." }],
  });
  await post("june4", "june", 2, "Studio light this afternoon was gorgeous. Painting soft focus because I lost my glasses. #sketchaday", {
    images: [{ scene: "bokeh", seed: 1111, alt: "Blurry soft circles of blue and teal light on a dark background." }],
  });
  await post("kofi3", "kofi", 1.5, "Reminder that the 14 now runs every 8 min at peak. If your commute changed because of it, I'd love to hear the story for a piece I'm writing. #transit");
  await post("ravi4", "ravi", 1, "@theo I've been playtesting. My chicken is named Kubernetes. It is constantly restarting.", { replyTo: "theo4" });
  await post("demo2", "demo", 0.8, "Just made my first List. Old-school Twitter energy is back 🫡");

  // Spam, so moderation has something to do.
  await post("spam1", "spambot3000", 30, "🚀🚀 TURN $100 INTO $100,000 🚀🚀 click here → https://example.com/totally-legit-crypto 💎🙌 #crypto #goldenhour");
  await post("spam2", "spambot3000", 29, "Elon who? Our coin goes to the MOON for real 🌕 https://example.com/moon-coin #crypto");
  await post("spam3", "spambot3000", 28, "DM me for guaranteed 1000x. Limited spots!! #gamedev #sourdough #birding");

  // An edited post (edits leave public receipts).
  await post("theo_edit", "theo", 0.2, "Patch notes for v0.4 are up: fixed the bug where chickens could walk through walls. #gamedev");
  await editPost(ids.theo, P.theo_edit, {
    body: "Patch notes for v0.4 are up: fixed the bug where chickens could walk through walls (they were very determined). #gamedev",
  });

  // In the clubs.
  await post("gh1", "maya", 24 * 3, "Welcome! Rule one: if you stopped walking to look at it, it counts.", { club: "golden_hour" });
  await post("gh2", "june", 23, "Han river, 18:40. The whole city goes quiet for about four minutes. #goldenhour", {
    club: "golden_hour",
    images: [{ scene: "city", seed: 1840, alt: "A city skyline in warm evening light, reflected in a wide river." }],
  });
  await post("gh3", "ravi", 21, "Why did the photographer break up with the sun? It kept going down on them.", { club: "golden_hour" });
  await post("gh4", "lena", 6, "East marsh this morning. Twelve minutes of this, then fog.", {
    club: "golden_hour",
    images: [
      { scene: "dunes", seed: 612, alt: "Low sun over reeds, everything the colour of honey." },
      { scene: "forest", seed: 613, w: 1200, h: 1500, alt: "The same marsh a few minutes later, trees fading into fog." },
    ],
  });
  await post("gh4r", "maya", 5.5, "The second one! That's the whole reason to stay after the good bit.", { replyTo: "gh4" });
  await post("nb1", "sam", 26, "Overnight proof thread. Tell me your fridge temperature and I'll tell you your bake time.", { club: "night_bakers" });
  await post("nb1r", "demo", 25, "4°C and I am scared of it", { replyTo: "nb1" });
  await post("nb1r2", "sam", 24.5, "Twelve hours. Don't be scared. It can't tell.", { replyTo: "nb1r" });
  await post("nb2", "priya", 2.5, "First loaf that isn't a paperweight. I'm told the crumb is “open”. I'm choosing to hear “good”. #sourdough", {
    club: "night_bakers",
    images: [{ scene: "dunes", seed: 733, alt: "Close-up of golden, blistered crust." }],
  });
  await post("fb1", "kofi", 11, "Best headway you've ever ridden? Mine is 90 seconds and I think about it weekly.", { club: "frequent_buses" });
  await post("fb1r", "theo", 10.5, "Two minutes, and I still ran for it. Old habits.", { replyTo: "fb1" });

  // ── Events ─────────────────────────────────────────────────────────────
  // Dates are counted from the day you seed, so there's always something coming up.
  const HOME = "America/New_York";
  const on = (days: number, time: string) => `${wallClock(new Date(Date.now() + days * DAY), HOME).slice(0, 10)}T${time}`;
  // The next 7 in the evening, so the demo account has something on its Home for the day before.
  const tonight = wallClock(new Date(), HOME).slice(11) < "18:30" ? 0 : 1;
  await post("ev_bake", "sam", 30, "Bring a dough that's already had its first rise. We shape together, bake together, and compare crumbs at the end. No camera needed.", {
    club: "night_bakers",
    event: { title: "Bake-along: your first focaccia", place: "Online. The link goes in the replies.", start: on(tonight, "19:00"), end: on(tonight, "21:00"), timeZone: HOME },
  });
  await post("ev_walk", "maya", 20, "Slow walk, lots of stopping. Any camera, any level. We finish at the café on the corner, which opens at eight and knows about us.", {
    club: "golden_hour",
    images: [{ scene: "forest", seed: 630, alt: "Tall pines in thin fog, just before the sun reaches them." }],
    event: { title: "Sunrise walk on the east marsh", place: "The gate at the end of Marsh Lane", start: on(5, "06:30"), end: on(5, "08:15"), timeZone: HOME },
  });
  await post("ev_print", "lena", 40, "Bring one print. Swap it for someone else's. That's the whole thing.", {
    club: "golden_hour",
    event: { title: "Print swap", place: "Upstairs at the library, room 2", start: on(12, "18:00"), end: "", timeZone: HOME },
  });
  await post("ev_first", "maya", 24 * 12, "Meet by the footbridge. Look for the person holding a paper cup and squinting.", {
    club: "golden_hour",
    event: { title: "Our first walk", place: "The footbridge", start: on(1, "17:00"), end: "", timeZone: HOME },
  });
  // Nobody can make an event in the past, so that one is made first and moved.
  const then = fromWallClock(on(-9, "17:00"), HOME)!;
  await db.update(events).set({ startsAt: then, overAt: new Date(then.getTime() + 2 * HOUR) }).where(eq(events.postId, P.ev_first));
  await post("ev_bakeq", "demo", 8, "Is overnight in the fridge all right for this? It's the only way I can make seven.", { replyTo: "ev_bake" });
  await post("ev_bakea", "sam", 7.5, "Ideal, even. Take it out at five.", { replyTo: "ev_bakeq" });
  for (const [key, people] of [
    ["ev_bake", ["demo", "june", "priya"]],
    ["ev_walk", ["lena", "june", "ravi"]],
    ["ev_print", ["maya", "priya"]],
  ] as const) {
    for (const who of people) await setGoing(ids[who], P[key], true);
  }
  console.log(`  ✓ ${Object.keys(P).length} posts, 4 of them events`);

  // ── Reactions ──────────────────────────────────────────────────────────
  const r = rng(42);
  const people = Object.keys(graph);
  let likeCount = 0;
  for (const [key, postId] of Object.entries(P)) {
    if (key.startsWith("spam")) continue;
    for (const who of people) {
      if (r() < 0.38) {
        await setLike(ids[who], postId, true, ago(Math.max(0.05, r() * 20)));
        likeCount++;
      }
    }
  }
  const reposts: Array<[string, string, number]> = [
    ["lena", "maya1", 24 * 5.7],
    ["priya", "kofi_thread1", 24 * 3.8],
    ["theo", "ravi2", 24 * 2.6],
    ["demo", "maya3", 24 * 3],
    ["june", "maya4", 19],
    ["kofi", "priya3", 12],
    ["sam", "june3", 11],
    ["ravi", "theo4", 9.5],
    ["maya", "lena2", 15],
    ["priya", "kofi2", 13.5],
    ["demo", "kofi2", 13],
  ];
  for (const [who, key, h] of reposts) await setRepost(ids[who], P[key], true, ago(h));
  for (const key of ["maya1", "kofi_thread1", "priya2"]) await setBookmark(ids.demo, P[key], true);
  await setPinned(ids.noelons, P.welcome, true);
  await setPinned(ids.maya, P.maya4, true);
  console.log(`  ✓ ${likeCount} likes, ${reposts.length} reposts`);

  // ── Videos ─────────────────────────────────────────────────────────────
  const noVideos = await videoProblem();
  if (noVideos) {
    console.log(`  – no videos. ${noVideos} Install it and run this again to see some.`);
  } else {
    await post("film_forest", "lena", 24 * 2.2, "One quiet minute in the woods, minus fifty seconds. #birding", {
      film: { scene: "forest", seed: 640, w: 720, h: 1280, seconds: 9, sound: "wind", alt: "Drifting slowly past pine trees in mist.", captions: [{ from: 600, text: "[Wind in the trees]" }, { from: 5200, text: "[Not one bird, of course]" }] },
    });
    await post("film_city", "kofi", 30, "Waiting for the last train home. #transit", {
      film: { scene: "city", seed: 414, w: 720, h: 1280, seconds: 8, sound: "hum", alt: "A city skyline at night, its lights in the river.", captions: [{ from: 400, text: "It says four minutes." }, { from: 4000, text: "It has said four minutes for a while." }] },
    });
    await post("film_sea", "maya", 5.5, "Sound on for this one. #goldenhour", {
      film: { scene: "ocean", seed: 220, w: 1280, h: 720, seconds: 12, sound: "sea", alt: "The sun low over a calm sea, the camera drifting to the right.", captions: [{ from: 500, text: "[Waves]" }, { from: 6500, text: "[Waves, but further away]" }] },
    });
    await post("film_lights", "sam", 3.4, "The lights over the counter at 5am, before anyone's in. No sound, it's just the oven.", {
      film: { scene: "bokeh", seed: 1212, w: 720, h: 1280, seconds: 7, alt: "Soft, blurred circles of warm light moving slowly." },
    });
    await post("film_reeds", "maya", 20, "Same reeds, moving this time.", {
      club: "golden_hour",
      film: { scene: "dunes", seed: 616, w: 1080, h: 1080, seconds: 8, sound: "wind", alt: "Golden reeds in low sun.", captions: [{ from: 500, text: "[Wind]" }] },
    });
    for (const [who, key] of [["demo", "film_sea"], ["june", "film_sea"], ["lena", "film_sea"], ["priya", "film_city"], ["ravi", "film_city"], ["june", "film_lights"], ["demo", "film_forest"]]) await setLike(ids[who], P[key], true);
    console.log("  ✓ 5 videos");
  }

  // ── Lists ──────────────────────────────────────────────────────────────
  const photographers = await createList(ids.demo, { name: "Photographers", description: "People whose grids I'd frame.", isPrivate: false });
  for (const u of ["maya", "june", "lena"]) await addListMember(ids.demo, photographers, u);
  const transit = await createList(ids.priya, { name: "Transit & bikes", description: "Frequency is freedom.", isPrivate: false });
  for (const u of ["kofi", "priya", "ravi"]) await addListMember(ids.priya, transit, u);

  // A club looking after itself, with a reason anyone can read.
  await takeOutPost(ids.lena, P.gh3, "Funny, but there's no photo in it.");

  // ── Today, for the next few hours ──────────────────────────────────────
  const today: Array<[who: string, hoursAgo: number, what: NewToday]> = [
    ["sam", 13, { body: "4am. Just me, the ovens and the radio.", photo: await photo("night", 61, 1080, 1620), alt: "A dark sky full of stars over a ridge" }],
    ["june", 9.5, { body: "Desk today", photo: await photo("sketch", 62, 1080, 1440), alt: "A loose sketch in thick ink lines" }],
    ["kofi", 8, { body: "Riding the whole Red Line end to end today. @demo bet me I wouldn’t.", paper: "berry" }],
    ["maya", 7, { body: "Waiting for the light", photo: await photo("mountains", 63, 1080, 1620), alt: "Layered blue mountains before sunrise" }],
    ["kofi", 6.2, { body: "Stop 14 of 33. A man is playing the accordion. Morale is high.", paper: "ocean" }],
    ["lena", 5, { body: "A sparrowhawk had lunch in our garden", contentWarning: "Bird of prey with its catch", photo: await photo("forest", 64, 1080, 1440), alt: "Pine trees in mist" }],
    ["june", 4, { body: "What should I draw tonight? Wrong answers only", paper: "plum" }],
    ["maya", 3, { body: "Worth it.", photo: await photo("ocean", 65, 1080, 1620), alt: "The sun going down over a calm sea" }],
    ["kofi", 2, { body: "33 of 33.\n\nI’d like a sandwich.", paper: "coral" }],
    ["demo", 1.5, { body: "First day trying this. Hello!", paper: "forest" }],
  ];
  const T: string[] = [];
  for (const [who, h, what] of today) T.push(await addToday(ids[who], what, { createdAt: ago(h) }));
  for (const who of ["maya", "ravi"]) await setTodayLike(ids[who], T[9], true);
  await setTodayLike(ids.demo, T[8], true);
  console.log(`  ✓ ${today.length} things in Today`);

  // ── A Home someone has tuned ───────────────────────────────────────────
  await followTopic(ids.maya, "transit");

  // ── Moderation, in public ──────────────────────────────────────────────
  await reportContent(ids.lena, { postId: P.spam1 }, { rule: "spam", details: "Crypto scam link, hijacking #goldenhour." });
  await reportContent(ids.kofi, { postId: P.spam2 }, { rule: "spam", details: "" });
  await reportContent(ids.priya, { userId: ids.spambot3000 }, { rule: "spam", details: "Whole account is a scam bot." });
  await reportContent(ids.ravi, { postId: P.theo3 }, { rule: "harassment", details: "This take is too hot. (joking!!)" });
  await reportContent(ids.sam, { postId: P.spam3 }, { rule: "spam", details: "Spamming every hashtag." });

  const [ravisReport] = await sql<{ id: string }[]>`select id from reports where post_id = ${P.theo3}`;
  await removePost(ids.mod_alex, P.spam1, "spam", "Crypto scam link posted into an unrelated hashtag.");
  await removePost(ids.mod_alex, P.spam2, "spam", "Same scam, different coin.");
  await suspendUser(ids.mod_alex, ids.spambot3000, "spam", "Automated scam account. Posts removed, account suspended.");
  await dismissReport(ids.mod_alex, ravisReport.id);
  // One report stays open so the moderation queue isn't empty in the demo.
  await reportContent(ids.demo, { postId: P.ravi2 }, { rule: "spam", details: "Testing the report flow — please dismiss!" });
  console.log("  ✓ reports + moderation log");

  console.log(`\nDone. Log in as @demo (or any seeded user) with password: ${PASSWORD}`);
  console.log("Moderator: @mod_alex · Admin: @noelons");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
