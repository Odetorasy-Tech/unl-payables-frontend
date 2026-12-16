"use client";

import { useMemo, useRef, useState } from "react";
import { parseWorkbook, vendorKey, type PaymentRow } from "@/lib/parse";
import { buildAdvicesZip, groupByVendor, type AdviceOptions } from "@/lib/advice";
import { deduction, fmtDate, money, round2 } from "@/lib/money";

interface Notice {
  title: string;
  message: string;
  tone: "error" | "success";
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function AdviceGenerator() {
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [building, setBuilding] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [paymentDate, setPaymentDate] = useState(todayIso());
  const [paymentMethod, setPaymentMethod] = useState("TRANSFER");
  const [prefix, setPrefix] = useState("UNLADV");
  const [startNumber, setStartNumber] = useState(1);
  const inputRef = useRef<HTMLInputElement>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      setNotice({ tone: "error", title: "Wrong file type", message: "Please choose an Excel .xlsx file (the payables schedule)." });
      return;
    }
    setLoading(true);
    try {
      const { rows, skippedSheets } = await parseWorkbook(file);
      setRows(rows);
      setSelected(new Set());
      setFileName(file.name);
      if (!rows.length) {
        setNotice({
          tone: "error",
          title: "No payments found",
          message:
            "No sheet has a header row with 'Beneficiary' and 'INVOICE NO'. Check that the file is the payables schedule.",
        });
      } else if (skippedSheets.length) {
        setNotice({
          tone: "success",
          title: "File read",
          message: `${rows.length} payment(s) found. Sheet(s) without a payments table were skipped: ${skippedSheets.join(", ")}.`,
        });
      }
    } catch (e) {
      setNotice({
        tone: "error",
        title: "Could not read the file",
        message: `The file could not be opened as an Excel workbook. If it is password-protected, remove the password and try again. (${(e as Error).message})`,
      });
    } finally {
      setLoading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.beneficiary, r.invoiceNo, r.description, r.sheet, r.remark].some((v) => v.toLowerCase().includes(q)),
    );
  }, [rows, search]);

  // Visible rows grouped by beneficiary (see assignGroups), A-Z. One group = one advice.
  const visibleGroups = useMemo(() => {
    const map = new Map<string, PaymentRow[]>();
    for (const r of visible) {
      const k = vendorKey(r);
      map.set(k, [...(map.get(k) ?? []), r]);
    }
    return [...map.entries()]
      .map(([key, rs]) => ({ key, name: rs[0].vendorName, currency: rs[0].currency, rows: rs }))
      .sort((a, b) => (a.name || "~").localeCompare(b.name || "~") || a.currency.localeCompare(b.currency));
  }, [visible]);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const selectableVisible = visible.filter((r) => !r.problems.length);
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((r) => selected.has(r.id));

  const opts: AdviceOptions = {
    paymentDate: new Date(`${paymentDate}T00:00:00`),
    paymentMethod: paymentMethod.trim() || "TRANSFER",
    prefix: prefix.trim(),
    startNumber: Math.max(1, Math.floor(startNumber || 1)),
  };

  const selectedRows = rows.filter((r) => selected.has(r.id));
  const groups = groupByVendor(selectedRows, opts);
  const totals = new Map<string, number>();
  for (const r of selectedRows) totals.set(r.currency, round2((totals.get(r.currency) ?? 0) + r.payable));

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function toggleAllVisible() {
    setSelected((s) => {
      const n = new Set(s);
      for (const r of selectableVisible) {
        if (allVisibleSelected) n.delete(r.id);
        else n.add(r.id);
      }
      return n;
    });
  }

  function toggleGroup(rs: PaymentRow[]) {
    const ok = rs.filter((r) => !r.problems.length);
    const all = ok.length > 0 && ok.every((r) => selected.has(r.id));
    setSelected((s) => {
      const n = new Set(s);
      for (const r of ok) {
        if (all) n.delete(r.id);
        else n.add(r.id);
      }
      return n;
    });
  }

  function toggleCollapse(key: string) {
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }

  async function createAdvices() {
    if (!groups.length) return;
    if (!paymentDate) {
      setNotice({ tone: "error", title: "Payment date needed", message: "Enter the date the payments were made." });
      return;
    }
    if (!opts.prefix) {
      setNotice({ tone: "error", title: "Advice number prefix needed", message: "Enter a prefix such as UNLADV." });
      return;
    }
    setBuilding(true);
    try {
      const zip = await buildAdvicesZip(groups, opts);
      download(zip, `Payment Advices ${fmtDate(opts.paymentDate).replace(/\//g, "-")}.zip`);
      const last = opts.startNumber + groups.length - 1;
      setNotice({
        tone: "success",
        title: "Advices created",
        message: `${groups.length} advice(s) saved in the downloaded zip (${groups[0].adviceNumber} to ${groups[groups.length - 1].adviceNumber}). Next batch should start at number ${last + 1}.`,
      });
      setStartNumber(last + 1);
    } catch (e) {
      setNotice({
        tone: "error",
        title: "Advices not created",
        message: `Something went wrong while making the PDFs. Nothing was downloaded. (${(e as Error).message})`,
      });
    } finally {
      setBuilding(false);
    }
  }

  return (
    <>

      <section className="card">
        <h2>1. Upload the payables schedule</h2>
        <label
          className="drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void onFile(e.dataTransfer.files[0]);
          }}
        >
          <input ref={inputRef} type="file" accept=".xlsx" onChange={(e) => void onFile(e.target.files?.[0])} />
          {loading ? "Reading file..." : fileName ? `Loaded: ${fileName} (click to change)` : "Click to choose, or drop the .xlsx file here"}
        </label>
      </section>

      {rows.length > 0 && (
        <>
          <section className="card">
            <h2>2. Payment details</h2>
            <div className="fields">
              <label>
                Payment date
                <input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
              </label>
              <label>
                Payment method
                <input value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} />
              </label>
              <label>
                Advice no. prefix
                <input value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
              </label>
              <label>
                Starting number
                <input type="number" min={1} value={startNumber} onChange={(e) => setStartNumber(Number(e.target.value))} />
              </label>
            </div>
          </section>

          <section className="card">
            <div className="table-head">
              <h2>3. Tick the payments that were paid</h2>
              <input className="search" placeholder="Search beneficiary, invoice no..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>
                      <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} disabled={!selectableVisible.length} />
                    </th>
                    <th>Beneficiary / description</th>
                    <th>Invoice no.</th>
                    <th>Invoice date</th>
                    <th>Cur.</th>
                    <th className="num">Gross</th>
                    <th className="num">VAT</th>
                    <th className="num">Deductions</th>
                    <th className="num">Amt. payable</th>
                    <th>Remark</th>
                    <th>Sheet / row</th>
                  </tr>
                </thead>
                {visibleGroups.map((g) => {
                  const ok = g.rows.filter((r) => !r.problems.length);
                  const picked = ok.filter((r) => selected.has(r.id));
                  const isOpen = !collapsed.has(g.key);
                  return (
                    <tbody key={g.key}>
                      <tr className="group" onClick={() => toggleCollapse(g.key)}>
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={ok.length > 0 && picked.length === ok.length}
                            ref={(el) => {
                              if (el) el.indeterminate = picked.length > 0 && picked.length < ok.length;
                            }}
                            disabled={!ok.length}
                            onChange={() => toggleGroup(g.rows)}
                          />
                        </td>
                        <td colSpan={7}>
                          <span className="caret">{isOpen ? "\u25BE" : "\u25B8"}</span> {g.name || <em>No beneficiary</em>}
                          <span className="count">
                            {g.rows.length} invoice(s){picked.length ? `, ${picked.length} ticked` : ""}
                          </span>
                        </td>
                        <td className="num strong">
                          {g.currency} {money(g.rows.reduce((t, r) => t + r.payable, 0))}
                        </td>
                        <td colSpan={2} />
                      </tr>
                      {isOpen &&
                        g.rows.map((r) => {
                          const blocked = r.problems.length > 0;
                          return (
                            <tr key={r.id} className={blocked ? "blocked" : selected.has(r.id) ? "picked" : ""} onClick={() => !blocked && toggle(r.id)}>
                              <td onClick={(e) => e.stopPropagation()}>
                                <input type="checkbox" checked={selected.has(r.id)} disabled={blocked} onChange={() => toggle(r.id)} />
                              </td>
                              <td className="indent">
                                <span className="muted">{r.description || "-"}</span>
                                {blocked && <div className="issue">{r.problems.join("; ")}</div>}
                                {r.warnings.map((w) => (
                                  <div key={w} className="warn">{w}</div>
                                ))}
                              </td>
                              <td>{r.invoiceNo}</td>
                              <td>{fmtDate(r.invoiceDate)}</td>
                              <td>{r.currency}</td>
                              <td className="num">{money(r.gross)}</td>
                              <td className="num">{money(r.vat)}</td>
                              <td className="num">
                                {r.deductions.map((d) => (
                                  <div key={d.label}>
                                    {d.label} {deduction(d.amount)}
                                  </div>
                                ))}
                              </td>
                              <td className="num strong">{money(r.payable)}</td>
                              <td>{r.remark}</td>
                              <td className="muted">
                                {r.sheet} / {r.rowNumber}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  );
                })}
              </table>
            </div>
          </section>

          <section className="card actions">
            <div>
              <strong>{selectedRows.length}</strong> payment(s) selected, <strong>{groups.length}</strong> advice(s) for{" "}
              <strong>{new Set(groups.map((g) => g.vendor)).size}</strong> beneficiary(ies).
              {[...totals].map(([c, t]) => (
                <span key={c} className="total">
                  {c} {money(t)}
                </span>
              ))}
            </div>
            <button disabled={!groups.length || building} onClick={() => void createAdvices()}>
              {building ? "Creating..." : "Create advices"}
            </button>
          </section>
        </>
      )}

      {notice && (
        <div className="overlay" role="dialog" aria-modal="true" onClick={() => setNotice(null)}>
          <div className={`modal ${notice.tone}`} onClick={(e) => e.stopPropagation()}>
            <h3>{notice.title}</h3>
            <p>{notice.message}</p>
            <button onClick={() => setNotice(null)}>OK</button>
          </div>
        </div>
      )}
    </>
  );
}
