import {
  createContext,
  useContext,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, isSupabaseConfigured, needsOwnDatabase, type Profile } from "./supabase";
import { refreshAll } from "./db";
import { startAutoRefresh } from "./auto-refresh";
import { BRAND, BRAND_LOGIN_BG_URL, BRAND_LOGIN_DOMAIN, BRAND_LOGO_URL } from "./brand";
import defaultLoginBg from "@/assets/login-bg.jpg";
import defaultLogoFull from "@/assets/logo-full-dark.png";

const loginBg = BRAND_LOGIN_BG_URL ?? defaultLoginBg;
const logoFull = BRAND_LOGO_URL ?? defaultLogoFull;

/**
 * Logins live in Supabase Auth as emails, but people sign in with a plain
 * username. We attach a hidden internal domain so "mego" becomes a valid login.
 * If the value already contains "@", it is treated as a real email — this keeps
 * older email-based logins working.
 */
export const LOGIN_DOMAIN = BRAND_LOGIN_DOMAIN;

export function usernameToEmail(input: string): string {
  const v = input.trim();
  if (!v) return v;
  return v.includes("@") ? v.toLowerCase() : `${v.toLowerCase()}@${LOGIN_DOMAIN}`;
}

export function emailToUsername(email: string): string {
  const suffix = `@${LOGIN_DOMAIN}`;
  return email.endsWith(suffix) ? email.slice(0, -suffix.length) : email;
}

/** Set just before signing a deactivated user out, read by the login page. */
let signedOutReason = "";

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({
  session: null,
  profile: null,
  loading: true,
  signOut: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  // Whose profile has been fetched. Until it matches the signed-in user we
  // don't know their role, so we keep showing "loading" — otherwise the app
  // briefly renders as if they were a partner (full sidebar, owner dashboard).
  const [profileFor, setProfileFor] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!session?.user) {
      setProfile(null);
      setProfileFor(null);
      return;
    }
    const uid = session.user.id;
    supabase
      .from("profiles")
      .select("*")
      .eq("id", uid)
      .single()
      .then(({ data }) => {
        if (cancelled) return;
        // Deactivated (0031): the database already refuses them everything;
        // sign them out instead of showing an empty app.
        if ((data as Profile | null)?.active === false) {
          signedOutReason = "الحساب ده موقوف. كلم الشريك. / This account is deactivated.";
          void supabase.auth.signOut();
          return;
        }
        setProfile((data as Profile | null) ?? null);
        setProfileFor(uid);
      });
    return () => {
      cancelled = true;
    };
  }, [session?.user?.id]);

  // Load all business data from the shared database once logged in.
  useEffect(() => {
    if (!session?.user) return;
    refreshAll().catch((e) => console.error("Failed to load data", e));
    // Then keep it fresh: on coming back to the app and every 2 minutes on screen.
    return startAutoRefresh(refreshAll);
  }, [session?.user?.id]);

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        loading: loading || (!!session?.user && profileFor !== session.user.id),
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}


function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(() => {
    const r = signedOutReason;
    signedOutReason = "";
    return r;
  });
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    const { error: err } = await supabase.auth.signInWithPassword({
      email: usernameToEmail(email),
      password,
    });
    setSubmitting(false);
    if (err)
      setError(
        /banned/i.test(err.message)
          ? "الحساب ده موقوف. كلم الشريك. / This account is deactivated."
          : "بيانات الدخول غير صحيحة / Invalid credentials",
      );
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center px-4 py-10 overflow-hidden">
      <img
        src={loginBg}
        alt=""
        className="absolute inset-0 w-full h-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-br from-black/80 via-black/60 to-black/80" />

      <div className="relative w-full max-w-md">
        <div className="flex justify-center mb-6">
          <div className="rounded-xl bg-[#161616] px-6 py-4 shadow-lg ring-1 ring-white/10">
            <img
              src={logoFull}
              alt={BRAND.en.name}
              className="h-10 object-contain"
            />
          </div>
        </div>

        <form
          onSubmit={submit}
          className="rounded-2xl bg-white p-8 shadow-2xl ring-1 ring-black/5"
        >
          <h1 className="text-xl font-bold text-foreground text-center">
            {BRAND.ar.name}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground text-center">
            Professional ERP for Windows &amp; Doors Manufacturing
          </p>

          <label className="mt-7 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Username
            <input
              type="text"
              dir="ltr"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary normal-case tracking-normal font-normal"
            />
          </label>

          <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Password
            <input
              type="password"
              dir="ltr"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary normal-case tracking-normal font-normal"
            />
          </label>

          {error && (
            <p className="mt-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-6 w-full rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60 transition"
          >
            {submitting ? "Signing in…" : "Sign in"}
          </button>

          <p className="mt-6 text-center text-[11px] uppercase tracking-wider text-muted-foreground">
            {BRAND.en.name}
          </p>
        </form>
      </div>
    </div>
  );
}

/**
 * Gate: until the database is provisioned (placeholders unfilled) the app
 * runs exactly as before — no login required. Once configured, it requires
 * a signed-in user for everything.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  if (needsOwnDatabase) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-center" data-needs-database>
        <p className="text-sm text-muted-foreground">
          النسخة دي لسه مش متوصلة بقاعدة البيانات بتاعتها.
          <br />
          This copy isn't connected to its own database yet.
        </p>
      </div>
    );
  }
  if (!isSupabaseConfigured) return <>{children}</>;
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <p className="text-sm text-muted-foreground">جاري التحميل...</p>
      </div>
    );
  }
  if (!session) return <LoginPage />;
  return <>{children}</>;
}
