import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

// Only the pages that need a session. Players' phone pages (/play) never require login.
export const config = {
  matcher: ["/host/:path*", "/account/:path*", "/login", "/auth/:path*"],
};
