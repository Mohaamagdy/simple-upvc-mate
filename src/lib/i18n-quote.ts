/** Strings of the full-page quotation editor and the price lists page (kept apart from i18n.ts). */
export const QUOTE_T = {
  ar: {
    loading: "جاري التحميل",
    quoteNotEditable: "العرض ده اتعمد أو اترفض، ومش بيتعدّل من هنا.",
    applyToAll: "الكل ←",
    keysHint:
      "Tab للخانة اللي بعدها، وEnter في آخر سطر يفتح بند جديد بنفس مواصفات اللي فوقه. اختيار من «الكل» تحت عنوان العمود بيطبّقه على كل البنود.",
    mix: "مكس",
    priceList: "ليستة الأسعار",
    newGroup: "مجموعة جديدة",
    meshNone: "بدون",
    meshFixed: "ثابت",
    meshSliding: "جرار",
    meshPlisse: "بليسيه",
    // price lists page
    priceListsHint:
      "كل قطاع ليه ليستة أسعار أو أكتر، وواحدة منهم افتراضية بتتختار لوحدها في عرض السعر. العروض المحفوظة بتحتفظ بأسعارها ومش بتتغيّر لما الليستة تتغيّر.",
    newList: "ليستة جديدة",
    listName: "اسم الليستة",
    isDefault: "الافتراضية للقطاع",
    plissePrice: "زيادة البليسيه (للمتر)",
    copyList: "نسخ الليستة",
    deleteList: "حذف الليستة",
    addRow: "إضافة",
    name: "الاسم",
    price: "السعر",
    generalQuote: "إعدادات عامة لعروض الأسعار",
    listNeedsNames: "كل ليستة لازم يبقى ليها اسم وقطاع، وكل لون ليه اسم.",
    needOneList: "لازم يبقى فيه ليستة واحدة على الأقل.",
  },
  en: {
    loading: "Loading",
    quoteNotEditable: "This quotation is no longer open and can't be edited here.",
    applyToAll: "All ←",
    keysHint:
      "Tab moves to the next cell; Enter on the last row adds a line with the specs of the one above. Picking from «All» under a column header applies it to every line.",
    mix: "Mix",
    priceList: "Price list",
    newGroup: "New group",
    meshNone: "None",
    meshFixed: "Fixed",
    meshSliding: "Sliding",
    meshPlisse: "Plissé",
    priceListsHint:
      "Each profile has one or more price lists; its default one is picked on a new quotation. Saved quotations keep their prices when a list changes.",
    newList: "New list",
    listName: "List name",
    isDefault: "Default for the profile",
    plissePrice: "Plissé extra (per m²)",
    copyList: "Copy list",
    deleteList: "Delete list",
    addRow: "Add",
    name: "Name",
    price: "Price",
    generalQuote: "General quotation settings",
    listNeedsNames: "Every list needs a name and a profile, and every colour a name.",
    needOneList: "Keep at least one price list.",
  },
} as const;

export type QuoteTKey = keyof (typeof QUOTE_T)["ar"];

/** Label of a mesh type. */
export const MESH_KEY = {
  none: "meshNone",
  fixed: "meshFixed",
  sliding: "meshSliding",
  plisse: "meshPlisse",
} as const satisfies Record<string, QuoteTKey>;
