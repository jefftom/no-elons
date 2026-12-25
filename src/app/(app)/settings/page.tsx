import Link from "next/link";
import { Bookmark, Download, Eye, List, LogOut, ScrollText, Shield, SlidersHorizontal, UserPlus, Users } from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { PageHeader } from "@/components/page-header";
import { setHideCountsAction } from "@/app/actions/settings";
import { requireViewer } from "@/server/auth/viewer";
import { toProfileView } from "@/server/views";
import { canSendEmail } from "@/server/email";
import { pendingEmail } from "@/server/services/email-address";
import { DeleteAccountForm, EmailForm, PasswordForm, ProfileForm } from "./settings-forms";

export const metadata = { title: "Settings" };

function Section({ id, title, description, children }: { id?: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-16 border-b border-line px-4 py-6">
      <h2 className="font-display text-xl font-extrabold tracking-tight">{title}</h2>
      {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export default async function SettingsPage() {
  const viewer = await requireViewer("/settings");
  const profile = toProfileView(viewer);
  const email = { current: viewer.email, confirmed: !!viewer.emailVerifiedAt, pending: await pendingEmail(viewer.id) };
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle={`@${viewer.username}`}
        right={
          <form action={logoutAction}>
            <button type="submit" className="btn-outline">
              <LogOut size={16} /> Log out
            </button>
          </form>
        }
      />
      {/* Phones have a 5-tab bar; everything else lives here. */}
      <nav className="grid grid-cols-2 gap-2 border-b border-line p-4 sm:hidden" aria-label="More">
        {[
          { href: "/clubs", label: "Clubs", icon: <Users size={18} /> },
          { href: "/bookmarks", label: "Bookmarks", icon: <Bookmark size={18} /> },
          { href: "/lists", label: "Lists", icon: <List size={18} /> },
          { href: "/charter", label: "The Charter", icon: <ScrollText size={18} /> },
          { href: "/transparency", label: "Transparency", icon: <Eye size={18} /> },
          ...(viewer.role !== "user" ? [{ href: "/admin", label: "Moderation", icon: <Shield size={18} /> }] : []),
        ].map((l) => (
          <Link key={l.href} href={l.href} className="card flex items-center gap-2 px-3 py-3 text-[15px] font-semibold hover:bg-surface-2">
            {l.icon} {l.label}
          </Link>
        ))}
      </nav>
      <Section title="Profile" description="This is what people see on your profile.">
        <ProfileForm profile={profile} />
      </Section>

      <Section title="Your feed" description="Choose what goes into Home: topics, reposts, photos, words you'd rather not see, and how much of each person.">
        <Link href="/settings/feed" className="btn-outline">
          <SlidersHorizontal size={16} /> Change what&apos;s in Home
        </Link>
      </Section>

      <Section title="Calm mode" description="Sometimes numbers are the problem.">
        <form action={setHideCountsAction} className="flex items-start justify-between gap-4">
          <label htmlFor="hideCounts" className="text-[15px]">
            <span className="font-semibold">Hide like and repost counts</span>
            <span className="mt-0.5 block text-sm text-muted">Everywhere, for you. Posts still work the same; you just won&apos;t see the scoreboard.</span>
          </label>
          <input id="hideCounts" type="checkbox" name="hideCounts" defaultChecked={viewer.hideCounts} className="mt-1 size-5 accent-[var(--accent)]" />
          <button type="submit" className="btn-outline shrink-0">
            Save
          </button>
        </form>
      </Section>

      <Section title="Invite people" description="Send a link to someone you'd like to see here.">
        <Link href="/invite" className="btn-outline">
          <UserPlus size={16} /> Your invites
        </Link>
      </Section>

      <Section title="Your data" description="Everything you've created, in an open JSON format. Take it anywhere.">
        <a href="/settings/export" className="btn-outline" download>
          <Download size={16} /> Download my data
        </a>
        <p className="mt-3 text-sm text-muted">
          Your profile also has a public RSS feed at{" "}
          <a href={`/@${viewer.username}/rss`} className="link">
            /@{viewer.username}/rss
          </a>
          .
        </p>
      </Section>

      <Section id="email" title="Email" description="Only you can see it. We use it to get you back in if you forget your password.">
        {canSendEmail() ? (
          <EmailForm {...email} />
        ) : (
          <p className="text-[15px]">
            <strong>{viewer.email}</strong>
            <span className="mt-0.5 block text-sm text-muted">This site can&apos;t send email yet, so the address can&apos;t be changed.</span>
          </p>
        )}
      </Section>

      <Section title="Password" description="Changing it signs you out everywhere.">
        <PasswordForm />
      </Section>

      <Section title="Delete account" description="Permanently deletes your profile, posts, photos, likes, follows and lists. A club you own passes to one of its mods or members. There is no undo.">
        <DeleteAccountForm username={viewer.username} />
      </Section>
    </>
  );
}
