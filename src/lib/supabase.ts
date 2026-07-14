import { createClient } from "@supabase/supabase-js";

/**
 * Supabase connection.
 *
 * The URL and anon key are injected once the Lovable-managed database is
 * provisioned. They are public-safe values: all real protection comes from
 * Row Level Security policies defined in supabase/migrations.
 *
 * Values are read from Vite env vars first so local dev can use a .env file;
 * the constants below are the deployed fallback (filled after provisioning).
 */
const FALLBACK_URL = "__SUPABASE_URL__"; // TODO: fill after DB provisioning
const FALLBACK_ANON_KEY = "__SUPABASE_ANON_KEY__"; // TODO: fill after DB provisioning

const url = import.meta.env.VITE_SUPABASE_URL ?? FALLBACK_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? FALLBACK_ANON_KEY;

export const isSupabaseConfigured =
  !url.startsWith("__") && !anonKey.startsWith("__");

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
});

export type UserRole = "partner" | "accountant";

export interface Profile {
  id: string;
  name: string;
  role: UserRole;
  created_at: string;
}
