import { redirect } from "next/navigation";
import { supabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { faceIndex } from "@/game/portraits";
import { recordCard } from "@/lib/record";
import AccountView from "./account-view";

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
    <AccountView
      email={user.email ?? ""}
      record={recordCard(user.user_metadata.mafia_record)}
      avatar={faceIndex(user.user_metadata.mafia_avatar)}
      userId={user.id}
      initialName={profile?.display_name ?? ""}
      avatarUrl={profile?.avatar_url ?? null}
    />
  );
}
