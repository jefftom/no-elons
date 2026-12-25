import { z } from "zod";
import { CLUB_HANDLE_RE, RESERVED_CLUB_HANDLES } from "./clubs";
import { DAY, fromWallClock, overAt, parseTimeZone, type EventDetails } from "./events";
import { LIMITS, RESERVED_USERNAMES, USERNAME_RE } from "./limits";
import { RULE_CODES } from "./rules";
import { charCount, normalizeBody } from "./text";

const trimmed = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`);

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(USERNAME_RE, "Usernames are 3–20 characters: letters, numbers and underscores.")
  .refine((u) => !RESERVED_USERNAMES.has(u), "That username is reserved. (Yes, that one too.)");

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email("That doesn't look like an email address."));

export const newPasswordSchema = z
  .string()
  .min(10, "Use at least 10 characters for your password.")
  .max(200, "That password is too long.");

export const signupSchema = z.object({
  username: usernameSchema,
  displayName: trimmed(LIMITS.displayNameChars, "Display name").min(1, "Tell us what to call you."),
  email: emailSchema,
  password: newPasswordSchema,
});

export const loginSchema = z.object({
  identifier: z.string().trim().toLowerCase().min(1, "Enter your username or email."),
  password: z.string().min(1, "Enter your password."),
});

const optionalWebsite = z
  .string()
  .trim()
  .max(LIMITS.websiteChars)
  .transform((v) => (v && !/^https?:\/\//i.test(v) ? `https://${v}` : v))
  .refine((v) => {
    if (!v) return true;
    try {
      const url = new URL(v);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  }, "Enter a valid website URL.");

export const profileSchema = z.object({
  displayName: trimmed(LIMITS.displayNameChars, "Display name").min(1, "Display name can't be empty."),
  bio: z
    .string()
    .transform(normalizeBody)
    .refine((v) => charCount(v) <= LIMITS.bioChars, `Bio must be ${LIMITS.bioChars} characters or fewer.`),
  location: trimmed(LIMITS.locationChars, "Location"),
  website: optionalWebsite,
});

export const postBodySchema = z
  .string()
  .transform(normalizeBody)
  .refine((v) => charCount(v) <= LIMITS.postChars, `Posts are ${LIMITS.postChars} characters max.`);

export const todayBodySchema = z
  .string()
  .transform(normalizeBody)
  .refine((v) => charCount(v) <= LIMITS.todayChars, `Keep it to ${LIMITS.todayChars} characters.`)
  .refine((v) => v.split("\n").length <= LIMITS.todayLines, `Keep it to ${LIMITS.todayLines} lines, so it fits on one screen.`);

export const contentWarningSchema = z
  .string()
  .trim()
  .max(LIMITS.contentWarningChars, `Content warnings are ${LIMITS.contentWarningChars} characters max.`)
  .transform((v) => (v ? v : null));

export const altTextSchema = z.string().trim().max(LIMITS.altTextChars);

export const reportSchema = z.object({
  rule: z.enum(RULE_CODES, "Pick the rule that's being broken."),
  details: z.string().trim().max(1000),
});

export const listSchema = z.object({
  name: trimmed(LIMITS.listNameChars, "List name").min(1, "Give your list a name."),
  description: trimmed(LIMITS.listDescriptionChars, "Description"),
  isPrivate: z.boolean(),
});

const longText = (max: number, message: string) =>
  z
    .string()
    .transform(normalizeBody)
    .refine((v) => charCount(v) <= max, message);

export const clubSchema = z.object({
  name: trimmed(LIMITS.clubNameChars, "Club name").min(1, "Give your club a name."),
  about: longText(LIMITS.clubAboutChars, `“What it's about” must be ${LIMITS.clubAboutChars} characters or fewer.`),
  rules: longText(LIMITS.clubRulesChars, `Club rules must be ${LIMITS.clubRulesChars} characters or fewer.`),
});

export const newClubSchema = clubSchema.extend({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(CLUB_HANDLE_RE, "A club's address is 3–30 characters: letters, numbers and underscores.")
    .refine((h) => !RESERVED_CLUB_HANDLES.has(h), "That address is reserved. Try another."),
});

/** An event as its form sends it. The times are what a clock in `timeZone` says: "2027-01-03T19:00". */
export type EventInput = { title: string; place: string; start: string; end: string; timeZone: string };

/** `before` is what the event said until now, if this is a change to one: a start that has passed can stay as it is. */
export const eventSchema = (now: Date, before?: EventDetails) =>
  z
    .object({
      title: trimmed(LIMITS.eventTitleChars, "The name").min(1, "Give your event a name."),
      place: trimmed(LIMITS.eventPlaceChars, "The place").min(1, "Say where it is. “Online” counts."),
      start: z.string(),
      end: z.string(),
      timeZone: z.string(),
    })
    .transform(({ title, place, start, end, timeZone }, ctx): EventDetails => {
      const fail = (message: string) => {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      };
      const zone = parseTimeZone(timeZone);
      if (!zone) return fail("Pick a time zone.");
      const startsAt = fromWallClock(start, zone);
      if (!startsAt) return fail("Say when it starts.");
      const endsAt = end.trim() ? fromWallClock(end, zone) : null;
      if (end.trim() && !endsAt) return fail("That isn't a time it can end.");
      if (startsAt <= now && startsAt.getTime() !== before?.startsAt.getTime()) return fail("It has to start in the future.");
      if (startsAt.getTime() > now.getTime() + LIMITS.eventDaysAhead * DAY) return fail("Events can be up to a year away.");
      if (endsAt && endsAt <= startsAt) return fail("It has to end after it starts.");
      if (endsAt && endsAt.getTime() - startsAt.getTime() > LIMITS.eventDays * DAY) return fail(`Events can last up to ${LIMITS.eventDays} days.`);
      if (overAt({ startsAt, endsAt }) <= now) return fail("That would make it over already.");
      return { title, place, startsAt, endsAt, timeZone: zone };
    });

export const passwordChangeSchema = z.object({
  current: z.string().min(1, "Enter your current password."),
  next: newPasswordSchema,
});

/** First human-readable message from a failed parse. */
export function firstError(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Something about that input isn't right.";
}

/** A safe in-app path for ?next= redirects (no open redirects). */
export function safeNextPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || !value.startsWith("/")) return fallback;
  // Browsers ignore tabs/newlines and treat "\" like "/" in URLs, so "/\t/evil.com" would
  // leave the site. Reject control characters and backslashes outright…
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return fallback;
  // …then make sure the path really resolves to our own origin.
  try {
    const base = "http://noelons.invalid";
    const url = new URL(value, base);
    if (url.origin !== base) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
