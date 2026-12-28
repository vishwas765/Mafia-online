import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { ProfilePicker } from "@/components/player-account";
import { Stats } from "@/components/identity";
import { faceIndex } from "@/game/portraits";
import { recordCard } from "@/lib/record";
import ProfileForm from "./profile-form";

export const metadata = { title: "Your profile · Mafia Online" };

export default async function AccountPage() {
  if (!supabaseConfigured) redirect("/login");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/account");
  // RLS: this only ever returns the signed-in person's own row
  const { data: profile } = await supabase.from("profiles").select("display_name, avatar_url").eq("id", user.id).maybeSingle();

  return (
    <main className="mx-auto flex min-h-svh max-w-[560px] flex-col px-6 py-10">
      <div className="flex items-center justify-between">
        <Link href="/" className="display text-[1.4rem]">
          Mafia Online
        </Link>
        <Link href="/host" className="btn btn-ghost min-h-[44px] px-5 text-[1rem]">
          Host a game
        </Link>
      </div>
      <h1 className="display mt-12 text-[clamp(2.6rem,9vw,3.6rem)]">Your profile</h1>
      <p className="mt-3 text-ivory-dim">{user.email}</p>
      <Stats record={recordCard(user.user_metadata.mafia_record)} />
      <ProfilePicker initial={faceIndex(user.user_metadata.mafia_avatar)} />
      <ProfileForm
        userId={user.id}
        initialName={profile?.display_name ?? ""}
        avatarUrl={profile?.avatar_url ?? null}
      />
      <form action="/auth/signout" method="post" className="mt-12">
        <button className="btn btn-ghost">Sign out</button>
      </form>
    </main>
  );
}
