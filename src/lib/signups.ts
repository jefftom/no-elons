/** Who can join. `announcement` is what the public log says when an admin picks it. */
export const SIGNUP_MODES = [
  { mode: "open", label: "Anyone", hint: "Anyone can make an account.", announcement: "Anyone can join now." },
  { mode: "invite", label: "People with an invite", hint: "Every member can invite a few people.", announcement: "New members need an invite now." },
  { mode: "closed", label: "Nobody", hint: "Invites stop working until you change this.", announcement: "Nobody new can join for now." },
] as const;

export type SignupMode = (typeof SIGNUP_MODES)[number]["mode"];
