/** The reports page's tabs (?tab=…); "profit" when none. Sales is the partners' only. */
export const REPORT_TABS = ["profit", "collect", "staff", "partners", "sales"] as const;
export type ReportTab = (typeof REPORT_TABS)[number];
export const reportTabOf = (v: unknown): ReportTab => (REPORT_TABS as readonly unknown[]).includes(v) ? (v as ReportTab) : "profit";
