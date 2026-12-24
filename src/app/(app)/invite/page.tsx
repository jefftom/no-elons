import { UserPlus } from "lucide-react";
import { EmptyState } from "@/components/feed";
import { PageHeader } from "@/components/page-header";
import { UserRow } from "@/components/user-row";
import { requireViewer } from "@/server/auth/viewer";
import { mustConfirmEmail } from "@/server/services/email-address";
import { getSignupMode, listInvites } from "@/server/services/signups";
import { CreateInviteForm, InviteLink } from "./invite-forms";

export const metadata = { title: "Invite people" };

export default async function InvitePage() {
  const viewer = await requireViewer("/invite");
  const [mode, { open, joined, left }] = await Promise.all([getSignupMode(), listInvites(viewer)]);
  const isAdmin = viewer.role === "admin";
  return (
    <>
      <PageHeader title="Invite people" subtitle="Bring someone you'd like to see here" back />
      <section className="flex flex-col gap-4 border-b border-line p-4">
        {mode === "closed" ? (
          <p className="rounded-xl bg-surface-2 px-4 py-3 text-sm">Nobody new can join at the moment. Invites will work again when that changes.</p>
        ) : null}
        <p className="text-[15px]">
          {isAdmin ? "Each link works for as many people as you choose. " : "Each link works for one person. "}
          They&apos;ll start out following you, and moderators can see who invited whom.
        </p>
        {mustConfirmEmail(viewer) ? (
          <p className="rounded-xl bg-surface-2 px-4 py-3 text-sm">Confirm your email address first. Then you can invite people.</p>
        ) : left === 0 ? (
          <p className="text-sm text-muted">You&apos;ve used all your invites.{open.length ? " Cancel one that nobody has used to get it back." : ""}</p>
        ) : (
          <CreateInviteForm left={left} />
        )}
        {open.length ? (
          <ul className="flex flex-col gap-3">
            {open.map((i) => (
              <InviteLink key={i.id} id={i.id} url={new URL(`/join/${i.code}`, process.env.PUBLIC_URL ?? "http://localhost:3000").href} uses={i.uses} maxUses={i.maxUses} />
            ))}
          </ul>
        ) : null}
      </section>
      <h2 className="px-4 pt-5 pb-2 font-display text-xl font-extrabold tracking-tight">Joined through you</h2>
      {joined.length ? (
        joined.map((u) => <UserRow key={u.id} user={u} following={u.following} viewerId={viewer.id} />)
      ) : (
        <EmptyState title="Nobody yet" icon={<UserPlus />}>
          When someone uses your link, they&apos;ll show up here.
        </EmptyState>
      )}
    </>
  );
}
