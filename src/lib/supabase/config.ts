/**
 * Supabase settings, read from .env.local.
 * Only the PUBLISHABLE (anon) key is used anywhere in this app. It is safe in the browser because
 * Row Level Security decides what each signed-in person can read or change.
 * Never put the secret (service_role) key in this project.
 */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

/** False until the URL and key are filled in. The game still runs without login while false. */
export const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);
