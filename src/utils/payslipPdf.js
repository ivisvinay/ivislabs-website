import { jsPDF } from "jspdf";
import { inr, fmtDMY } from "./payroll";

/**
 * Draws an IVIS LABS payslip (A4) from a computed payslip snapshot
 * (see computePayslip in ./payroll). Pure jsPDF vector drawing, so it works
 * in the browser and in Node.
 */

const TEAL = [24, 160, 170];
const INK = [33, 37, 47];
const GREY = [112, 119, 132];
const LIGHT = [226, 230, 236];
const C = {
  green: { line: [46, 196, 110], dot: [46, 196, 110], fill: [238, 251, 243] },
  orange: { line: [245, 130, 50], dot: [229, 72, 77], fill: [254, 243, 240] },
  purple: { line: [92, 74, 230], dot: [104, 117, 232], fill: [244, 243, 254] },
  blue: { line: [37, 110, 235], dot: [104, 117, 232], fill: [241, 245, 254] },
};

const BOTTOM = 276;

function diamond(doc, x, y, s, color) {
  doc.setFillColor(...color);
  doc.lines([[s, s], [-s, s], [-s, -s]], x, y - s, [1, 1], "F", true);
}

/** Vertical timeline with a rounded top-left corner, from (x, y) down to yEnd. */
function timeline(doc, x, y, yEnd, color) {
  const r = 4;
  doc.setDrawColor(...color.line);
  doc.setLineWidth(0.55);
  doc.lines([[0, -r * 0.55, r * 0.45, -r, r, -r], [3, 0]], x, y + r, [1, 1], "S");
  doc.line(x, y + r, x, yEnd);
  diamond(doc, x, yEnd + 1.6, 1, color.dot);
}

function sectionTitle(doc, x, y, title, subtitle, color) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...INK);
  doc.text(title, x, y);
  const w = doc.getTextWidth(title);
  diamond(doc, x + w + 3.2, y - 1.1, 1.1, color.dot);
  if (subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.3);
    doc.setTextColor(...GREY);
    doc.text(subtitle, x + w + 7, y - 0.2);
  }
}

function footer(doc) {
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(...GREY);
    doc.text(`Page ${i} of ${n}`, 16, 287);
    doc.text("This is a computer generated payslip and does not require a signature", 194, 287, { align: "right" });
  }
}

function header(doc, s) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.setTextColor(...TEAL);
  doc.text(s.company.short, 16, 20.5, { charSpace: 0.9 });

  doc.setFontSize(9.5);
  doc.setTextColor(...INK);
  doc.text(s.company.name, 62, 16.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.8);
  doc.setTextColor(...GREY);
  doc.text(doc.splitTextToSize(s.company.address, 82), 62, 21);

  doc.setDrawColor(...LIGHT);
  doc.setLineWidth(0.3);
  doc.line(151, 11.5, 151, 25);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...INK);
  doc.text(`Payslip: ${s.monthLabel}`, 155, 17);
  if (s.payDate) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(...GREY);
    doc.text(`Paid on ${fmtDMY(s.payDate)}`, 155, 21.5);
  }
}

function summary(doc, s) {
  const y = 38;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...GREY);
  doc.text("Net Pay", 62, y);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...INK);
  doc.text(inr(s.net), 62, y + 6);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(15);
  doc.setTextColor(...GREY);
  doc.text("=", 91, y + 4.5);

  const block = (x, color, label, value) => {
    doc.setFillColor(...color);
    doc.rect(x, y - 3.5, 0.9, 10.5, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...GREY);
    doc.text(label, x + 3, y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...INK);
    doc.text(value, x + 3, y + 5.5);
  };
  block(100, C.green.line, "Gross Pay (A)", `+ ${inr(s.gross)}`);
  block(140, C.orange.dot, "Deductions (B)", `- ${inr(s.totalDeductions)}`);
}

function employeeColumn(doc, s) {
  const rows = [
    ["Employee Code", s.employee.code],
    ["Name", s.employee.name],
    ["Designation", s.employee.designation],
    ["Department", s.employee.department],
    ["PAN", s.employee.pan],
    ["Account no.", s.employee.account_no],
    ["IFSC code", s.employee.ifsc],
    ["Date of joining", fmtDMY(s.employee.doj)],
    null,
    ["Payable Days", String(s.payableDays)],
    ["Leave Balance", s.leaveBalance === "" ? "" : String(s.leaveBalance)],
    ["Regime Opted", s.regimeLabel],
  ];
  let y = 64;
  for (const r of rows) {
    if (!r) {
      y += 7;
      continue;
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    doc.setTextColor(...GREY);
    doc.text(r[0], 16, y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.4);
    doc.setTextColor(...INK);
    const lines = doc.splitTextToSize(r[1] || "—", 38);
    doc.text(lines, 16, y + 4.2);
    y += 7.6 + lines.length * 3.4;
  }
  return y;
}

/**
 * A titled table with a timeline. cols: [{ label, x, align }], rows: [[...cells]],
 * total: [label, value]. Returns the y below the block.
 */
function tableBlock(doc, { x0, right, y, title, subtitle, color, cols, rows, total }) {
  const cx = x0 + 9;
  sectionTitle(doc, cx, y + 1.5, title, subtitle, color);
  const drawHead = (hy) => {
    doc.setFillColor(...color.fill);
    doc.rect(cx, hy, right - cx, 8, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...INK);
    for (const c of cols) doc.text(c.label, c.x, hy + 5.2, { align: c.align || "left" });
    return hy + 8;
  };
  let ty = drawHead(y + 7);
  const top = y;
  let segTop = top;
  for (const r of rows) {
    if (ty + 8.5 > BOTTOM) {
      timeline(doc, x0, segTop, ty, color);
      doc.addPage();
      segTop = 14;
      ty = drawHead(18);
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.4);
    const rowY = ty + 5.6;
    cols.forEach((c, i) => {
      doc.setTextColor(...(i === 0 ? GREY : INK));
      doc.text(String(r[i] ?? ""), c.x, rowY, { align: c.align || "left" });
    });
    ty += 8.5;
  }
  if (total) {
    if (ty + 9 > BOTTOM) {
      timeline(doc, x0, segTop, ty, color);
      doc.addPage();
      ty = 18;
      segTop = ty - 4;
    }
    ty += 1;
    const bandX = right - 70;
    doc.setFillColor(...color.fill);
    doc.rect(bandX, ty, right - bandX, 8.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(...INK);
    doc.text(total[0], right - 26, ty + 5.6, { align: "right" });
    doc.text(total[1], right - 2, ty + 5.6, { align: "right" });
    ty += 8.5;
  }
  timeline(doc, x0, segTop, ty - 1, color);
  return ty + 4;
}

function ensureSpace(doc, y, need) {
  if (y + need <= BOTTOM) return y;
  doc.addPage();
  return 18;
}

export function buildPayslipPdf(s) {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: `Payslip ${s.monthLabel} - ${s.employee.name}`, author: s.company.name, subject: "Payslip" });

  header(doc, s);
  summary(doc, s);
  const leftEnd = employeeColumn(doc, s);

  const x0 = 58;
  const R = 196;
  let y = tableBlock(doc, {
    x0,
    right: R,
    y: 61,
    title: "Gross Pay (A)",
    subtitle: "The total money you earned before the deductions",
    color: C.green,
    cols: [{ label: "Earnings", x: 70 }, { label: "Monthly", x: 160, align: "right" }, { label: "Total Amount", x: 192, align: "right" }],
    rows: s.earnings.map((e) => [e.name, inr(e.monthly), inr(e.amount)]),
    total: ["Gross Pay", inr(s.gross)],
  });
  y = tableBlock(doc, {
    x0,
    right: R,
    y: y + 6,
    title: "Deductions (B)",
    subtitle: "The amount deducted for taxes and other benefits",
    color: C.orange,
    cols: [{ label: "Deductions", x: 70 }, { label: "Monthly", x: 160, align: "right" }, { label: "Total Amount", x: 192, align: "right" }],
    rows: s.deductions.map((d) => [d.name, inr(d.monthly), inr(d.amount)]),
    total: ["Total Deductions", inr(s.totalDeductions)],
  });

  // Yearly taxable income (C)
  y = ensureSpace(doc, Math.max(y, leftEnd) + 10, 40);
  y = tableBlock(doc, {
    x0: 16,
    right: R,
    y,
    title: "Yearly Taxable Income (C)",
    subtitle: "The money you will earn annually excluding the exemptions you declare",
    color: C.purple,
    cols: [{ label: "Description", x: 27 }, { label: "Gross", x: 135, align: "right" }, { label: "Exempted", x: 163, align: "right" }, { label: "Taxable", x: 192, align: "right" }],
    rows: s.yearly.rows.map((r) => [r.name, inr(r.gross), inr(r.exempted), inr(r.taxable)]),
    total: ["Annual Taxable Salary", inr(s.yearly.total)],
  });

  // Net taxable income (E)
  y = ensureSpace(doc, y + 8, 45);
  y = tableBlock(doc, {
    x0: 16,
    right: R,
    y,
    title: "Net Taxable Income (E)",
    subtitle: "Your taxes are calculated on this amount after considering all investments you claimed to save taxes",
    color: C.green,
    cols: [{ label: "Details", x: 27 }, { label: "Amount", x: 192, align: "right" }],
    rows: [
      ["Annual Taxable Salary (C)", inr(s.yearly.total)],
      ["Standard Deductions (Section 16)", `-${inr(s.standardDeduction)}`],
    ],
    total: ["Net Taxable Income", inr(s.netTaxable)],
  });

  // Tax for the financial year
  y = ensureSpace(doc, y + 8, 60);
  const taxRows = [["Tax on Taxable Income", inr(s.tax.slabTax)]];
  if (s.tax.rebate) taxRows.push(["Rebate u/s 87A", `-${inr(s.tax.rebate)}`]);
  if (s.tax.cess) taxRows.push(["Health & Education Cess (4%)", inr(s.tax.cess)]);
  taxRows.push(["Net Tax", inr(s.tax.netTax)], ["Tax Deducted Till Date (Current Employer)", inr(s.tax.deductedTillDate)]);
  y = tableBlock(doc, {
    x0: 16,
    right: R,
    y,
    title: `Tax for ${s.tax.fy}`,
    subtitle: "Tax will be deducted on this Net Taxable Salary after all exemptions",
    color: C.orange,
    cols: [{ label: "Details", x: 27 }, { label: "Amount", x: 192, align: "right" }],
    rows: taxRows,
    total: ["Tax To Be Deducted This Year", inr(s.tax.toDeductYear)],
  });

  // Tax for this month
  y = ensureSpace(doc, y + 8, 30);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...INK);
  doc.text(`Tax for ${s.monthLabel}`, 16, y + 1.5);
  const tw = doc.getTextWidth(`Tax for ${s.monthLabel}`);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.3);
  doc.setTextColor(...GREY);
  doc.text("Tax to be deducted / No. of payroll executions left in this financial year", 16 + tw + 4, y + 1.3);
  y += 6;
  doc.setFillColor(...C.orange.fill);
  doc.rect(20, y, R - 20, 8.5, "F");
  doc.setFontSize(7.4);
  doc.text("Tax to be deducted this month", 24, y + 5.6);
  doc.setTextColor(...INK);
  doc.text(inr(s.tax.thisMonth), 192, y + 5.6, { align: "right" });
  y += 10;
  doc.setFillColor(...C.orange.fill);
  doc.rect(R - 70, y, 70, 8.5, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  doc.text("Tax Deducted This Month", R - 26, y + 5.6, { align: "right" });
  doc.text(inr(s.tax.thisMonth), R - 2, y + 5.6, { align: "right" });
  y += 18;

  // Monthly tax grid
  y = ensureSpace(doc, y, 48);
  const top = y;
  sectionTitle(doc, 25, y + 1.5, "Monthly tax", "Projected TDS for rest of the year are marked with *", C.blue);
  doc.setTextColor(...C.blue.line);
  y += 8;
  const colW = (R - 27) / 6;
  s.monthlyTax.forEach((m, i) => {
    const col = i % 6;
    const row = Math.floor(i / 6);
    const x = 27 + col * colW;
    const yy = y + row * 14;
    if (row === 1 && col === 0) {
      doc.setFillColor(...C.blue.fill);
      doc.rect(20, yy - 4, R - 20, 12, "F");
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.6);
    doc.setTextColor(...GREY);
    doc.text(m.label, x, yy);
    if (m.projected) {
      doc.setTextColor(...C.blue.line);
      doc.text("*", x + doc.getTextWidth(m.label) + 1, yy);
    }
    doc.setFontSize(7.4);
    doc.setTextColor(...INK);
    doc.text(m.amount == null ? "—" : inr(m.amount), x, yy + 4.5);
  });
  y += 28;
  timeline(doc, 16, top, y - 4, C.blue);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.3);
  doc.setTextColor(...C.blue.line);
  doc.text("*", 25, y + 1);
  doc.setTextColor(...GREY);
  let note = "These may change if there is a change in your income";
  if (s.monthlyTax.some((m) => m.amount == null)) note += ".  — means no payslip on record for that month";
  doc.text(note, 27, y + 1);

  footer(doc);
  return doc;
}
