import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // voice test hooks exist only in test builds (NEXT_PUBLIC_VOICE_TEST=1); "" lets production drop them
  env: { NEXT_PUBLIC_VOICE_TEST: process.env.NEXT_PUBLIC_VOICE_TEST ?? "" },
  /* config options here */
};

export default nextConfig;
