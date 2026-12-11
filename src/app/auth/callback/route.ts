/** Google sends the host back here after signing in; swap the code for a session, then continue. */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const nextParam = searchParams.get("next") ?? "/host";
  // only allow a path on this site, never a full URL to somewhere else
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/host";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${next}`);
  }
  return NextResponse.redirect(`${origin}/login?error=1`);
}
