import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { Avatar } from "@/components/avatar";
import { getViewer } from "@/server/auth/viewer";
import { getSignupMode, inviteFrom } from "@/server/services/signups";
import { siteHost } from "@/server/settings";
import { shareCard } from "@/lib/share";
import { SignupForm } from "../../signup/signup-form";

type Props = { params: Promise<{ code: string }> };

const loadInviter = cache(inviteFrom);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const inviter = await loadInviter(code);
  return {
    ...shareCard({
      title: "Join NoElons",
      heading: inviter ? `@${inviter.username} invited you to NoElons` : "Join NoElons",
      description: "A chronological timeline, photos front and centre, and nobody's thumb on the scale.",
      path: `/join/${code}`,
    }),
    robots: { index: false },
  };
}

export default async function JoinPage({ params }: Props) {
  const { code } = await params;
  const [viewer, mode, inviter] = await Promise.all([getViewer(), getSignupMode(), loadInviter(code)]);
  if (viewer) {
    return (
      <Notice title="You're already in" action={{ href: "/", label: "Go to Home" }}>
        You&apos;re signed in as <strong className="text-ink">@{viewer.username}</strong>. This link is for someone who&apos;s new here.
      </Notice>
    );
  }
  if (mode === "closed") {
    return (
      <Notice title="Not right now" action={{ href: "/everyone", label: "Look around" }}>
        NoElons isn&apos;t taking new members at the moment. Keep this link and try again later.
      </Notice>
    );
  }
  if (!inviter) {
    return mode === "open" ? (
      <Notice title="That invite doesn't work" action={{ href: "/signup", label: "Join NoElons" }}>
        It was already used or cancelled, but you don&apos;t need one. Anyone can join.
      </Notice>
    ) : (
      <Notice title="That invite doesn't work" action={{ href: "/everyone", label: "Look around" }}>
        It was already used or cancelled. Ask whoever sent it for a new one.
      </Notice>
    );
  }
  return (
    <>
      <div className="flex items-center gap-3">
        <Avatar user={inviter} size={52} />
        <div className="min-w-0">
          <p className="truncate font-bold">{inviter.displayName}</p>
          <p className="truncate text-sm text-muted">@{inviter.username} invited you</p>
        </div>
      </div>
      <h1 className="mt-5 font-display text-3xl font-black tracking-tight">Join NoElons</h1>
      <p className="mt-1 text-[15px] text-muted">You&apos;ll start out following @{inviter.username}, and they&apos;ll see that you joined. You can unfollow any time.</p>
      <SignupForm site={siteHost()} invite={code} />
    </>
  );
}

function Notice({ title, children, action }: { title: string; children: React.ReactNode; action: { href: string; label: string } }) {
  return (
    <>
      <h1 className="font-display text-3xl font-black tracking-tight">{title}</h1>
      <p className="mt-2 text-[15px] text-muted">{children}</p>
      <Link href={action.href} className="btn-primary mt-6 flex h-11 w-full text-[15px]">
        {action.label}
      </Link>
    </>
  );
}
