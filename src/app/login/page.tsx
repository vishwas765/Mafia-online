import Link from "next/link";
import { supabaseConfigured } from "@/lib/supabase/config";
import GoogleButton from "./google-button";

export const metadata = { title: "Sign in · Mafia Online" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next = "/host", error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-svh max-w-[520px] flex-col justify-center px-6 py-10">
      <Link href="/" className="display text-[1.4rem]">
        Mafia Online
      </Link>
      <h1 className="display mt-10 text-[clamp(2.8rem,10vw,4rem)]">Sign in to host</h1>
      <p className="mt-4 text-[1.1rem] text-ivory-dim">
        Hosts sign in so their games and profile are theirs. Players never need an account: they just scan the code.
      </p>
      {error && (
        <p role="alert" className="mt-6 rounded-2xl bg-noir-2 px-5 py-4 text-danger">
          That sign-in didn&rsquo;t work. Please try again.
        </p>
      )}
      <div className="mt-10">
        {supabaseConfigured ? (
          <GoogleButton next={next} />
        ) : (
          <p className="rounded-2xl bg-noir-2 px-5 py-4">
            Login isn&rsquo;t set up yet. Add your Supabase Project URL and publishable key to <code>.env.local</code>, then
            restart <code>npm run dev</code>. Until then, the host screen works without signing in.
          </p>
        )}
      </div>
    </main>
  );
}
