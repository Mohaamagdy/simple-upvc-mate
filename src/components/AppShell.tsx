import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  HardHat,
  LayoutDashboard,
  ShoppingCart,
  FileText,
  Users,
  Truck,
  Package,
  Receipt,
  Wallet,
  Landmark,
  Factory,
  Wrench,
  HandCoins,
  PiggyBank,
  BarChart3,
  Settings,
  Tags,
  Bot,
  BotMessageSquare,
  Ruler,
  CalendarClock,
  ShoppingBag,
  Hammer,
  Languages,
  LogOut,
  KeyRound,
  Menu,
  Plus,
} from "lucide-react";
import { useState } from "react";
import { useT, useLang } from "@/lib/i18n";
import { setLanguage, useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { crmAttentionCount } from "@/lib/crm";
import { BRAND } from "@/lib/brand";
import { isSupabaseConfigured } from "@/lib/supabase";
import { canUseAi } from "@/lib/quote-ai";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ChangePasswordDialog } from "@/components/ChangePassword";

type NavKey =
  | "dashboard"
  | "quotations"
  | "orders"
  | "customers"
  | "referrers"
  | "suppliers"
  | "bills"
  | "production"
  | "installation"
  | "inventory"
  | "treasury"
  | "payments"
  | "expenses"
  | "payroll"
  | "advances"
  | "reports"
  | "priceLists"
  | "artBot"
  | "measureTrials"
  | "moneyBot"
  | "obligations"
  | "fixedAssets"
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
      // The order work flows in: customer → quotation → order.
      { to: "/art-bot", key: "artBot", icon: Bot },
      { to: "/measure-trials", key: "measureTrials", icon: Ruler },
      { to: "/customers", key: "customers", icon: Users },
      { to: "/referrers", key: "referrers", icon: HardHat },
      { to: "/quotations", key: "quotations", icon: FileText },
      { to: "/orders", key: "orders", icon: ShoppingCart },
    ],
  },
  {
    label: { ar: "المشتريات", en: "Purchasing" },
    items: [
      { to: "/suppliers", key: "suppliers", icon: Truck },
      { to: "/bills", key: "bills", icon: ShoppingBag },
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
      { to: "/money-bot", key: "moneyBot", icon: BotMessageSquare },
      { to: "/obligations", key: "obligations", icon: CalendarClock },
      { to: "/treasury", key: "treasury", icon: Landmark },
      { to: "/payments", key: "payments", icon: HandCoins },
      { to: "/expenses", key: "expenses", icon: Receipt },
      { to: "/payroll", key: "payroll", icon: Wallet },
      { to: "/advances", key: "advances", icon: PiggyBank },
      { to: "/assets", key: "fixedAssets", icon: Hammer },
    ],
  },
  {
    label: { ar: "التحليلات", en: "Analytics" },
    items: [{ to: "/reports", key: "reports", icon: BarChart3 }],
  },
  {
    label: { ar: "الإدارة", en: "Administration" },
    items: [
      { to: "/price-lists", key: "priceLists", icon: Tags },
      { to: "/settings", key: "settings", icon: Settings },
    ],
  },
];

const TECHNICIAN_PATHS = ["/production", "/installation"];
const SALES_PATHS = ["/", "/quotations", "/orders", "/customers", "/referrers", "/art-bot", "/measure-trials"];

export function AppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const lang = useLang();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const { profile, signOut } = useAuth();

  const isTechnician = profile?.role === "technician";
  const isSales = profile?.role === "sales";
  const isMoneyUser = profile?.role === "partner" || profile?.role === "accountant";
  // A number, not an array: a fresh array from a selector re-renders forever.
  const pendingPayments = useStore(
    (s) => s.paymentRequests.filter((p) => p.status === "pending").length,
  );
  // Overdue + due today + never contacted, among the customers this user sees.
  const crmAttention = useStore((s) => crmAttentionCount(s.customers, s.activities));
  const limitedPaths = isTechnician ? TECHNICIAN_PATHS : isSales ? SALES_PATHS : null;
  // Settings are the partners' only; the accountant also keeps the price lists.
  const hiddenPaths = [
    ...(profile?.role === "accountant" ? ["/settings"] : []),
    // Art Bot: switched off per user by a partner (0036).
    ...(canUseAi(profile) ? [] : ["/art-bot", "/measure-trials"]),
  ];
  const filteredGroups = navGroups
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (i) => (!limitedPaths || limitedPaths.includes(i.to)) && !hiddenPaths.includes(i.to),
      ),
    }))
    .filter((g) => g.items.length > 0);

  const allItems = filteredGroups.flatMap((g) => g.items);
  // "/" must match exactly — every path starts with "/".
  const allowed =
    (!limitedPaths ||
      limitedPaths.some((p) => (p === "/" ? path === "/" : path.startsWith(p)))) &&
    !hiddenPaths.some((p) => path.startsWith(p));

  const currentItem = allItems.find((n) =>
    n.exact ? path === n.to : path.startsWith(n.to),
  );

  const toggleLang = () => setLanguage(lang === "ar" ? "en" : "ar");

  const brandTitle = BRAND[lang].short;
  const brandSubtitle = BRAND[lang].tagline;

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      {/* Sidebar */}
      <aside
        className={cn(
          "fixed lg:sticky z-40 top-0 h-screen shrink-0 w-[248px] bg-sidebar border-e border-sidebar-border transition-transform lg:translate-x-0 flex flex-col",
          lang === "ar"
            ? open
              ? "translate-x-0 right-0"
              : "translate-x-full right-0 lg:translate-x-0"
            : open
              ? "translate-x-0 left-0"
              : "-translate-x-full left-0 lg:translate-x-0",
        )}
      >
        <div className="h-16 shrink-0 flex flex-col justify-center px-5 border-b border-sidebar-border">
          <div className="text-[15px] font-bold tracking-tight text-white leading-tight truncate">
            {brandTitle}
          </div>
          <div className="mt-0.5 text-[11px] uppercase tracking-[0.14em] text-[color:var(--brand-gold)] font-semibold">
            {brandSubtitle}
          </div>
        </div>
        {/* No visible scrollbar: nav is sized to fit. overflow-y-auto stays only as a hidden safety net for very short screens. */}
        <nav className="flex-1 min-h-0 px-3 py-3 space-y-3 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {filteredGroups.map((group) => (
            <div key={group.label.en}>
              {group.items.length > 1 && (
                <div className="px-3 mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/40">
                  {lang === "ar" ? group.label.ar : group.label.en}
                </div>
              )}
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
                        "flex items-center gap-3 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors",
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-white/70 hover:bg-sidebar-accent hover:text-white",
                      )}
                    >
                      <Icon className="h-[15px] w-[15px] shrink-0" />
                      <span className="truncate">{t(it.key)}</span>
                      {it.key === "customers" && !isTechnician && crmAttention > 0 && (
                        <span
                          className="ms-auto rounded-full bg-red-500 px-1.5 text-[10px] font-bold leading-[18px] text-white"
                          aria-label={t("myFollowUps")}
                        >
                          {crmAttention}
                        </span>
                      )}
                      {it.key === "payments" && isMoneyUser && pendingPayments > 0 && (
                        <span
                          className="ms-auto rounded-full bg-amber-400 px-1.5 text-[10px] font-bold leading-[18px] text-black"
                          aria-label={t("pendingPayments")}
                        >
                          {pendingPayments}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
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
            {t((currentItem?.key ?? (isTechnician ? "production" : isSales ? "quotations" : "dashboard")) as any)}
          </div>

          <div className="flex items-center gap-1.5 ms-auto">
            {!isTechnician && (
              <Button
                size="sm"
                className="hidden sm:inline-flex bg-primary text-primary-foreground hover:bg-primary/90 gap-1.5"
                asChild
              >
                <Link to="/quotations" hash="new">
                  <Plus className="h-4 w-4" />
                  {lang === "ar" ? "عرض سعر جديد" : "New Quotation"}
                </Link>
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={toggleLang} className="gap-1.5">
              <Languages className="h-4 w-4" />
              {lang === "ar" ? "EN" : "AR"}
            </Button>
            {profile && (
              <div className="flex items-center gap-2 ps-2 ms-1 border-s border-border">
                <div className="h-8 w-8 shrink-0 rounded-full brand-gradient-gold flex items-center justify-center text-[12px] font-bold text-[color:var(--brand-black)]">
                  {profile.name?.charAt(0)?.toUpperCase() ?? "U"}
                </div>
                <div className="hidden md:block min-w-0 max-w-[140px] leading-tight">
                  <div className="text-[12px] font-semibold text-foreground truncate">
                    {profile.name}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground truncate">
                    {profile.role}
                  </div>
                </div>
              </div>
            )}
            {isSupabaseConfigured && profile && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setPwOpen(true)}
                aria-label={t("changePassword")}
                title={t("changePassword")}
              >
                <KeyRound className="h-[18px] w-[18px]" />
              </Button>
            )}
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
                to={isSales ? "/quotations" : isTechnician ? "/production" : "/"}
                className="mt-3 inline-block text-sm text-primary"
              >
                {t(isSales ? "quotations" : isTechnician ? "production" : "dashboard")} →
              </Link>
            </div>
          )}
        </main>
      </div>
      <ChangePasswordDialog open={pwOpen} setOpen={setPwOpen} />
    </div>
  );
}
