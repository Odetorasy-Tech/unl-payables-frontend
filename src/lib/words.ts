/**
 * Amount in words, matching the backend (num2words, title case, hyphens
 * removed): 2522000 NGN -> "Two Million, Five Hundred And Twenty Two Thousand Naira Only".
 * Kobo/cents are always included when non-zero.
 */
const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion", "trillion"];

const CURRENCY_NAMES: Record<string, [string, string]> = {
  NGN: ["Naira", "Kobo"],
  USD: ["US Dollars", "Cents"],
  EUR: ["Euros", "Cents"],
  GBP: ["Pounds Sterling", "Pence"],
};

function under100(n: number): string {
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  return n % 10 ? `${t} ${ONES[n % 10]}` : t;
}

function under1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (!h) return under100(r);
  return r ? `${ONES[h]} hundred and ${under100(r)}` : `${ONES[h]} hundred`;
}

function words(n: number): string {
  if (n === 0) return "zero";
  const groups: number[] = [];
  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (!g) continue;
    let text = under1000(g);
    if (SCALES[i]) text += ` ${SCALES[i]}`;
    else if (groups.length > 1 && g < 100) text = `and ${text}`;
    parts.push(text);
  }
  // "and five" joins without a comma, like num2words ("one thousand and five").
  return parts.reduce((acc, p) => (acc ? (p.startsWith("and ") ? `${acc} ${p}` : `${acc}, ${p}`) : p), "");
}

const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

export function amountInWords(amount: number, currency: string): string {
  const cents = Math.round(Math.abs(amount) * 100);
  const whole = Math.floor(cents / 100);
  const minor = cents % 100;
  const [major, minorName] = CURRENCY_NAMES[currency] ?? [currency, "Minor Units"];
  let text = `${title(words(whole))} ${major}`;
  if (minor) text += `, ${title(words(minor))} ${minorName}`;
  if (amount < 0) text = `Minus ${text}`;
  return `${text} Only`;
}
