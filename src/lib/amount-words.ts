/**
 * Amounts in words, for receipts ("only ... pounds").
 * Arabic follows the usual Egyptian receipt wording: "فقط ... جنيهاً مصرياً لا غير".
 */

const AR_ONES = [
  "", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة",
  "عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر",
  "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر",
];
const AR_TENS = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const AR_HUNDREDS = ["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"];

/** 0–999 in Arabic words. */
function arBelowThousand(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(AR_HUNDREDS[h]);
  if (rest) {
    if (rest < 20) parts.push(AR_ONES[rest]);
    else {
      const o = rest % 10;
      const t = Math.floor(rest / 10);
      parts.push(o ? `${AR_ONES[o]} و${AR_TENS[t]}` : AR_TENS[t]);
    }
  }
  return parts.join(" و");
}

/** One scale group: (singular, dual, plural 3–10, accusative 11+). */
const AR_SCALES: [string, string, string, string][] = [
  ["", "", "", ""],
  ["ألف", "ألفان", "آلاف", "ألفاً"],
  ["مليون", "مليونان", "ملايين", "مليوناً"],
  ["مليار", "ملياران", "مليارات", "ملياراً"],
];

function arGroup(n: number, scale: number): string {
  if (n === 0) return "";
  if (scale === 0) return arBelowThousand(n);
  const [one, two, few, many] = AR_SCALES[scale];
  if (n === 1) return one;
  if (n === 2) return two;
  // The noun follows the last two digits: 300 ألف, 5 آلاف, 15 ألفاً.
  const r = n % 100;
  if (r === 0 || r <= 2) return `${arBelowThousand(n)} ${one}`;
  if (r <= 10) return `${arBelowThousand(n)} ${few}`;
  return `${arBelowThousand(n)} ${many}`;
}

export function arabicNumberWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "صفر";
  const groups: string[] = [];
  let scale = 0;
  while (n > 0 && scale < AR_SCALES.length) {
    const g = n % 1000;
    if (g) groups.unshift(arGroup(g, scale));
    n = Math.floor(n / 1000);
    scale++;
  }
  return groups.join(" و");
}

/** "فقط ألف ومائتان وخمسون جنيهاً مصرياً و٥٠ قرشاً لا غير" */
export function arabicAmountWords(amount: number): string {
  const pounds = Math.floor(Math.abs(amount));
  const piasters = Math.round((Math.abs(amount) - pounds) * 100);
  let s = `فقط ${arabicNumberWords(pounds)} جنيهاً مصرياً`;
  if (piasters) s += ` و${arabicNumberWords(piasters)} قرشاً`;
  return `${s} لا غير`;
}

// ---------- English ----------
const EN_ONES = [
  "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_SCALES = ["", "thousand", "million", "billion"];

function enBelowThousand(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(`${EN_ONES[Math.floor(n / 100)]} hundred`);
  const rest = n % 100;
  if (rest) {
    if (rest < 20) parts.push(EN_ONES[rest]);
    else parts.push(EN_TENS[Math.floor(rest / 10)] + (rest % 10 ? `-${EN_ONES[rest % 10]}` : ""));
  }
  return parts.join(" and ");
}

export function englishAmountWords(amount: number): string {
  let n = Math.floor(Math.abs(amount));
  const piasters = Math.round((Math.abs(amount) - n) * 100);
  const groups: string[] = [];
  let scale = 0;
  if (n === 0) groups.push("zero");
  while (n > 0 && scale < EN_SCALES.length) {
    const g = n % 1000;
    if (g) groups.unshift(`${enBelowThousand(g)}${EN_SCALES[scale] ? ` ${EN_SCALES[scale]}` : ""}`);
    n = Math.floor(n / 1000);
    scale++;
  }
  let s = `${groups.join(" ")} Egyptian pounds`;
  if (piasters) s += ` and ${enBelowThousand(piasters)} piasters`;
  return `${s.charAt(0).toUpperCase()}${s.slice(1)} only`;
}
