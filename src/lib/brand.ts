/**
 * The company's identity — one place, used everywhere.
 *
 * Every value can be set per copy of the app with a VITE_BRAND_* setting at
 * build time (see .env.brand.example). With none set, it is ART Windows,
 * exactly as before, so the original copy needs no settings at all.
 */

const env = import.meta.env as Record<string, string | undefined>;
const pick = (key: string, fallback: string) => env[key]?.trim() || fallback;

export const BRAND = {
  ar: {
    name: pick("VITE_BRAND_NAME_AR", "أرت ويندوز للأبواب والشبابيك اليو بي في سي"),
    short: pick("VITE_BRAND_SHORT_AR", "أرت ويندوز"),
    tagline: pick("VITE_BRAND_TAGLINE_AR", "للأبواب والشبابيك اليو بي في سي"),
  },
  en: {
    name: pick("VITE_BRAND_NAME_EN", "ART Windows for UPVC Works"),
    short: pick("VITE_BRAND_SHORT_EN", "ART Windows"),
    tagline: pick("VITE_BRAND_TAGLINE_EN", "for UPVC Works"),
  },
} as const;

export const brandName = (lang: "ar" | "en") => BRAND[lang].name;

/** The browser tab and link-preview title. */
export const BRAND_TITLE = pick("VITE_BRAND_TITLE", "Art Windows");
/** The assistant's name in the app («آرت بوت»). */
export const BRAND_BOT = { ar: pick("VITE_BRAND_BOT_AR", "آرت بوت"), en: pick("VITE_BRAND_BOT_EN", "Art Bot") } as const;
/** The main colour and its deeper shade (buttons, highlights, the sidebar accent). */
export const BRAND_COLOR = { main: pick("VITE_BRAND_COLOR", "#d4a23a"), deep: pick("VITE_BRAND_COLOR_2", "#c9921a") } as const;
/** Logins without an @ get this domain: «mohamed» → mohamed@artwindows.company. */
export const BRAND_LOGIN_DOMAIN = pick("VITE_BRAND_LOGIN_DOMAIN", "artwindows.company");
/** The published address: links sent to customers (drawings approval) point here. */
export const BRAND_SITE = pick("VITE_BRAND_SITE", "https://artwindows.company").replace(/\/+$/, "");
/** Optional pictures: a logo for the login page, its background, the tab icon, the link-preview image. */
export const BRAND_LOGO_URL = env.VITE_BRAND_LOGO_URL?.trim() || null;
export const BRAND_LOGIN_BG_URL = env.VITE_BRAND_LOGIN_BG_URL?.trim() || null;
export const BRAND_FAVICON = pick("VITE_BRAND_FAVICON", "/favicon.png");
export const BRAND_OG_IMAGE = pick(
  "VITE_BRAND_OG_IMAGE",
  "https://storage.googleapis.com/gpt-engineer-file-uploads/uNLxOWH5saO1Ml0i6jNoHxhRoRo2/social-images/social-1783950566606-ChatGPT_Image_Jun_4,_2026,_03_59_48_M.webp",
);

/** Is this another company's copy (its own name set)? */
export const isOtherCompany = BRAND.en.short !== "ART Windows" || BRAND.ar.short !== "أرت ويندوز";

/** Does this copy set its own colour? */
export const hasOwnColor = () => BRAND_COLOR.main !== "#d4a23a" || BRAND_COLOR.deep !== "#c9921a";

/**
 * Put this copy's assistant name into a table of interface strings («آرت بوت»
 * → its own). With no setting it returns the table untouched.
 */
export function rebrandStrings<T>(table: T): T {
  if (BRAND_BOT.ar === "آرت بوت" && BRAND_BOT.en === "Art Bot") return table;
  const walk = (o: Record<string, unknown>) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === "string") o[k] = v.replaceAll("آرت بوت", BRAND_BOT.ar).replaceAll("Art Bot", BRAND_BOT.en);
      else if (v && typeof v === "object") walk(v as Record<string, unknown>);
    }
  };
  walk(table as Record<string, unknown>);
  return table;
}

/** A picture's address that also works inside a print window: "/x.png" → "https://site/x.png". */
export function absoluteAsset(url: string): string {
  if (!url.startsWith("/") || url.startsWith("//") || typeof window === "undefined") return url;
  return `${window.location.origin}${url}`;
}

/**
 * The window-and-door mark, cut from the logo for printing on white paper:
 * no black background (saves ink), dark panes instead of light ones so they
 * show on paper. Inlined so printed pages need nothing from the server.
 */
const DEFAULT_PRINT_MARK = "data:image/png;base64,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";

/** The mark on printed pages: this copy's own picture if set, else the ART Windows mark. */
export const PRINT_MARK = env.VITE_BRAND_PRINT_MARK_URL?.trim() ? absoluteAsset(env.VITE_BRAND_PRINT_MARK_URL.trim()) : DEFAULT_PRINT_MARK;
