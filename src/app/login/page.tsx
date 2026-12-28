import { redirect } from "next/navigation";
import { supabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { SignIn } from "@/components/identity";
import GoogleButton from "./google-button";

export const metadata = { title: "Sign in · Mafia Online" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const params = await searchParams;
  const next = /^\/(host|account|play\/[a-zA-Z]{4})$/.test(params.next ?? "") ? params.next! : "/account";
  if (supabaseConfigured && (await (await createClient()).auth.getUser()).data.user) redirect(next);
  return <SignIn host={next==="/host"} guest={next.startsWith("/play/")?next:"/"} action={<>
    {params.error && <p role="alert">Sign-in failed. Please try again.</p>}
    {supabaseConfigured ? <GoogleButton next={next}/> : <p>Sign-in is unavailable on this server.</p>}
  </>}/>;
}
