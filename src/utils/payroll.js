// Payslip calculation for IVIS LABS payroll.
//
// A payslip is a snapshot: it is computed here from the employee's salary
// structure plus the month's inputs, then stored by the Worker as-is.
//
// Income tax (TDS) follows the Income-tax slabs below. CHECK THESE EACH
// FINANCIAL YEAR (Union Budget) — they are the only tax rules in the app.
// Not handled: surcharge (income above ₹50 lakh), declared investments /
// exemptions (old regime 80C, HRA exemption etc.), perquisites.

export const COMPANY = {
  short: "IVIS LABS",
  name: "IVIS LABS Private Limited",
  address: "113/A First Floor, Temple Road, Jayalakshmipuram, Mysuru, Karnataka - 570012",
};

export const TAX_RULES = {
  new: {
    label: "New Regime",
    standardDeduction: 75000,
    // [upper limit of slab, rate]
    slabs: [
      [400000, 0],
      [800000, 0.05],
      [1200000, 0.1],
      [1600000, 0.15],
      [2000000, 0.2],
      [2400000, 0.25],
      [Infinity, 0.3],
    ],
    rebateLimit: 1200000, // Section 87A: no tax up to this taxable income (with marginal relief)
  },
  old: {
    label: "Old Regime",
    standardDeduction: 50000,
    slabs: [
      [250000, 0],
      [500000, 0.05],
      [1000000, 0.2],
      [Infinity, 0.3],
    ],
    rebateLimit: 500000,
  },
};
const CESS = 0.04; // Health & education cess

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Money is kept to the paisa; whole amounts print without decimals (66,667), others with two (62,495.75).
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const inr = (n) => {
  const v = round2(n);
  return Number.isInteger(v) ? v.toLocaleString("en-IN") : v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
export const daysInMonth = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
export const monthLabel = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
};
export const fmtDMY = (iso) => (iso ? iso.split("-").reverse().join("/") : "");

/** Financial year (Apr–Mar) of a "YYYY-MM" month: { start: 2026, label: "2026 - 27", months: ["2026-04", …, "2027-03"] } */
export function financialYear(ym) {
  const [y, m] = ym.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  const months = [];
  for (let i = 0; i < 12; i++) {
    const mm = ((3 + i) % 12) + 1;
    const yy = start + (3 + i >= 12 ? 1 : 0);
    months.push(`${yy}-${String(mm).padStart(2, "0")}`);
  }
  return { start, label: `${start} - ${String(start + 1).slice(2)}`, months };
}

/** Annual tax (incl. cess) on net taxable income under a regime. */
export function annualTax(netTaxable, regime) {
  const r = TAX_RULES[regime] || TAX_RULES.new;
  let tax = 0;
  let lower = 0;
  for (const [upper, rate] of r.slabs) {
    if (netTaxable > lower) tax += (Math.min(netTaxable, upper) - lower) * rate;
    lower = upper;
  }
  let rebate = 0;
  if (netTaxable <= r.rebateLimit) rebate = tax;
  else if (regime !== "old") rebate = Math.max(0, tax - (netTaxable - r.rebateLimit)); // marginal relief
  const afterRebate = tax - rebate;
  const cess = afterRebate * CESS;
  return { slabTax: Math.round(tax), rebate: Math.round(rebate), cess: Math.round(cess), netTax: Math.round(afterRebate + cess) };
}

/** Months of this FY before `month` that the employee was on payroll (from date of joining). */
export function earlierMonthsInFY(month, doj) {
  const fy = financialYear(month);
  const joined = doj ? doj.slice(0, 7) : "0000-00";
  return fy.months.filter((m) => m < month && m >= joined);
}

/**
 * Compute a payslip.
 *  employee:   { code, name, designation, department, pan, account_no, ifsc, doj, regime, earnings[], deductions[] }
 *  input:      { month "YYYY-MM", payDate, lopDays, leaveBalance,
 *                unrecordedMonths: number of earlier FY months paid outside this system (at the current structure),
 *                unrecordedTds: TDS already deducted for those months }
 *  history:    saved payslips of this employee (any FY); the current month is ignored.
 */
export function computePayslip(employee, input, history = []) {
  const month = input.month;
  const fy = financialYear(month);
  const dim = daysInMonth(month);
  // Days are always whole. Normally pay = full salary × payable / days in month.
  // With a target net pay, payable days are the nearest whole day and the
  // earnings are scaled so net pay (before income tax) is exactly the target.
  const fullGross = employee.earnings.reduce((s, e) => s + e.monthly, 0);
  const fixedTotal = (employee.deductions || []).reduce((s, d) => s + d.monthly, 0);
  const targetNet = input.targetNet === "" || input.targetNet == null ? null : Math.max(0, round2(input.targetNet));
  let lop;
  let factor;
  if (targetNet != null && fullGross) {
    factor = Math.min(1, (targetNet + fixedTotal) / fullGross);
    lop = dim - Math.round(dim * factor);
  } else {
    lop = Math.min(dim, Math.max(0, Math.round(Number(input.lopDays) || 0)));
    factor = (dim - lop) / dim;
  }
  const payable = dim - lop;
  const regime = employee.regime === "old" ? "old" : "new";
  const rules = TAX_RULES[regime];

  // Normal proration rounds to whole rupees; a target net pay is matched to the paisa.
  const roundAmt = targetNet != null && !Number.isInteger(targetNet) ? round2 : Math.round;
  const earnings = employee.earnings.map((e) => ({ name: e.name, monthly: e.monthly, amount: roundAmt(e.monthly * factor) }));
  // Keep gross = round(full gross × factor): put the per-component rounding difference on the first component.
  const wantGross = targetNet != null && factor < 1 ? round2(targetNet + fixedTotal) : Math.round(fullGross * factor);
  const rounding = round2(wantGross - earnings.reduce((s, e) => s + e.amount, 0));
  if (earnings.length && rounding) earnings[0].amount = round2(earnings[0].amount + rounding);
  const gross = round2(earnings.reduce((s, e) => s + e.amount, 0));
  const fixedDeductions = (employee.deductions || []).map((d) => ({ name: d.name, monthly: d.monthly, amount: d.monthly }));

  // Earlier months of this FY that are on record here.
  const prior = history.filter((p) => p.month !== month && fy.months.includes(p.month) && p.month < month);
  const unrecorded = Math.max(0, Math.round(Number(input.unrecordedMonths) || 0));
  const remainingAfter = fy.months.filter((m) => m > month).length; // projected at the full monthly structure

  // Yearly taxable income (C): recorded + unrecorded (assumed current structure) + this month + projection.
  const yearly = earnings.map((e) => {
    const recorded = prior.reduce((s, p) => s + ((p.data.earnings || []).find((x) => x.name === e.name)?.amount || 0), 0);
    const g = round2(recorded + unrecorded * e.monthly + e.amount + remainingAfter * e.monthly);
    return { name: e.name, gross: g, exempted: 0, taxable: g };
  });
  // Components paid earlier this FY that are no longer in the structure.
  for (const p of prior) {
    for (const x of p.data.earnings || []) {
      if (!yearly.some((y) => y.name === x.name)) yearly.push({ name: x.name, gross: 0, exempted: 0, taxable: 0 });
      const row = yearly.find((y) => y.name === x.name);
      if (!earnings.some((e) => e.name === x.name)) {
        row.gross += x.amount;
        row.taxable += x.amount;
      }
    }
  }
  const annualTaxable = round2(yearly.reduce((s, y) => s + y.taxable, 0));
  const netTaxable = Math.max(0, annualTaxable - rules.standardDeduction);
  const t = annualTax(netTaxable, regime);

  const deductedTillDate = prior.reduce((s, p) => s + (p.data.tax?.thisMonth || 0), 0) + Math.max(0, Math.round(Number(input.unrecordedTds) || 0));
  const toDeductYear = Math.max(0, t.netTax - deductedTillDate);
  const thisMonth = Math.round(toDeductYear / (remainingAfter + 1));
  const projected = remainingAfter ? Math.round((toDeductYear - thisMonth) / remainingAfter) : 0;

  const deductions = [...fixedDeductions];
  if (thisMonth > 0) deductions.push({ name: "Income Tax (TDS)", monthly: thisMonth, amount: thisMonth });
  const totalDeductions = round2(deductions.reduce((s, d) => s + d.amount, 0));

  // Monthly tax grid for the FY.
  const earlierNoRecord = new Set(earlierMonthsInFY(month, employee.doj).filter((m) => !prior.some((p) => p.month === m)));
  const monthlyTax = fy.months.map((m) => {
    const [y, mm] = m.split("-").map(Number);
    const label = `${MONTHS_LONG[mm - 1]} ${y}`;
    if (m === month) return { label, amount: thisMonth };
    if (m > month) return { label, amount: projected, projected: true };
    const rec = prior.find((p) => p.month === m);
    if (rec) return { label, amount: rec.data.tax?.thisMonth || 0 };
    return { label, amount: null, unrecorded: earlierNoRecord.has(m) };
  });

  return {
    version: 1,
    company: COMPANY,
    employee: {
      code: employee.code,
      name: employee.name,
      designation: employee.designation,
      department: employee.department || "",
      pan: employee.pan || "",
      account_no: employee.account_no || "",
      ifsc: employee.ifsc || "",
      doj: employee.doj || "",
    },
    month,
    monthLabel: monthLabel(month),
    payDate: input.payDate || "",
    daysInMonth: dim,
    lopDays: lop,
    payableDays: payable,
    targetNet,
    leaveBalance: input.leaveBalance === "" || input.leaveBalance == null ? "" : Number(input.leaveBalance),
    regime,
    regimeLabel: rules.label,
    earnings,
    gross,
    deductions,
    totalDeductions,
    net: round2(gross - totalDeductions),
    yearly: { rows: yearly, total: annualTaxable, unrecordedMonths: unrecorded },
    standardDeduction: rules.standardDeduction,
    netTaxable,
    tax: { fy: fy.label, ...t, deductedTillDate, toDeductYear, thisMonth, projected },
    monthlyTax,
  };
}

/** File name in the existing pattern: "<code>-<name>-<dd-mm-yy>.pdf" (pay date). */
export function payslipFileName(slip) {
  const d = slip.payDate || `${slip.month}-01`;
  const [y, m, dd] = d.split("-");
  return `${slip.employee.code}-${slip.employee.name}-${dd}-${m}-${y.slice(2)}.pdf`.replace(/[\\/:*?"<>|]+/g, "");
}
