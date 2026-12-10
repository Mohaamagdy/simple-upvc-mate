/** Strings added with the full-page quotation editor (kept apart from i18n.ts). */
export const QUOTE_T = {
  ar: {
    loading: "جاري التحميل",
    quoteNotEditable: "العرض ده اتعمد أو اترفض، ومش بيتعدّل من هنا.",
    applyToAll: "الكل ←",
    keysHint:
      "Tab للخانة اللي بعدها، وEnter في آخر سطر يفتح بند جديد بنفس مواصفات اللي فوقه. اختيار من «الكل» تحت عنوان العمود بيطبّقه على كل البنود.",
  },
  en: {
    loading: "Loading",
    quoteNotEditable: "This quotation is no longer open and can't be edited here.",
    applyToAll: "All ←",
    keysHint:
      "Tab moves to the next cell; Enter on the last row adds a line with the specs of the one above. Picking from «All» under a column header applies it to every line.",
  },
} as const;

export type QuoteTKey = keyof (typeof QUOTE_T)["ar"];
