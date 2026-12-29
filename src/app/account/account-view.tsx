import Link from "next/link";
import { ProfilePicker } from "@/components/player-account";
import { Stats } from "@/components/identity";
import type { RecordCard } from "@/lib/record";
import ProfileForm from "./profile-form";

/**
 * The profile page. Phones: one column. Laptop and iPad landscape: your details and record on the
 * left, the character picker on the right (it stays in view while the left side scrolls).
 */
export default function AccountView({ email, record, avatar, userId, initialName, avatarUrl }: {
  email: string; record: RecordCard; avatar: number; userId: string; initialName: string; avatarUrl: string | null;
}) {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-[560px] flex-col px-6 py-10 lg:max-w-[1120px] lg:px-10">
      <div className="flex items-center justify-between">
        <Link href="/" className="display text-[1.4rem]">
          Mafia Online
        </Link>
        <Link href="/host" className="btn btn-ghost min-h-[44px] px-5 text-[1rem]">
          Host a game
        </Link>
      </div>
      <div className="lg:mt-6 lg:grid lg:flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start lg:gap-14">
        <section>
          <h1 className="display mt-12 text-[clamp(2.6rem,9vw,3.6rem)] lg:text-[4.2rem]">Your profile</h1>
          <p className="mt-3 text-ivory-dim">{email}</p>
          <Stats record={record} />
          <ProfileForm userId={userId} initialName={initialName} avatarUrl={avatarUrl} />
          <form action="/auth/signout" method="post" className="mt-8 lg:mt-4">
            <button className="btn btn-ghost">Sign out</button>
          </form>
        </section>
        <section className="account-cast lg:sticky lg:top-10 lg:mt-14" aria-label="Your character">
          <ProfilePicker initial={avatar} />
        </section>
      </div>
    </main>
  );
}
