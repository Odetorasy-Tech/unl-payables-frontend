/**
 * Payment (remittance) advice PDF, laid out like the backend's
 * advice/templates/advice/advice_pdf.html: logo + advice no, title,
 * vendor / payment date / method, invoice table with one column per
 * deduction type, bank details, net payable box, amount in words.
 */
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import JSZip from "jszip";
import { amountInWords } from "./words";
import { deduction, fmtDate, money, round2 } from "./money";
import { vendorKey, type PaymentRow } from "./parse";

export const COMPANY_NAME = "UNITERM NIGERIA LIMITED";

export interface AdviceOptions {
  paymentDate: Date;
  paymentMethod: string;
  prefix: string;
  startNumber: number;
}

export interface AdviceGroup {
  adviceNumber: string;
  vendor: string;
  currency: string;
  rows: PaymentRow[];
  total: number;
}

const PAGE_W = 297;
const PAGE_H = 210;
const M = 12; // page margin
const PAD = 5; // padding inside the frame
const LOGO_RATIO = 368 / 108;
const LOGO_URL = "/logo.png";

export function adviceNumber(prefix: string, n: number): string {
  return `${prefix}${String(n).padStart(6, "0")}`;
}

/** Selected rows grouped by vendor (and currency), vendors in A-Z order. */
export function groupByVendor(rows: PaymentRow[], opts: AdviceOptions): AdviceGroup[] {
  const map = new Map<string, PaymentRow[]>();
  for (const r of rows) {
    const k = vendorKey(r);
    map.set(k, [...(map.get(k) ?? []), r]);
  }
  return [...map.values()]
    .sort((a, b) => a[0].beneficiary.localeCompare(b[0].beneficiary) || a[0].currency.localeCompare(b[0].currency))
    .map((rs, i) => ({
      adviceNumber: adviceNumber(opts.prefix, opts.startNumber + i),
      vendor: rs[0].beneficiary,
      currency: rs[0].currency,
      rows: rs,
      total: round2(rs.reduce((s, r) => s + r.payable, 0)),
    }));
}

let logoCache: string | null = null;
async function logoDataUrl(): Promise<string> {
  if (logoCache) return logoCache;
  const blob = await (await fetch(LOGO_URL)).blob();
  logoCache = await new Promise<string>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result as string);
    fr.onerror = rej;
    fr.readAsDataURL(blob);
  });
  return logoCache;
}

const firstNonEmpty = (rows: PaymentRow[], f: (r: PaymentRow) => string) =>
  rows.map(f).find((v) => v) ?? "";

export async function renderAdvicePdf(group: AdviceGroup, opts: AdviceOptions): Promise<Blob> {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const cur = group.currency;
  const left = M + PAD;
  const right = PAGE_W - M - PAD;

  // ---- Header: logo | advice no ----
  const logoH = 15;
  doc.addImage(await logoDataUrl(), "PNG", left, M + 3, logoH * LOGO_RATIO, logoH);
  doc.setFont("helvetica", "bold").setFontSize(10.5);
  const numW = doc.getTextWidth(group.adviceNumber);
  doc.text(group.adviceNumber, right, M + 8, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(9.5);
  doc.text("Advice No: ", right - numW, M + 8, { align: "right" });

  // ---- Title ----
  let y = M + 24;
  doc.setFont("helvetica", "bold").setFontSize(13);
  doc.text(`REMITTANCE ADVICE - ${cur}`, PAGE_W / 2, y, { align: "center", charSpace: 0.3 });
  y += 3;
  doc.setLineWidth(0.3).line(M, y, PAGE_W - M, y);

  // ---- Parties ----
  y += 6;
  doc.setFont("helvetica", "bold").setFontSize(11);
  const vendorLines = doc.splitTextToSize(`VENDOR'S NAME: ${group.vendor.toUpperCase()}`, 150);
  doc.text(vendorLines, left, y);
  doc.text(`PAYMENT DATE: ${fmtDate(opts.paymentDate)}`, right, y, { align: "right" });
  doc.text(`PAYMENT METHOD: ${opts.paymentMethod.toUpperCase()}`, right, y + 5.5, { align: "right" });
  y += Math.max(vendorLines.length * 5, 5.5) + 4;
  doc.line(M, y, PAGE_W - M, y);

  // ---- Items table ----
  // One column per deduction type present on this advice, in first-seen order.
  const dedLabels: string[] = [];
  for (const r of group.rows) for (const d of r.deductions) if (!dedLabels.includes(d.label)) dedLabels.push(d.label);

  const dedOf = (r: PaymentRow, label: string) =>
    r.deductions.filter((d) => d.label === label).reduce((s, d) => s + d.amount, 0);
  const totalDed = (r: PaymentRow) => r.deductions.reduce((s, d) => s + d.amount, 0);
  const sum = (f: (r: PaymentRow) => number) => group.rows.reduce((s, r) => s + f(r), 0);

  const head = [[
    "INVOICE OR REQ.\nNUMBER",
    "INVOICE\nDATE",
    `GROSS INV\nAMOUNT(${cur})`,
    "VAT",
    `NET INV\nAMOUNT(${cur})`,
    ...dedLabels.map((l) => `${l}\nDEDUCTION`),
    "TOTAL\nDEDUCTION",
    `AMOUNT\nPAYABLE(${cur})`,
  ]];
  const body = group.rows.map((r) => [
    r.invoiceNo,
    fmtDate(r.invoiceDate),
    money(r.gross),
    money(r.vat),
    money(r.netAmount),
    ...dedLabels.map((l) => deduction(dedOf(r, l))),
    deduction(totalDed(r)),
    money(r.payable),
  ]);
  const foot = [[
    { content: "TOTAL", colSpan: 2 },
    money(sum((r) => r.gross)),
    money(sum((r) => r.vat)),
    money(sum((r) => r.netAmount)),
    ...dedLabels.map((l) => deduction(sum((r) => dedOf(r, l)))),
    deduction(sum(totalDed)),
    money(group.total),
  ]];
  const nCols = head[0].length;
  const compact = dedLabels.length > 3;
  const numStyles: Record<number, { halign: "right" }> = {};
  for (let c = 2; c < nCols; c++) numStyles[c] = { halign: "right" };

  // Frame segments per page: [page, top, bottom].
  const frameTop = M;
  const pages: { page: number; top: number }[] = [{ page: 1, top: frameTop }];

  autoTable(doc, {
    head,
    body,
    foot,
    startY: y + 1,
    margin: { left: M + 0.5, right: M + 0.5, top: M + 2, bottom: M + 2 },
    theme: "plain",
    showFoot: "lastPage",
    styles: {
      font: "helvetica",
      fontSize: compact ? 8 : 9.5,
      cellPadding: { top: 1.6, bottom: 1.6, left: compact ? 1.2 : 2, right: compact ? 1.2 : 2 },
      textColor: 0,
      halign: "center",
      valign: "middle",
    },
    headStyles: { fontStyle: "normal", valign: "bottom", halign: "center" },
    footStyles: { fontStyle: "bold", lineWidth: 0.5, lineColor: 0, halign: "right" },
    columnStyles: { ...numStyles, [nCols - 1]: { halign: "right", fontStyle: "bold" } },
    didParseCell: (data) => {
      if (data.section === "foot" && data.column.index === 0) data.cell.styles.halign = "left";
    },
    didDrawPage: (data) => {
      const p = data.pageNumber;
      if (!pages.some((x) => x.page === p)) pages.push({ page: p, top: M });
    },
  });

  // ---- Bank details | net payable ----
  y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY) + 6;
  const blockH = 52;
  if (y + blockH > PAGE_H - M) {
    doc.addPage();
    pages.push({ page: doc.getNumberOfPages(), top: M });
    y = M + 4;
  }

  doc.setLineWidth(0.5).line(M, y, PAGE_W - M, y);
  y += 6;
  doc.setFont("helvetica", "bold").setFontSize(10);
  doc.text("VENDOR BANK DETAILS", left, y);
  doc.setFont("helvetica", "normal").setFontSize(10);
  const bank: [string, string][] = [
    ["Bank", firstNonEmpty(group.rows, (r) => r.bank) || "-"],
    ["Account name", group.vendor],
    ["Account number", firstNonEmpty(group.rows, (r) => r.accountNumber) || "-"],
    ["Tax ID", firstNonEmpty(group.rows, (r) => r.tin) || "-"],
  ];
  bank.forEach(([k, v], i) => {
    doc.setTextColor(60);
    doc.text(k, left, y + 6 + i * 5);
    doc.setTextColor(0);
    doc.text(v, left + 35, y + 6 + i * 5);
  });
  y += 6 + bank.length * 5 + 3;

  doc.setLineWidth(0.5).line(M, y, PAGE_W - M, y);
  y += 7;
  doc.setFont("helvetica", "bold").setFontSize(11.5);
  doc.text(`TOTAL AMOUNT PAYABLE (NET) - ${cur}`, left, y);
  doc.text(money(group.total), right, y, { align: "right" });
  y += 6;
  doc.setFontSize(9.5).text("Amount in words:", left, y);
  doc.setFont("helvetica", "italic");
  const words = doc.splitTextToSize(amountInWords(group.total, cur), right - left - 30);
  doc.text(words, left + 30, y);
  y += words.length * 4.5 + 3;

  // ---- Outer frame, one segment per page ----
  const lastPage = doc.getNumberOfPages();
  doc.setLineWidth(0.5);
  for (const { page, top } of pages) {
    doc.setPage(page);
    const bottom = page === lastPage ? y : PAGE_H - M;
    doc.rect(M, top, PAGE_W - 2 * M, bottom - top, "S");
  }

  // ---- Footer below the frame ----
  doc.setPage(lastPage);
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(85);
  const fy = Math.min(y + 5, PAGE_H - 4);
  doc.text(`${COMPANY_NAME} - Finance Dept (Accounts Payables)`, M, fy);
  const now = new Date();
  doc.text(
    `Generated ${fmtDate(now)} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    PAGE_W - M,
    fy,
    { align: "right" },
  );
  doc.setTextColor(0);

  return doc.output("blob");
}

/** Characters Windows and macOS refuse in file names are removed. */
const safe = (s: string) => s.replace(/[\\/:*?"<>|&#']/g, "").replace(/\s+/g, " ").trim();

export async function buildAdvicesZip(groups: AdviceGroup[], opts: AdviceOptions): Promise<Blob> {
  const zip = new JSZip();
  for (const g of groups) {
    const pdf = await renderAdvicePdf(g, opts);
    zip.file(`${g.adviceNumber} ${safe(g.vendor)} ${g.currency}.pdf`, pdf);
  }
  return zip.generateAsync({ type: "blob" });
}
