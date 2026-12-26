import { createClient } from "@supabase/supabase-js";
import { isOtherCompany } from "./brand";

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

const envUrl: string | undefined = import.meta.env.VITE_SUPABASE_URL;
const onOriginalDb = (envUrl ?? FALLBACK_URL) === FALLBACK_URL;
// Another company's copy must bring its own database: never fall back to ART
// Windows' data. Unset, the app shows itself as not set up instead.
const url = isOtherCompany && onOriginalDb ? "__needs_its_own_database__" : (envUrl ?? FALLBACK_URL);
const anonKey: string =
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  (onOriginalDb ? FALLBACK_ANON_KEY : (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "__missing_key__"));

/** Another company's copy that hasn't been given its own database yet. */
export const needsOwnDatabase = isOtherCompany && onOriginalDb;

export const isSupabaseConfigured =
  !url.startsWith("__") && !anonKey.startsWith("__");

// A copy that isn't set up gets a client that reaches nowhere, never a crash.
export const supabase = createClient(isSupabaseConfigured ? url : "https://not-configured.invalid", isSupabaseConfigured ? anonKey : "none", {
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
  /** The technicians' supervisor: production only (0081). Missing until the database has it. */
  production_only?: boolean;
  created_at: string;
  active?: boolean;
  /** May use Art Bot (0036). */
  ai_enabled?: boolean;
}
