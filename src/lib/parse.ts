import type ExcelJS from "exceljs";
import { round2 } from "./money";

export interface Deduction {
  label: string; // e.g. "WHT", "NCD"
  amount: number; // always <= 0
}

export interface PaymentRow {
  id: string;
  sheet: string;
  rowNumber: number;
  currency: string;
  invoiceDate: Date | null;
  beneficiary: string;
  tin: string;
  description: string;
  netAmount: number; // amount before VAT
  vat: number;
  gross: number;
  deductions: Deduction[];
  payable: number;
  invoiceNo: string;
  accountNumber: string;
  bank: string;
  poNo: string;
  remark: string;
  /** Missing mandatory values. A row with problems cannot be selected. */
  problems: string[];
  /** Figures that don't add up. Shown, but the row can still be selected. */
  warnings: string[];
  /** Same value for every payment to the same beneficiary (see assignGroups). */
  groupKey: string;
  /** Name printed on the advice: the spelling used most often in the group. */
  vendorName: string;
}

export interface ParseResult {
  rows: PaymentRow[];
  skippedSheets: string[];
}

type Field =
  | "invoiceDate" | "beneficiary" | "tin" | "description" | "netAmount" | "vat" | "gross"
  | "payable" | "invoiceNo" | "accountNumber" | "bank" | "poNo";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Which field a header belongs to. Order matters: specific checks first. */
function fieldFor(header: string): Field | "deduction" | null {
  const h = header.toLowerCase().trim();
  const n = norm(h);
  if (!n) return null;
  if (n.startsWith("invoiceddate") || n.startsWith("invoicedate")) return "invoiceDate";
  if (n.startsWith("beneficiary") || n === "vendor" || n === "vendorname") return "beneficiary";
  if (n === "tin" || n === "taxid") return "tin";
  if (n.includes("description")) return "description";
  if (n.includes("payable")) return "payable";
  if (n.startsWith("invoiceno") || n.startsWith("invoicenumber")) return "invoiceNo";
  if (n.includes("gross")) return "gross";
  if (n.includes("vatable")) return null;
  if (n.includes("vat")) return "vat";
  // "Amount B/4 NCD" is a subtotal, not a deduction.
  if (n.startsWith("amount") && (n.includes("b4") || n.includes("before"))) return null;
  if (/^amount(\(|\s*$|\s*[a-z]{3}\)?$)/.test(h) || /^amount\s*\(/.test(h)) return "netAmount";
  if (n.includes("wht") || n.includes("ncd") || n.includes("cabotage") || n.includes("deduction") || n.includes("retention"))
    return "deduction";
  if (n.startsWith("acc") && n.includes("number")) return "accountNumber";
  if (n === "bank" || n === "bankname") return "bank";
  if (n === "pono" || n === "ponumber" || n === "po") return "poNo";
  return null;
}

/** "WHT 5 %" -> "WHT", "1% NCD" -> "NCD". */
function deductionLabel(header: string): string {
  return header.replace(/[\d.]+\s*%/g, "").replace(/\s+/g, " ").trim().toUpperCase() || header.toUpperCase();
}

/** The plain value of a cell: formula results, rich text and hyperlinks unwrapped. */
function cellValue(cell: ExcelJS.Cell): unknown {
  const v = cell.value as unknown;
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const o = v as Record<string, unknown>;
    if ("result" in o) return o.result instanceof Object && "error" in (o.result as object) ? null : o.result;
    if ("formula" in o || "sharedFormula" in o) return null; // formula with no saved result
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join("");
    if ("text" in o) return o.text;
    if ("error" in o) return null;
  }
  return v;
}

function text(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/[,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (s === "" || s === "-") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function date(v: unknown): Date | null {
  if (v instanceof Date) {
    // Excel dates come in as UTC midnight; rebuild as a local date.
    return new Date(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate());
  }
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const ms = Math.round((v - 25569) * 86400000);
    const d = new Date(ms);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  const m = text(v).match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    return new Date(y, Number(m[2]) - 1, Number(m[1]));
  }
  return null;
}

/** Currency from the "Amount(NGN)" header, the sheet title ("... - NGN") or the sheet name. */
function detectCurrency(ws: ExcelJS.Worksheet, headerRow: number, headers: Map<number, string>): string {
  for (const h of headers.values()) {
    const m = h.match(/amount\s*\(\s*([A-Za-z]{3})\s*\)/i);
    if (m) return m[1].toUpperCase();
  }
  for (let r = 1; r < headerRow; r++) {
    for (const c of ws.getRow(r).values as unknown[]) {
      const m = text(c).match(/-\s*([A-Z]{3})\s*$/);
      if (m) return m[1];
    }
  }
  const name = ws.name.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(name) ? name : "NGN";
}

function findHeaderRow(ws: ExcelJS.Worksheet): number | null {
  const last = Math.min(ws.rowCount, 30);
  for (let r = 1; r <= last; r++) {
    const cells = (ws.getRow(r).values as unknown[]).map((v) => norm(text(v)));
    if (cells.some((c) => c.startsWith("beneficiary")) && cells.some((c) => c.startsWith("invoiceno"))) return r;
  }
  return null;
}

export async function parseWorkbook(file: File): Promise<ParseResult> {
  // Loaded on demand so the big Excel library stays out of the first page load.
  const { default: Excel } = await import("exceljs");
  const wb = new Excel.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());

  const rows: PaymentRow[] = [];
  const skippedSheets: string[] = [];

  wb.eachSheet((ws) => {
    const headerRow = findHeaderRow(ws);
    if (!headerRow) {
      skippedSheets.push(ws.name);
      return;
    }

    const headers = new Map<number, string>();
    ws.getRow(headerRow).eachCell((cell, col) => {
      const h = text(cellValue(cell));
      if (h) headers.set(col, h);
    });

    const cols: Partial<Record<Field, number>> = {};
    const deductionCols: { col: number; label: string }[] = [];
    for (const [col, h] of headers) {
      const f = fieldFor(h);
      if (f === "deduction") deductionCols.push({ col, label: deductionLabel(h) });
      else if (f && cols[f] === undefined) cols[f] = col;
    }
    const lastHeaderCol = Math.max(...headers.keys());
    const currency = detectCurrency(ws, headerRow, headers);

    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (f: Field) => (cols[f] ? cellValue(row.getCell(cols[f]!)) : null);

      const beneficiary = text(get("beneficiary")).replace(/\s+/g, " ");
      const invoiceNo = text(get("invoiceNo"));
      const payableRaw = num(get("payable"));
      const grossRaw = num(get("gross"));

      // Blank or total lines.
      if (!beneficiary && !invoiceNo && payableRaw === null && grossRaw === null) continue;
      if (!invoiceNo && /total/i.test(beneficiary)) continue;

      const vat = num(get("vat")) ?? 0;
      const gross = grossRaw ?? 0;
      const netAmount = num(get("netAmount")) ?? round2(gross - vat);
      const deductions = deductionCols.map(({ col, label }) => ({
        label,
        amount: -Math.abs(num(cellValue(row.getCell(col))) ?? 0),
      }));
      const payable = payableRaw ?? 0;

      // Anything typed after the last headed column (e.g. "PAID 4/12/2026").
      const remark: string[] = [];
      row.eachCell((cell, col) => {
        if (col > lastHeaderCol) {
          const t = text(cellValue(cell));
          if (t) remark.push(t);
        }
      });

      const problems: string[] = [];
      const invoiceDate = date(get("invoiceDate"));
      if (!invoiceDate) problems.push("Invoice date missing");
      if (!beneficiary) problems.push("Beneficiary missing");
      if (!invoiceNo) problems.push("Invoice no. missing");
      if (grossRaw === null) problems.push("Gross amount missing");
      if (payableRaw === null) problems.push("Amount payable missing");
      if (!cols.vat) problems.push("No VAT column in sheet");

      const warnings: string[] = [];
      const expected = round2(netAmount + deductions.reduce((s, d) => s + d.amount, 0));
      if (payableRaw !== null && Math.abs(expected - payable) > 0.05)
        warnings.push(`Amount payable ${payable.toFixed(2)} differs from amount less deductions ${expected.toFixed(2)}`);

      rows.push({
        id: `${ws.name}!${r}`,
        sheet: ws.name,
        rowNumber: r,
        currency,
        invoiceDate,
        beneficiary,
        tin: text(get("tin")),
        description: text(get("description")),
        netAmount,
        vat,
        gross,
        deductions,
        payable,
        invoiceNo,
        accountNumber: text(get("accountNumber")),
        bank: text(get("bank")),
        poNo: text(get("poNo")),
        remark: remark.join(" "),
        problems,
        warnings,
        groupKey: "",
        vendorName: beneficiary,
      });
    }
  });

  assignGroups(rows);
  return { rows, skippedSheets };
}

/**
 * Name with spelling noise removed, so these all match:
 * "Botmot Nigeria Limited", "BOTMOT NIG. LTD", "Botmot Nigeria Ltd."
 */
export function normalizeName(name: string): string {
  return ` ${name.toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9]+/g, " ")} `
    .replace(/ LIMITED /g, " LTD ")
    .replace(/ NIGERIA /g, " NIG ")
    .replace(/ COMPANY /g, " CO ")
    .replace(/ INTERNATIONAL /g, " INTL ")
    .replace(/ ENTERPRISES? /g, " ENT ")
    .replace(/ SERVICES? /g, " SERV ")
    .replace(/ THE /g, " ")
    .replace(/\s+/g, "")
    .trim();
}

/** TIN digits only; too short to trust means "no TIN". */
function normalizeTin(tin: string): string {
  const d = tin.replace(/\D/g, "");
  return d.length >= 6 ? d : "";
}

/**
 * Puts every payment to the same beneficiary in one group, per currency.
 * Two payments are the same beneficiary when their names match after
 * normalizeName, or when they carry the same TIN.
 */
export function assignGroups(rows: PaymentRow[]): void {
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };

  const firstByName = new Map<string, number>();
  const firstByTin = new Map<string, number>();
  rows.forEach((r, i) => {
    const name = normalizeName(r.beneficiary);
    if (name) {
      const k = `${name}|${r.currency}`;
      if (firstByName.has(k)) union(i, firstByName.get(k)!);
      else firstByName.set(k, i);
    }
    const tin = normalizeTin(r.tin);
    if (tin) {
      const k = `${tin}|${r.currency}`;
      if (firstByTin.has(k)) union(i, firstByTin.get(k)!);
      else firstByTin.set(k, i);
    }
  });

  const members = new Map<number, PaymentRow[]>();
  rows.forEach((r, i) => {
    const root = find(i);
    members.set(root, [...(members.get(root) ?? []), r]);
  });

  for (const [root, rs] of members) {
    const counts = new Map<string, number>();
    for (const r of rs) if (r.beneficiary) counts.set(r.beneficiary, (counts.get(r.beneficiary) ?? 0) + 1);
    const name = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "";
    for (const r of rs) {
      r.groupKey = name ? `${root}|${r.currency}` : `~no-name|${r.id}`;
      r.vendorName = name;
    }
  }
}

/** Grouping key: one advice per key. */
export function vendorKey(r: PaymentRow): string {
  return r.groupKey;
}
