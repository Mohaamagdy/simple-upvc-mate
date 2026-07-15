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
  Search,
  Bell,
  Plus,
} from "lucide-react";
import { useState } from "react";
import { useT, useLang } from "@/lib/i18n";
import { setLanguage } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type NavKey =
  | "dashboard"
  | "orders"
  | "customers"
  | "suppliers"
  | "purchases"
  | "production"
  | "installation"
  | "inventory"
  | "treasury"
  | "payments"
  | "expenses"
  | "payroll"
  | "reports"
  | "settings";

type NavItem = {
  to: string;
  key: NavKey;
  icon: typeof LayoutDashboard;
  exact?: boolean;
};

type NavGroup = { label: { ar: string; en: string }; items: NavItem[] };

const navGroups: NavGroup[] = [
  {
    label: { ar: "عام", en: "Overview" },
    items: [
      { to: "/", key: "dashboard", icon: LayoutDashboard, exact: true },
    ],
  },
  {
    label: { ar: "المبيعات", en: "Sales" },
    items: [
      { to: "/orders", key: "orders", icon: ShoppingCart },
      { to: "/customers", key: "customers", icon: Users },
    ],
  },
  {
    label: { ar: "المشتريات", en: "Purchasing" },
    items: [
      { to: "/suppliers", key: "suppliers", icon: Truck },
      { to: "/purchases", key: "purchases", icon: ShoppingBag },
    ],
  },
  {
    label: { ar: "العمليات", en: "Operations" },
    items: [
      { to: "/production", key: "production", icon: Factory },
      { to: "/installation", key: "installation", icon: Wrench },
      { to: "/inventory", key: "inventory", icon: Package },
    ],
  },
  {
    label: { ar: "المالية", en: "Finance" },
    items: [
      { to: "/treasury", key: "treasury", icon: Landmark },
      { to: "/payments", key: "payments", icon: HandCoins },
      { to: "/expenses", key: "expenses", icon: Receipt },
      { to: "/payroll", key: "payroll", icon: Wallet },
    ],
  },
  {
    label: { ar: "التحليلات", en: "Analytics" },
    items: [{ to: "/reports", key: "reports", icon: BarChart3 }],
  },
  {
    label: { ar: "الإدارة", en: "Administration" },
    items: [{ to: "/settings", key: "settings", icon: Settings }],
  },
];

const TECHNICIAN_PATHS = ["/production"];

export function AppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const lang = useLang();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const { profile, signOut } = useAuth();

  const isTechnician = profile?.role === "technician";
  const filteredGroups = isTechnician
    ? navGroups
        .map((g) => ({
          ...g,
          items: g.items.filter((i) => TECHNICIAN_PATHS.includes(i.to)),
        }))
        .filter((g) => g.items.length > 0)
    : navGroups;

  const allItems = filteredGroups.flatMap((g) => g.items);
  const allowed = !isTechnician || TECHNICIAN_PATHS.includes(path);

  const currentItem = allItems.find((n) =>
    n.exact ? path === n.to : path.startsWith(n.to),
  );

  const toggleLang = () => setLanguage(lang === "ar" ? "en" : "ar");

  const brandTitle = lang === "ar" ? "ART للنوافذ والأبواب" : "ART Windows and Doors";
  const brandSubtitle = lang === "ar" ? "نوافذ وأبواب" : "Windows & Doors";

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      {/* Sidebar */}
      <aside
        className={cn(
          "fixed lg:static z-40 top-0 h-screen w-[248px] bg-sidebar border-e border-sidebar-border transition-transform lg:translate-x-0 flex flex-col",
          lang === "ar"
            ? open
              ? "translate-x-0 right-0"
              : "translate-x-full right-0 lg:translate-x-0"
            : open
              ? "translate-x-0 left-0"
              : "-translate-x-full left-0 lg:translate-x-0",
        )}
      >
        <div className="h-20 flex flex-col justify-center px-5 border-b border-sidebar-border">
          <div className="text-[15px] font-bold tracking-tight text-white leading-tight truncate">
            {brandTitle}
          </div>
          <div className="mt-0.5 text-[11px] uppercase tracking-[0.14em] text-[color:var(--brand-gold)] font-semibold">
            {brandSubtitle}
          </div>
        </div>
        <nav className="flex-1 px-3 py-4 overflow-y-auto space-y-5">
          {filteredGroups.map((group) => (
            <div key={group.label.en}>
              <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/40">
                {lang === "ar" ? group.label.ar : group.label.en}
              </div>
              <div className="space-y-0.5">
                {group.items.map((it) => {
                  const active = it.exact
                    ? path === it.to
                    : path.startsWith(it.to);
                  const Icon = it.icon;
                  return (
                    <Link
                      key={it.to}
                      to={it.to}
                      onClick={() => setOpen(false)}
                      className={cn(
                        "flex items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium transition-colors",
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-white/70 hover:bg-sidebar-accent hover:text-white",
                      )}
                    >
                      <Icon className="h-[15px] w-[15px] shrink-0" />
                      <span className="truncate">{t(it.key)}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        {profile && (
          <div className="border-t border-sidebar-border px-4 py-3 flex items-center gap-3">
            <div className="h-8 w-8 rounded-full brand-gradient-gold flex items-center justify-center text-[12px] font-bold text-[color:var(--brand-black)]">
              {profile.name?.charAt(0)?.toUpperCase() ?? "U"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold text-white truncate">
                {profile.name}
              </div>
              <div className="text-[10px] uppercase tracking-wider text-white/40 truncate">
                {profile.role}
              </div>
            </div>
          </div>
        )}
      </aside>

      {open && (
        <div
          onClick={() => setOpen(false)}
          className="fixed inset-0 bg-black/30 z-30 lg:hidden"
        />
      )}

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 sticky top-0 z-20 bg-card/90 backdrop-blur border-b border-border flex items-center gap-3 px-4 lg:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setOpen((v) => !v)}
          >
            <Menu className="h-5 w-5" />
          </Button>
          <div className="text-sm font-semibold text-foreground truncate">
            {t((currentItem?.key ?? (isTechnician ? "production" : "dashboard")) as any)}
          </div>

          {/* Global search */}
          <div className="hidden md:flex flex-1 justify-center px-6">
            <div className="relative w-full max-w-md">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                type="search"
                placeholder={t("search")}
                className="w-full h-9 ps-9 pe-3 rounded-md border border-border bg-muted/50 text-sm outline-none focus:bg-card focus:ring-2 focus:ring-primary/30 focus:border-primary/40 transition"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 ms-auto">
            <Button
              size="sm"
              className="hidden sm:inline-flex bg-primary text-primary-foreground hover:bg-primary/90 gap-1.5"
              asChild
            >
              <Link to="/orders">
                <Plus className="h-4 w-4" />
                {lang === "ar" ? "طلب جديد" : "New Order"}
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="relative"
              aria-label="Notifications"
            >
              <Bell className="h-[18px] w-[18px]" />
              <span className="absolute top-2 end-2 h-1.5 w-1.5 rounded-full bg-[color:var(--brand-gold)]" />
            </Button>
            <Button variant="ghost" size="sm" onClick={toggleLang} className="gap-1.5">
              <Languages className="h-4 w-4" />
              {lang === "ar" ? "EN" : "AR"}
            </Button>
            {isSupabaseConfigured && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void signOut()}
                aria-label="Sign out"
              >
                <LogOut className="h-[18px] w-[18px]" />
              </Button>
            )}
          </div>
        </header>
        <main className="flex-1 p-5 lg:p-8 min-w-0">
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
