import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  // The custom server may see its internal listener instead of Render’s public origin.
  const origin = process.env.RENDER_EXTERNAL_URL || request.nextUrl.origin;
  const code = searchParams.get("code");
  const path = request.cookies.get("mafia_return")?.value ?? "";
  const next = /^\/(host|account|play\/[a-zA-Z]{4})$/.test(path) ? path : "/account";
  let destination = "/login?error=1&next=" + encodeURIComponent(next);
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) destination = next;
  }
  const response = NextResponse.redirect(new URL(destination, origin));
  response.cookies.set("mafia_return", "", { path: "/auth/callback", maxAge: 0 });
  return response;
}
