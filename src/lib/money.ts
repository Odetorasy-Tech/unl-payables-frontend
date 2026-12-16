/** Rounds to 2 decimal places, avoiding float drift (0.1 + 0.2 style). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** 1234.5 -> "1,234.50"; zero -> "-" (same as the backend `money` filter). */
export function money(n: number): string {
  const v = round2(n);
  if (v === 0) return "-";
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Deductions print in brackets: -52000 -> "(52,000.00)"; zero -> "-". */
export function deduction(n: number): string {
  const v = Math.abs(round2(n));
  if (v === 0) return "-";
  return `(${money(v)})`;
}

export function fmtDate(d: Date | null): string {
  if (!d) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}
