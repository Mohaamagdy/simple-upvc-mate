import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  LayoutDashboard,
  ShoppingCart,
  Users,
  Truck,
  Package,
  Receipt,
  Wallet,
  Landmark,
  Factory,
  Wrench,
  HandCoins,
  BarChart3,
  Settings,
  ShoppingBag,
  Languages,
  LogOut,
  Menu,
} from "lucide-react";
import logoFull from "@/assets/logo-full-dark.png";
import logoIcon from "@/assets/logo-icon.png";
import { useState } from "react";
import { useT, useLang } from "@/lib/i18n";
import { setLanguage, useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const navItems = [
  { to: "/", key: "dashboard" as const, icon: LayoutDashboard, exact: true },
  { to: "/treasury", key: "treasury" as const, icon: Landmark },
  { to: "/payments", key: "payments" as const, icon: HandCoins },
  { to: "/orders", key: "orders" as const, icon: ShoppingCart },
  { to: "/customers", key: "customers" as const, icon: Users },
  { to: "/suppliers", key: "suppliers" as const, icon: Truck },
  { to: "/purchases", key: "purchases" as const, icon: ShoppingBag },
  { to: "/production", key: "production" as const, icon: Factory },
  { to: "/installation", key: "installation" as const, icon: Wrench },
  { to: "/inventory", key: "inventory" as const, icon: Package },
  { to: "/expenses", key: "expenses" as const, icon: Receipt },
  { to: "/payroll", key: "payroll" as const, icon: Wallet },
  { to: "/reports", key: "reports" as const, icon: BarChart3 },
  { to: "/settings", key: "settings" as const, icon: Settings },
];

/**
 * The technician's shop floor. Everything else is money, and they don't get it
 * — the database refuses them those tables anyway. This just stops them from
 * staring at screens that would only ever show zeros.
 */
const TECHNICIAN_PATHS = ["/production"];

export function AppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const lang = useLang();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const { profile, signOut } = useAuth();
  const company = useStore((s) => s.company);

  // The workshop's own name, once it has been set in Settings.
  const brand = company.name?.trim() || t("appName");
  const initial = brand.charAt(0) || "u";

  const isTechnician = profile?.role === "technician";
  const items = isTechnician
    ? navItems.filter((n) => TECHNICIAN_PATHS.includes(n.to))
    : navItems;
  const allowed = !isTechnician || TECHNICIAN_PATHS.includes(path);

  const toggleLang = () => setLanguage(lang === "ar" ? "en" : "ar");

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      {/* Sidebar */}
      <aside
        className={cn(
          "fixed lg:static z-40 top-0 h-screen w-64 bg-sidebar border-e border-sidebar-border transition-transform lg:translate-x-0",
          lang === "ar"
            ? open
              ? "translate-x-0 right-0"
              : "translate-x-full right-0 lg:translate-x-0"
            : open
              ? "translate-x-0 left-0"
              : "-translate-x-full left-0 lg:translate-x-0",
        )}
      >
        <div className="h-20 flex items-center px-4 border-b border-sidebar-border">
          <div className="flex items-center gap-3 min-w-0 w-full">
            <img
              src={logoIcon}
              alt="ART Windows & Doors"
              className="h-10 w-10 shrink-0 object-contain"
            />
            <img
              src={logoFull}
              alt="ART Windows & Doors"
              className="hidden sm:block h-10 object-contain object-left min-w-0"
              title={brand}
            />
          </div>
        </div>
        <nav className="p-3 space-y-1 overflow-y-auto h-[calc(100vh-4rem)]">
          {items.map((it) => {
            const active = it.exact ? path === it.to : path.startsWith(it.to);
            const Icon = it.icon;
            return (
              <Link
                key={it.to}
                to={it.to}
                onClick={() => setOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-sidebar-foreground hover:bg-sidebar-accent",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{t(it.key)}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      {open && (
        <div
          onClick={() => setOpen(false)}
          className="fixed inset-0 bg-black/30 z-30 lg:hidden"
        />
      )}

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 sticky top-0 z-20 bg-card/80 backdrop-blur border-b border-border flex items-center justify-between px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setOpen((v) => !v)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <div className="text-sm text-muted-foreground truncate">
              {t(
                (items.find((n) =>
                  n.exact ? path === n.to : path.startsWith(n.to),
                )?.key ?? (isTechnician ? "production" : "dashboard")) as any,
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {profile && (
              <span className="hidden sm:inline text-xs text-muted-foreground">
                {profile.name}
              </span>
            )}
            <Button variant="outline" size="sm" onClick={toggleLang}>
              <Languages className="h-4 w-4 me-1.5" />
              {lang === "ar" ? "EN" : "AR"}
            </Button>
            {isSupabaseConfigured && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void signOut()}
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </Button>
            )}
          </div>
        </header>
        <main className="flex-1 p-4 lg:p-6 min-w-0">
          {allowed ? (
            children
          ) : (
            <div className="card-surface p-8 text-center">
              <p className="text-sm text-muted-foreground">{t("notYourScreen")}</p>
              <Link
                to="/production"
                className="mt-3 inline-block text-sm text-primary"
              >
                {t("production")} →
              </Link>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
