/** Clubs: who can do what in one, and what its address can look like. */

export const CLUB_ROLES = ["owner", "mod", "member"] as const;
export type ClubRole = (typeof CLUB_ROLES)[number];

export const CLUB_ROLE_LABEL: Record<ClubRole, string> = { owner: "Owner", mod: "Mod", member: "Member" };

/** Owners and mods look after a club: they can take posts out and remove members. */
export const runsClub = (role: ClubRole | null | undefined): boolean => role === "owner" || role === "mod";

/** An owner can remove anyone else. Mods can only remove ordinary members, so they can't turn on each other. */
export const canRemoveMember = (by: ClubRole | null | undefined, target: ClubRole): boolean =>
  target !== "owner" && (by === "owner" || (by === "mod" && target === "member"));

export const CLUB_HANDLE_RE = /^[a-z0-9_]{3,30}$/;

/** "new" is a page. The rest would look official. */
export const RESERVED_CLUB_HANDLES = new Set(["new", "admin", "charter", "moderators", "noelons", "official", "staff", "support", "team"]);

/** "Maple Street Bakers" → "maple_street_bakers". Empty when the name has nothing an address can use. */
export function suggestHandle(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .slice(0, 30)
    .replace(/^_+|_+$/g, "");
}
