/** Product limits. One place so the UI, validation and docs agree. */
export const LIMITS = {
  postChars: 500,
  contentWarningChars: 100,
  mediaPerPost: 4,
  mediaBytes: 10 * 1024 * 1024,
  altTextChars: 1000,
  /** A post can have one video instead of photos. What's sent can be big: we make it small. */
  videoSeconds: 60,
  videoBytes: 200 * 1024 * 1024,
  /** They're sent in pieces this big, so losing the connection only loses one of them. */
  videoPieceBytes: 4 * 1024 * 1024,
  captionLines: 100,
  captionChars: 120,
  bioChars: 200,
  displayNameChars: 50,
  locationChars: 40,
  websiteChars: 120,
  /** In "Today". The lines keep it on one screen, and `todayAtOnce` is how many one person can have up. */
  todayChars: 200,
  todayLines: 10,
  todayAtOnce: 20,
  /** Edits are allowed for this long after posting; every edit is public. */
  editWindowMinutes: 60,
  pageSize: 25,
  gridPageSize: 30,
  listNameChars: 40,
  listDescriptionChars: 160,
  clubNameChars: 40,
  clubAboutChars: 300,
  clubRulesChars: 1000,
  /** Clubs one person can own, and be in. */
  clubsOwned: 10,
  clubsJoined: 100,
  eventTitleChars: 80,
  eventPlaceChars: 120,
  /** How long one can last, and how far off it can be. */
  eventDays: 14,
  eventDaysAhead: 366,
  invitesPerMember: 5,
  /** For links made by admins. A member's link is for one person. */
  peoplePerInvite: 100,
} as const;

/** Hashtags, as the tokenizer reads them (see text.ts). */
export const MAX_TAG_CHARS = 64;

/** Username rules: what we accept at signup. */
export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

/** Names nobody can register. Mostly route-ish words, plus one obvious joke. */
export const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "api",
  "about",
  "charter",
  "explore",
  "help",
  "home",
  "login",
  "logout",
  "mod",
  "moderator",
  "moderators",
  "noelons",
  "notifications",
  "root",
  "security",
  "settings",
  "signup",
  "staff",
  "support",
  "system",
  "transparency",
  "abuse",
  "appeals",
  "copyright",
  "dmca",
  "everyone",
  "hostmaster",
  "info",
  "invite",
  "invites",
  "join",
  "legal",
  "noreply",
  "no_reply",
  "postmaster",
  "press",
  "privacy",
  "safety",
  "trust",
  "trustandsafety",
  "webmaster",
  "www",
  "elon",
  "elonmusk",
]);

/** Can a post created at `createdAt` still be edited? */
export function editWindowOpen(createdAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - createdAt.getTime() <= LIMITS.editWindowMinutes * 60_000;
}
