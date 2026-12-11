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
const FALLBACK_URL = "https://olbqfadgnjpbywepzapc.supabase.co";
const FALLBACK_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9sYnFmYWRnbmpwYnl3ZXB6YXBjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQwMDk5ODAsImV4cCI6MjA5OTU4NTk4MH0.SBto4PkPVt2GqxMjG6XJR0vaDtm3QMBUVrfTwiSI3FA";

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

export type UserRole = "partner" | "accountant" | "technician" | "sales";

export interface Profile {
  id: string;
  name: string;
  role: UserRole;
  created_at: string;
  active?: boolean;
  /** May use Art Bot (0036). */
  ai_enabled?: boolean;
}
