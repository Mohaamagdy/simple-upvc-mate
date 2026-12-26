import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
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
  BarChart3,
  Settings,
  Tags,
  Bot,
  Calculator,
  Hammer,
  Languages,
  LogOut,
  KeyRound,
  Menu,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useT, useLang } from "@/lib/i18n";
import { setLanguage, useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { crmAttentionCount } from "@/lib/crm";
import { leaveLists } from "@/lib/list-view";
import { pendingChangeRequests, useDrawingSharesWatch } from "@/components/DrawingsApproval";
import { QUOTE_T } from "@/lib/i18n-quote";
import { FLOOR_T } from "@/lib/i18n-floor";
import { BRAND } from "@/lib/brand";
import { isSupabaseConfigured } from "@/lib/supabase";
import { canUseAi } from "@/lib/quote-ai";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ChangePasswordDialog } from "@/components/ChangePassword";
import { SectionTabs, type SectionTab } from "@/components/SectionTabs";
import { REPORT_TABS, reportTabOf, type ReportTab } from "@/lib/report-tabs";
import type { TKey } from "@/lib/i18n";

const REPORT_TAB_KEY: Record<ReportTab, TKey> = {
  profit: "rtProfit",
  collect: "rtCollect",
  staff: "rtStaff",
  partners: "rtPartners",
  sales: "rtSales",
};

/** An assistant's link in the top bar (Art Bot, money assistant): its name shows on wide screens. */
function TopIcon({ to, label, active, icon: Icon, id }: { to: string; label: string; active: boolean; icon: typeof Bot; id: string }) {
  return (
    <Link
      to={to}
      data-top-icon={id}
      aria-current={active ? "page" : undefined}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2 text-[13px] font-medium transition-colors xl:px-3",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border text-foreground hover:border-primary hover:text-primary",
      )}
    >
      <Icon className="h-[18px] w-[18px] shrink-0" />
      <span className="hidden xl:inline">{label}</span>
    </Link>
  );
}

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
  | "settings"
  | "purchases"
  | "employees"
  | "otherIncome";

type NavItem = {
  to: string;
  key: NavKey;
  icon: typeof LayoutDashboard;
  exact?: boolean;
  /** Pages joined under this entry, shown as tabs at the top of each. */
  tabs?: { to: string; key: NavKey }[];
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
      // Art Bot and the money assistant are icons in the top bar.
      {
        to: "/customers",
        key: "customers",
        icon: Users,
        tabs: [
          { to: "/customers", key: "customers" },
          { to: "/referrers", key: "referrers" },
        ],
      },
      { to: "/quotations", key: "quotations", icon: FileText },
      { to: "/orders", key: "orders", icon: ShoppingCart },
    ],
  },
  {
    label: { ar: "المشتريات", en: "Purchasing" },
    items: [
      {
        to: "/suppliers",
        key: "purchases",
        icon: Truck,
        tabs: [
          { to: "/suppliers", key: "suppliers" },
          { to: "/bills", key: "bills" },
        ],
      },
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
      {
        to: "/expenses",
        key: "expenses",
        icon: Receipt,
        tabs: [
          { to: "/expenses", key: "expenses" },
          { to: "/obligations", key: "obligations" },
          { to: "/other-income", key: "otherIncome" },
        ],
      },
      {
        to: "/payroll",
        key: "employees",
        icon: Wallet,
        tabs: [
          { to: "/payroll", key: "payroll" },
          { to: "/advances", key: "advances" },
        ],
      },
      { to: "/assets", key: "fixedAssets", icon: Hammer },
    ],
  },
  {
    label: { ar: "التحليلات", en: "Analytics" },
    // Its tabs (report parts + measuring trials) are built in AppShell.
    items: [{ to: "/reports", key: "reports", icon: BarChart3, tabs: [{ to: "/measure-trials", key: "measureTrials" }] }],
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
// Measuring trials moved into the reports (partners and accountant), not the sales team's.
const SALES_PATHS = ["/", "/quotations", "/orders", "/customers", "/referrers", "/art-bot"];
/** "/" must match exactly — every path starts with "/". */
const under = (path: string, to: string) => (to === "/" ? path === "/" : path === to || path.startsWith(to + "/"));
const onItem = (path: string, it: NavItem) => (it.exact ? path === it.to : under(path, it.to) || !!it.tabs?.some((x) => under(path, x.to)));

const NAV_SMALL_KEY = "nav:small";
/** New and existing quotations: the wide line table. */
const isQuoteEditor = (path: string) => /^\/quotations\/[^/]+$/.test(path);

export function AppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const lang = useLang();
  const path = useRouterState({ select: (s) => s.location.pathname });
  // A primitive, not the search object: the tab of the reports page.
  const reportTab = useRouterState({ select: (s) => (s.location.search as { tab?: unknown }).tab });
  const [open, setOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const { profile, signOut } = useAuth();

  // Desktop side nav: full, or a narrow strip of icons. The choice is remembered;
  // the quotation editor narrows it by itself on screens under 1440 px so its
  // table gets the whole width, until the user opens it again on that page.
  const [pinnedSmall, setPinnedSmall] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [pageChoice, setPageChoice] = useState<boolean | null>(null);
  useEffect(() => {
    setPinnedSmall(localStorage.getItem(NAV_SMALL_KEY) === "1");
    const mq = window.matchMedia("(max-width: 1439px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  useEffect(() => setPageChoice(null), [path]);
  useEffect(() => leaveLists(path), [path]);
  const autoSmall = narrow && isQuoteEditor(path);
  const small = pageChoice ?? (autoSmall || pinnedSmall);
  // The nav sits on the right in Arabic: its "close" arrow points the other way.
  const NavToggleIcon = lang === "ar" ? (small ? PanelRightOpen : PanelRightClose) : small ? PanelLeftOpen : PanelLeftClose;
  const toggleSmall = () => {
    if (autoSmall) return setPageChoice(!small);
    setPinnedSmall(!small);
    localStorage.setItem(NAV_SMALL_KEY, small ? "0" : "1");
  };

  const isTechnician = profile?.role === "technician";
  const isSales = profile?.role === "sales";
  const isMoneyUser = profile?.role === "partner" || profile?.role === "accountant";
  // A number, not an array: a fresh array from a selector re-renders forever.
  const pendingPayments = useStore(
    (s) => s.paymentRequests.filter((p) => p.status === "pending").length,
  );
  // Materials the supervisor confirmed, waiting for the office (0081).
  const usedWaiting = useStore((s) => s.usedMaterials.filter((u) => u.status === "pending").length);
  // Overdue + due today + never contacted, among the customers this user sees.
  const crmAttention = useStore((s) => crmAttentionCount(s.customers, s.activities));
  // Customers' change requests on the drawings nobody has acted on yet (0067).
  const changeRequests = useStore((s) => (isTechnician ? 0 : pendingChangeRequests(s).length));
  useDrawingSharesWatch(!isTechnician);
  const limitedPaths = isTechnician ? TECHNICIAN_PATHS : isSales ? SALES_PATHS : null;
  // Settings are the partners' only; the accountant also keeps the price lists.
  const hiddenPaths = [
    ...(profile?.role === "accountant" ? ["/settings"] : []),
    // Art Bot: switched off per user by a partner (0036).
    ...(canUseAi(profile) ? [] : ["/art-bot", "/measure-trials"]),
    // The supervisor runs production, not installation (0081).
    ...(isTechnician && profile?.production_only ? ["/installation"] : []),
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
  const canSee = (to: string) => (!limitedPaths || limitedPaths.includes(to)) && !hiddenPaths.includes(to);

  const currentItem = allItems.find((n) => onItem(path, n));
  const fullPage = under(path, "/art-bot") || under(path, "/money-bot");

  // Tabs on the pages joined under one side-nav entry (list pages only, not /bills/new …).
  let tabs: SectionTab[] = [];
  if (currentItem?.key === "reports" && (path === "/reports" || path === "/measure-trials")) {
    const cur = path === "/reports" ? reportTabOf(reportTab) : "measure";
    tabs = REPORT_TABS.filter((x) => x !== "sales" || profile?.role === "partner").map((x) => ({
      id: x,
      label: t(REPORT_TAB_KEY[x]),
      to: "/reports",
      search: x === "profit" ? {} : ({ tab: x } as Record<string, string>),
      active: cur === x,
    }));
    if (canSee("/measure-trials")) tabs.push({ id: "measure", label: t("measureTrials"), to: "/measure-trials", active: cur === "measure" });
  } else if (currentItem?.tabs?.some((x) => path === x.to)) {
    tabs = currentItem.tabs
      .filter((x) => canSee(x.to))
      .map((x) => ({ id: x.to.slice(1), label: t(x.key), to: x.to, active: path === x.to }));
  }

  const toggleLang = () => setLanguage(lang === "ar" ? "en" : "ar");

  const brandTitle = BRAND[lang].short;
  const brandSubtitle = BRAND[lang].tagline;

  return (
    <div className="min-h-screen flex overflow-x-clip bg-background text-foreground">
      {/* Sidebar */}
      <aside
        className={cn(
          "fixed lg:sticky z-40 top-0 h-screen shrink-0 w-[248px] bg-sidebar border-e border-sidebar-border transition-[transform,width] lg:translate-x-0 flex flex-col",
          small && "lg:w-[68px]",
          lang === "ar"
            ? open
              ? "translate-x-0 right-0"
              : "translate-x-full right-0 lg:translate-x-0"
            : open
              ? "translate-x-0 left-0"
              : "-translate-x-full left-0 lg:translate-x-0",
        )}
        data-nav-small={small ? "1" : "0"}
      >
        <div className={cn("h-16 shrink-0 flex items-center gap-2 px-5 border-b border-sidebar-border", small && "lg:justify-center lg:px-0")}>
          <div className={cn("min-w-0 flex-1", small && "lg:hidden")}>
            <div className="text-[15px] font-bold tracking-tight text-white leading-tight truncate">
              {brandTitle}
            </div>
            <div className="mt-0.5 text-[11px] uppercase tracking-[0.14em] text-[color:var(--brand-gold)] font-semibold truncate">
              {brandSubtitle}
            </div>
          </div>
          <button
            type="button"
            onClick={toggleSmall}
            data-nav-toggle
            aria-label={t(small ? "navExpand" : "navCollapse")}
            title={t(small ? "navExpand" : "navCollapse")}
            className="hidden lg:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/60 hover:bg-sidebar-accent hover:text-white"
          >
            <NavToggleIcon className="h-[18px] w-[18px]" />
          </button>
        </div>
        {/* No visible scrollbar: nav is sized to fit. overflow-y-auto stays only as a hidden safety net for very short screens. */}
        <nav className="flex-1 min-h-0 px-3 py-3 space-y-3 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {filteredGroups.map((group) => (
            <div key={group.label.en}>
              {group.items.length > 1 && (
                <div className={cn("px-3 mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/40", small && "lg:hidden")}>
                  {lang === "ar" ? group.label.ar : group.label.en}
                </div>
              )}
              {group.items.length > 1 && small && <div className="mx-3 mb-1.5 hidden border-t border-white/10 lg:block" />}
              <div className="space-y-0.5">
                {group.items.map((it) => {
                  const active = onItem(path, it);
                  const Icon = it.icon;
                  const badge =
                    it.key === "quotations" && changeRequests > 0
                      ? { n: changeRequests, cls: "bg-red-500 text-white", label: QUOTE_T[lang].changeRequestsTitle }
                      : it.key === "customers" && !isTechnician && crmAttention > 0
                      ? { n: crmAttention, cls: "bg-red-500 text-white", label: t("myFollowUps") }
                      : it.key === "payments" && isMoneyUser && pendingPayments > 0
                        ? { n: pendingPayments, cls: "bg-amber-400 text-black", label: t("pendingPayments") }
                        : it.key === "production" && isMoneyUser && usedWaiting > 0
                          ? { n: usedWaiting, cls: "bg-amber-400 text-black", label: FLOOR_T[lang].waiting }
                          : null;
                  return (
                    <Link
                      key={it.to}
                      to={it.to}
                      onClick={() => setOpen(false)}
                      title={small ? t(it.key) : undefined}
                      data-nav-active={active ? "" : undefined}
                      className={cn(
                        "relative flex items-center gap-3 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors",
                        small && "lg:justify-center lg:px-0 lg:py-2",
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-white/70 hover:bg-sidebar-accent hover:text-white",
                      )}
                    >
                      <Icon className={cn("h-[15px] w-[15px] shrink-0", small && "lg:h-[18px] lg:w-[18px]")} />
                      <span className={cn("truncate", small && "lg:sr-only")}>{t(it.key)}</span>
                      {badge && (
                        <span
                          className={cn(
                            "ms-auto rounded-full px-1.5 text-[10px] font-bold leading-[18px]",
                            badge.cls,
                            small && "lg:absolute lg:-top-1 lg:end-1 lg:ms-0 lg:px-1 lg:text-[9px] lg:leading-[15px]",
                          )}
                          aria-label={badge.label}
                        >
                          {badge.n}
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
          <div className="flex items-center gap-1.5 ms-auto">
            {!isTechnician && (
              <Button
                size="sm"
                className="hidden sm:inline-flex bg-primary text-primary-foreground hover:bg-primary/90 gap-1.5"
                asChild
              >
                <Link to="/quotations" hash="new" data-glass-btn="gold">
                  <Plus className="h-4 w-4" />
                  {lang === "ar" ? "عرض سعر جديد" : "New Quotation"}
                </Link>
              </Button>
            )}
            {/* The two assistants: only for who may use them. */}
            {!isTechnician && canUseAi(profile) && (
              <TopIcon to="/art-bot" label={t("artBot")} active={under(path, "/art-bot")} icon={Bot} id="art-bot" />
            )}
            {isMoneyUser && (
              <TopIcon to="/money-bot" label={t("moneyBot")} active={under(path, "/money-bot")} icon={Calculator} id="money-bot" />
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
                onClick={() => signOut()}
                aria-label="Sign out"
              >
                <LogOut className="h-[18px] w-[18px]" />
              </Button>
            )}
          </div>
        </header>
        {/* The two assistants take the whole page (like WhatsApp on a desktop). */}
        <main className={cn("flex-1 min-w-0", fullPage ? "" : "p-5 lg:p-8")}>
          {allowed ? (
            <>
              <SectionTabs tabs={tabs} />
              {children}
            </>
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
