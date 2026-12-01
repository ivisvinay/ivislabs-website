import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../services/internApi";
import { computePayslip, earlierMonthsInFY, financialYear, fmtDMY, inr, monthLabel, payslipFileName, TAX_RULES } from "../../utils/payroll";
import { todayIST } from "../../utils/internDates";
import { Alert, Button, Card, Field, inputCls } from "../interns/ui";

const EMPTY = {
  code: "",
  name: "",
  designation: "",
  department: "",
  email: "",
  pan: "",
  account_no: "",
  ifsc: "",
  doj: "",
  regime: "new",
  status: "active",
  earnings: [
    { name: "Basic", monthly: "" },
    { name: "Dearness Allowance", monthly: "" },
    { name: "House Rent Allowance", monthly: "" },
    { name: "Leave & Travel Allowance", monthly: "" },
  ],
  deductions: [],
};

async function downloadPdf(slip, open = false) {
  const { buildPayslipPdf } = await import("../../utils/payslipPdf");
  const doc = buildPayslipPdf(slip);
  if (open) window.open(doc.output("bloburl"), "_blank", "noopener");
  else doc.save(payslipFileName(slip));
}

/** Admin › Payroll: employees, salary structure, monthly payslips. */
export default function PayrollAdmin({ token, onAuthError }) {
  const [employees, setEmployees] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [editing, setEditing] = useState(null); // employee object or EMPTY for new
  const [error, setError] = useState("");

  const call = useCallback(
    async (path, opts = {}) => {
      try {
        return await api(path, { ...opts, token });
      } catch (e) {
        if (e.status === 401) onAuthError();
        throw e;
      }
    },
    [token, onAuthError]
  );

  const load = useCallback(() => {
    call("/api/admin/employees")
      .then((r) => {
        setEmployees(r.employees);
        setError("");
      })
      .catch((e) => setError(e.message));
  }, [call]);
  useEffect(load, [load]);

  const selected = (employees || []).find((e) => e.id === selectedId);

  if (editing) {
    return (
      <EmployeeForm
        initial={editing}
        call={call}
        onCancel={() => setEditing(null)}
        onSaved={(emp) => {
          setEditing(null);
          setSelectedId(emp.id);
          load();
        }}
      />
    );
  }

  if (selected) {
    return <EmployeePayslips key={selected.id} employee={selected} call={call} onBack={() => setSelectedId(null)} onEdit={() => setEditing(selected)} onChanged={load} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">Employees</h2>
        <Button onClick={() => setEditing(EMPTY)}>+ Add employee</Button>
      </div>
      {error && <Alert>{error}</Alert>}
      {!employees && !error && <div className="text-sm text-slate-500">Loading…</div>}
      {employees && !employees.length && <div className="text-sm text-slate-500">No employees yet. Add one to start generating payslips.</div>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {(employees || []).map((e) => {
          const gross = e.earnings.reduce((s, x) => s + x.monthly, 0);
          return (
            <button key={e.id} onClick={() => setSelectedId(e.id)} className="text-left bg-white rounded-2xl shadow-sm border border-slate-100 p-4 hover:border-blue-300 hover:shadow transition">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{e.name}</div>
                  <div className="text-sm text-slate-500 truncate">
                    {e.designation}
                    {e.department ? ` · ${e.department}` : ""}
                  </div>
                </div>
                <span className="text-xs font-mono text-slate-400 shrink-0">#{e.code}</span>
              </div>
              <div className="mt-3 flex items-end justify-between text-sm">
                <div>
                  <div className="text-xs text-slate-400">Monthly gross</div>
                  <div className="font-semibold text-slate-800">₹{inr(gross)}</div>
                </div>
                <div className="text-right text-xs text-slate-500">
                  {e.status === "inactive" ? <span className="text-red-600">Inactive</span> : e.last_payslip ? `Last payslip: ${monthLabel(e.last_payslip)}` : "No payslips yet"}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- Employee add / edit ---------------- */

function ComponentRows({ label, rows, onChange }) {
  const set = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className="space-y-2">
      <div className="text-xs font-semibold text-slate-500 uppercase">{label}</div>
      {rows.map((r, i) => (
        <div key={i} className="flex gap-2">
          <input className={inputCls} placeholder="Component" value={r.name} onChange={(e) => set(i, "name", e.target.value)} />
          <input className={`${inputCls} w-36 text-right`} placeholder="₹ / month" inputMode="numeric" value={r.monthly} onChange={(e) => set(i, "monthly", e.target.value.replace(/[^\d]/g, ""))} />
          <Button type="button" variant="ghost" className="px-2" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove">
            ✕
          </Button>
        </div>
      ))}
      <button type="button" className="text-sm text-blue-600 hover:underline" onClick={() => onChange([...rows, { name: "", monthly: "" }])}>
        + Add {label.toLowerCase().replace(/s$/, "")}
      </button>
    </div>
  );
}

function EmployeeForm({ initial, call, onCancel, onSaved }) {
  const [f, setF] = useState(() => ({ ...EMPTY, ...initial, earnings: initial.earnings.map((x) => ({ ...x })), deductions: initial.deductions.map((x) => ({ ...x })) }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const gross = f.earnings.reduce((s, x) => s + (Number(x.monthly) || 0), 0);
  const ded = f.deductions.reduce((s, x) => s + (Number(x.monthly) || 0), 0);

  const save = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const body = {
        ...f,
        earnings: f.earnings.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), monthly: Number(x.monthly) || 0 })),
        deductions: f.deductions.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), monthly: Number(x.monthly) || 0 })),
      };
      const r = initial.id ? await call(`/api/admin/employees/${initial.id}`, { method: "PUT", body }) : await call("/api/admin/employees", { method: "POST", body });
      onSaved(r.employee);
    } catch (e2) {
      setErr(e2.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-5">
      <button type="button" onClick={onCancel} className="text-sm text-blue-600 hover:underline">
        ← Back
      </button>
      <Card title={initial.id ? `Edit ${initial.name}` : "Add employee"}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Field label="Employee code" required>
            <input className={inputCls} value={f.code} onChange={set("code")} required maxLength={20} />
          </Field>
          <Field label="Full name" required>
            <input className={inputCls} value={f.name} onChange={set("name")} required maxLength={120} />
          </Field>
          <Field label="Designation" required>
            <input className={inputCls} value={f.designation} onChange={set("designation")} required maxLength={80} />
          </Field>
          <Field label="Department">
            <input className={inputCls} value={f.department || ""} onChange={set("department")} placeholder="e.g. MANAGEMENT" />
          </Field>
          <Field label="Date of joining">
            <input type="date" className={inputCls} value={f.doj || ""} onChange={set("doj")} />
          </Field>
          <Field label="Email">
            <input type="email" className={inputCls} value={f.email || ""} onChange={set("email")} />
          </Field>
          <Field label="PAN">
            <input className={`${inputCls} uppercase`} value={f.pan || ""} onChange={set("pan")} maxLength={10} placeholder="ABCDE1234F" />
          </Field>
          <Field label="Bank account no.">
            <input className={inputCls} value={f.account_no || ""} onChange={set("account_no")} inputMode="numeric" maxLength={20} />
          </Field>
          <Field label="IFSC code">
            <input className={`${inputCls} uppercase`} value={f.ifsc || ""} onChange={set("ifsc")} maxLength={11} />
          </Field>
          <Field label="Tax regime">
            <select className={inputCls} value={f.regime} onChange={set("regime")}>
              <option value="new">{TAX_RULES.new.label}</option>
              <option value="old">{TAX_RULES.old.label}</option>
            </select>
          </Field>
          <Field label="Status">
            <select className={inputCls} value={f.status} onChange={set("status")}>
              <option value="active">Active</option>
              <option value="inactive">Inactive (left)</option>
            </select>
          </Field>
        </div>
      </Card>
      <Card title="Salary structure (per month)">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <ComponentRows label="Earnings" rows={f.earnings} onChange={(v) => setF((s) => ({ ...s, earnings: v }))} />
          <ComponentRows label="Deductions" rows={f.deductions} onChange={(v) => setF((s) => ({ ...s, deductions: v }))} />
        </div>
        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span>
            Gross <b>₹{inr(gross)}</b>
          </span>
          <span>
            Fixed deductions <b>₹{inr(ded)}</b>
          </span>
          <span>
            Net before tax <b>₹{inr(gross - ded)}</b>
          </span>
          <span className="text-slate-400">Income tax (TDS) is added to deductions automatically on each payslip.</span>
        </div>
      </Card>
      <Alert>{err}</Alert>
      <div className="flex gap-2">
        <Button disabled={busy}>{busy ? "Saving…" : "Save employee"}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/* ---------------- Payslips for one employee ---------------- */

const thisMonth = () => todayIST().slice(0, 7);

function EmployeePayslips({ employee, call, onBack, onEdit, onChanged }) {
  const [slips, setSlips] = useState(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [inp, setInp] = useState({ month: thisMonth(), payDate: todayIST(), lopDays: "0", leaveBalance: "", unrecordedMonths: null, unrecordedTds: "0" });

  const load = useCallback(() => {
    call(`/api/admin/payslips?employee_id=${employee.id}`)
      .then((r) => setSlips(r.payslips))
      .catch((e) => setErr(e.message));
  }, [call, employee.id]);
  useEffect(load, [load]);

  // Default "earlier months not on record" = FY months since joining with no saved payslip.
  const missingEarlier = useMemo(() => {
    if (!slips || !/^\d{4}-\d{2}$/.test(inp.month)) return 0;
    return earlierMonthsInFY(inp.month, employee.doj).filter((m) => !slips.some((p) => p.month === m)).length;
  }, [slips, inp.month, employee.doj]);
  const unrecordedMonths = inp.unrecordedMonths == null ? missingEarlier : inp.unrecordedMonths;

  const slip = useMemo(() => {
    if (!slips || !/^\d{4}-\d{2}$/.test(inp.month)) return null;
    return computePayslip(employee, { ...inp, unrecordedMonths }, slips.map((p) => ({ month: p.month, data: p.data })));
  }, [employee, inp, slips, unrecordedMonths]);
  const existing = slips && slips.find((p) => p.month === inp.month);

  const set = (k) => (e) => setInp((s) => ({ ...s, [k]: e.target.value, ...(k === "month" ? { unrecordedMonths: null } : {}) }));

  const save = async () => {
    if (existing && !window.confirm(`A payslip for ${monthLabel(inp.month)} already exists. Replace it?`)) return;
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await call("/api/admin/payslips", { method: "POST", body: { employee_id: employee.id, month: inp.month, pay_date: inp.payDate || null, data: slip } });
      await downloadPdf(slip);
      setMsg(`Payslip for ${slip.monthLabel} saved and downloaded.`);
      load();
      onChanged();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (p) => {
    if (!window.confirm(`Delete the ${monthLabel(p.month)} payslip? This cannot be undone.`)) return;
    try {
      await call(`/api/admin/payslips/${p.id}`, { method: "DELETE" });
      load();
      onChanged();
    } catch (e) {
      setErr(e.message);
    }
  };

  const missingIds = ["pan", "account_no", "ifsc"].filter((k) => !employee[k]);
  const fy = /^\d{4}-\d{2}$/.test(inp.month) ? financialYear(inp.month) : null;

  return (
    <div className="space-y-5">
      <button onClick={onBack} className="text-sm text-blue-600 hover:underline">
        ← All employees
      </button>
      <Card
        title={`${employee.name} · #${employee.code}`}
        actions={
          <Button variant="light" className="px-3 py-1.5 text-xs" onClick={onEdit}>
            Edit details & salary
          </Button>
        }
      >
        <div className="text-sm text-slate-600">
          {employee.designation}
          {employee.department ? ` · ${employee.department}` : ""} · joined {fmtDMY(employee.doj) || "—"} · {TAX_RULES[employee.regime].label}
        </div>
        {missingIds.length > 0 && (
          <div className="mt-3">
            <Alert kind="warning">
              {missingIds.map((k) => ({ pan: "PAN", account_no: "bank account no.", ifsc: "IFSC" })[k]).join(", ")} not set — the payslip will show "—".{" "}
              <button className="underline" onClick={onEdit}>
                Add now
              </button>
            </Alert>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <Card title="Generate payslip" className="lg:col-span-3 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <Field label="Salary month" required>
              <input type="month" className={inputCls} value={inp.month} onChange={set("month")} />
            </Field>
            <Field label="Pay date">
              <input type="date" className={inputCls} value={inp.payDate} onChange={set("payDate")} />
            </Field>
            <Field label="Loss-of-pay days">
              <input
                className={inputCls}
                inputMode="numeric"
                value={inp.targetNet && slip ? String(slip.lopDays) : inp.lopDays}
                disabled={!!inp.targetNet}
                title={inp.targetNet ? "Set from the net pay" : undefined}
                onChange={(e) => setInp((s) => ({ ...s, lopDays: e.target.value.replace(/\D/g, "") }))}
              />
            </Field>
            <Field label="Net pay (optional)" hint="Exact net; days rounded to whole">
              <input
                className={inputCls}
                inputMode="numeric"
                placeholder="e.g. 62495.75"
                value={inp.targetNet || ""}
                onChange={(e) => setInp((s) => ({ ...s, targetNet: e.target.value.replace(/[^\d.]/g, "").replace(/^(\d*\.?\d{0,2}).*$/, "$1") }))}
              />
            </Field>
            <Field label="Leave balance">
              <input className={inputCls} inputMode="numeric" value={inp.leaveBalance} onChange={set("leaveBalance")} placeholder="e.g. 5" />
            </Field>
            <Field label="Earlier months this FY" hint="Paid before, not saved here">
              <input
                className={inputCls}
                inputMode="numeric"
                value={unrecordedMonths}
                onChange={(e) => setInp((s) => ({ ...s, unrecordedMonths: Math.min(11, Number(e.target.value.replace(/\D/g, "")) || 0) }))}
              />
            </Field>
            <Field label="TDS already deducted" hint="For those earlier months">
              <input className={inputCls} inputMode="numeric" value={inp.unrecordedTds} onChange={(e) => setInp((s) => ({ ...s, unrecordedTds: e.target.value.replace(/\D/g, "") }))} />
            </Field>
          </div>
          {fy && (
            <p className="text-xs text-slate-400 mt-3">
              FY {fy.label}: yearly income = saved payslips + {unrecordedMonths} earlier month{unrecordedMonths === 1 ? "" : "s"} at the current salary + this month + the rest of the year projected.
            </p>
          )}
          {slip && (
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ["Payable days", `${slip.payableDays} / ${slip.daysInMonth}`],
                ["Gross", `₹${inr(slip.gross)}`],
                ["Deductions", `₹${inr(slip.totalDeductions)}`],
                ["Net pay", `₹${inr(slip.net)}`],
                ["Annual taxable", `₹${inr(slip.yearly.total)}`],
                ["Net taxable", `₹${inr(slip.netTaxable)}`],
                [`Tax FY ${slip.tax.fy}`, `₹${inr(slip.tax.netTax)}`],
                ["TDS this month", `₹${inr(slip.tax.thisMonth)}`],
              ].map(([k, v]) => (
                <div key={k} className={`rounded-xl px-3 py-2 ${k === "Net pay" ? "bg-blue-50" : "bg-slate-50"}`}>
                  <div className="text-[11px] text-slate-500">{k}</div>
                  <div className="font-semibold text-slate-900">{v}</div>
                </div>
              ))}
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={save} disabled={!slip || busy}>
              {busy ? "Saving…" : existing ? "Replace & download PDF" : "Save & download PDF"}
            </Button>
            <Button variant="light" onClick={() => downloadPdf(slip, true)} disabled={!slip}>
              Preview PDF
            </Button>
          </div>
          {msg && (
            <div className="mt-3">
              <Alert kind="success">{msg}</Alert>
            </div>
          )}
          {err && (
            <div className="mt-3">
              <Alert>{err}</Alert>
            </div>
          )}
        </Card>

        <Card title="Payslip history" className="lg:col-span-2 min-w-0">
          {!slips && <div className="text-sm text-slate-500">Loading…</div>}
          {slips && !slips.length && <div className="text-sm text-slate-500">No payslips yet.</div>}
          <ul className="divide-y divide-slate-100">
            {(slips || []).map((p) => (
              <li key={p.id} className="py-2.5 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-slate-900">{monthLabel(p.month)}</div>
                  <div className="text-xs text-slate-500">
                    Net ₹{inr(p.net)}
                    {p.pay_date ? ` · paid ${fmtDMY(p.pay_date)}` : ""}
                  </div>
                </div>
                <Button variant="light" className="px-3 py-1.5 text-xs" onClick={() => downloadPdf(p.data)}>
                  ⬇ PDF
                </Button>
                <button className="text-xs text-slate-400 hover:text-red-600" onClick={() => remove(p)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-400 mt-3">Saved payslips re-download exactly as issued, even after salary changes.</p>
        </Card>
      </div>
    </div>
  );
}
