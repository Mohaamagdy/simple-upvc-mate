import { useT, type TKey } from "@/lib/i18n";
import { fmtMoney } from "@/lib/format";

/**
 * «Remaining» on a customer / supplier card. Below zero the party has money in
 * credit: shown in green, without the minus sign. A customer's credit reads
 * «ليه رصيد»; on a supplier card pass creditLabel "stOurCredit" («لينا رصيد»).
 */
export function BalanceCell({
  value,
  creditLabel = "stHasCredit",
}: {
  value: number;
  creditLabel?: TKey;
}) {
  const t = useT();
  const credit = value < -0.005;
  return (
    <div data-balance={credit ? "credit" : value > 0.005 ? "owes" : "settled"}>
      <div className="text-muted-foreground">{t(credit ? creditLabel : "remaining")}</div>
      <div
        className={`font-semibold text-sm ${credit ? "text-success" : value > 0.005 ? "text-destructive" : ""}`}
      >
        {fmtMoney(Math.abs(value))}
      </div>
    </div>
  );
}
