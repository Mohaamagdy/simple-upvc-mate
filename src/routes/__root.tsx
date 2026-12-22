import type { ErrorComponentProps } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { AppShell } from "@/components/AppShell";
import { AuthProvider, AuthGate } from "@/lib/auth";
import { useLang } from "@/lib/i18n";
import { BRAND_COLOR, BRAND_FAVICON, BRAND_OG_IMAGE, BRAND_TITLE, hasOwnColor } from "@/lib/brand";
import { Toaster } from "@/components/ui/sonner";
import { ConfirmHost } from "@/lib/confirm";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          الصفحة غير موجودة / Page not found
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            الرئيسية
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold">حدث خطأ ما / Something went wrong</h1>
        <div className="mt-6 flex justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"
          >
            إعادة المحاولة / Try again
          </button>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: BRAND_TITLE },
      {
        name: "description",
        content:
          "uPVC Workshop Hub is a web application for managing uPVC workshop operations, tracking sales, inventory, and finances.",
      },
      { property: "og:title", content: BRAND_TITLE },
      {
        property: "og:description",
        content: "uPVC Workshop Hub is a web application for managing uPVC workshop operations, tracking sales, inventory, and finances.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: BRAND_TITLE },
      { name: "twitter:description", content: "uPVC Workshop Hub is a web application for managing uPVC workshop operations, tracking sales, inventory, and finances." },
      { property: "og:image", content: BRAND_OG_IMAGE },
      { name: "twitter:image", content: BRAND_OG_IMAGE },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: BRAND_FAVICON, type: "image/png" },
      { rel: "apple-touch-icon", href: BRAND_FAVICON },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      {
        rel: "preconnect",
        href: "https://fonts.gstatic.com",
        crossOrigin: "anonymous",
      } as any,
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function LangSync() {
  const lang = useLang();
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    }
  }, [lang]);
  // Another company's copy: its own main colour in place of the gold.
  useEffect(() => {
    if (typeof document === "undefined" || !hasOwnColor()) return;
    document.documentElement.style.setProperty("--brand-gold", BRAND_COLOR.main);
    document.documentElement.style.setProperty("--brand-gold-2", BRAND_COLOR.deep);
  }, []);
  return null;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  // The customer's drawings approval page (0067) opens with no sign-in and none of the app around it.
  // Its short link (/a/…, 0076) opens the same page.
  const isPublic = useRouterState({ select: (st) => /^\/(approve|a)\//.test(st.location.pathname) });
  if (isPublic) {
    return (
      <QueryClientProvider client={queryClient}>
        <Outlet />
        <Toaster position="top-center" richColors />
      </QueryClientProvider>
    );
  }
  return (
    <QueryClientProvider client={queryClient}>
      <LangSync />
      <AuthProvider>
        <AuthGate>
          <AppShell>
            <Outlet />
          </AppShell>
        </AuthGate>
      </AuthProvider>
      <Toaster position="top-center" richColors />
      <ConfirmHost />
    </QueryClientProvider>
  );
}
