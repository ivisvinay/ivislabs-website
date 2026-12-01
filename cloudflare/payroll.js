/**
 * IVIS LABS payroll API (admin only): employees and their monthly payslips.
 *
 *   GET    /api/admin/employees               list
 *   POST   /api/admin/employees               create
 *   PUT    /api/admin/employees/:id           update
 *   GET    /api/admin/payslips?employee_id=   payslips of one employee (newest first)
 *   POST   /api/admin/payslips                save (upsert per employee + month)
 *   DELETE /api/admin/payslips/:id
 *
 * Payslip figures are computed in the admin console (src/utils/payroll.js) and
 * stored here as a snapshot, so a payslip can be re-downloaded exactly as
 * issued even after the salary structure changes. Nothing here is public.
 */
import { HttpError, json, adminFromToken, isISODate, nowISO } from "./lib.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS employees (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, designation TEXT NOT NULL, department TEXT,
     email TEXT, pan TEXT, account_no TEXT, ifsc TEXT, doj TEXT,
     regime TEXT NOT NULL DEFAULT 'new', status TEXT NOT NULL DEFAULT 'active',
     earnings TEXT NOT NULL, deductions TEXT NOT NULL DEFAULT '[]',
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS payslips (
     id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL, month TEXT NOT NULL,
     pay_date TEXT, net INTEGER NOT NULL, gross INTEGER NOT NULL, tds INTEGER NOT NULL DEFAULT 0,
     data TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     UNIQUE(employee_id, month))`,
];

let ready = null;
function ensureSchema(env) {
  if (!env.DB) throw new HttpError(500, "Server not configured (DB binding missing)");
  if (!ready) {
    ready = env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))).catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

async function readJson(request) {
  try {
    return (await request.json()) || {};
  } catch (_) {
    throw new HttpError(400, "Invalid JSON body");
  }
}

const str = (v, max, label, required) => {
  const t = v == null ? "" : String(v).trim();
  if (!t) {
    if (required) throw new HttpError(400, `${label} is required`);
    return null;
  }
  if (t.length > max) throw new HttpError(400, `${label} is too long`);
  return t;
};

function components(list, label) {
  if (!Array.isArray(list)) throw new HttpError(400, `${label} must be a list`);
  if (list.length > 20) throw new HttpError(400, `Too many ${label.toLowerCase()}`);
  return list.map((c) => {
    const name = str(c && c.name, 60, `${label} name`, true);
    const monthly = Math.round(Number(c.monthly));
    if (!isFinite(monthly) || monthly < 0 || monthly > 1e8) throw new HttpError(400, `Invalid amount for ${name}`);
    return { name, monthly };
  });
}

function cleanEmployee(b) {
  const e = {
    code: str(b.code, 20, "Employee code", true),
    name: str(b.name, 120, "Name", true),
    designation: str(b.designation, 80, "Designation", true),
    department: str(b.department, 80, "Department"),
    email: str(b.email, 160, "Email"),
    pan: str(b.pan, 10, "PAN"),
    account_no: str(b.account_no, 20, "Account number"),
    ifsc: str(b.ifsc, 11, "IFSC"),
    doj: str(b.doj, 10, "Date of joining"),
    regime: b.regime === "old" ? "old" : "new",
    status: b.status === "inactive" ? "inactive" : "active",
    earnings: components(b.earnings || [], "Earnings"),
    deductions: components(b.deductions || [], "Deductions"),
  };
  if (e.pan) {
    e.pan = e.pan.toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(e.pan)) throw new HttpError(400, "PAN should look like ABCDE1234F");
  }
  if (e.ifsc) {
    e.ifsc = e.ifsc.toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(e.ifsc)) throw new HttpError(400, "IFSC should look like ABCD0123456");
  }
  if (e.account_no && !/^[0-9]{6,20}$/.test(e.account_no)) throw new HttpError(400, "Account number should be 6–20 digits");
  if (e.doj && !isISODate(e.doj)) throw new HttpError(400, "Invalid date of joining");
  if (!e.earnings.length) throw new HttpError(400, "Add at least one earning (e.g. Basic)");
  return e;
}

const parseEmployee = (r) => r && { ...r, earnings: JSON.parse(r.earnings), deductions: JSON.parse(r.deductions) };

const routes = [];
const route = (method, pattern, handler) =>
  routes.push({ method, re: new RegExp("^" + pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)") + "$"), handler });

/** Returns a Response for payroll paths, else null. */
export async function handlePayroll(request, env, ctx, url, path) {
  if (!(path.startsWith("/api/admin/employees") || path.startsWith("/api/admin/payslips"))) return null;
  for (const r of routes) {
    if (r.method !== request.method) continue;
    const m = path.match(r.re);
    if (!m) continue;
    const admin = await adminFromToken(request, env);
    if (!admin) throw new HttpError(401, "Admin sign-in required");
    await ensureSchema(env);
    return r.handler({ request, env, url, params: m.groups || {}, admin });
  }
  return json({ ok: false, error: "Not found" }, 404, request);
}

route("GET", "/api/admin/employees", async ({ request, env }) => {
  const rows = (
    await env.DB.prepare(
      `SELECT e.*, (SELECT MAX(month) FROM payslips p WHERE p.employee_id = e.id) AS last_payslip
         FROM employees e ORDER BY e.status, CAST(e.code AS INTEGER), e.code`
    ).all()
  ).results;
  return json({ ok: true, employees: rows.map(parseEmployee) }, 200, request);
});

const COLS = ["code", "name", "designation", "department", "email", "pan", "account_no", "ifsc", "doj", "regime", "status", "earnings", "deductions"];
const bindVals = (e) => COLS.map((c) => (c === "earnings" || c === "deductions" ? JSON.stringify(e[c]) : e[c]));

route("POST", "/api/admin/employees", async ({ request, env }) => {
  const e = cleanEmployee(await readJson(request));
  const now = nowISO();
  try {
    const row = await env.DB.prepare(
      `INSERT INTO employees (${COLS.join(", ")}, created_at, updated_at) VALUES (${COLS.map(() => "?").join(", ")}, ?, ?) RETURNING *`
    )
      .bind(...bindVals(e), now, now)
      .first();
    return json({ ok: true, employee: parseEmployee(row) }, 201, request);
  } catch (err) {
    if (/UNIQUE/i.test(String(err.message))) throw new HttpError(409, "An employee with this code already exists");
    throw err;
  }
});

route("PUT", "/api/admin/employees/:id", async ({ request, env, params }) => {
  const e = cleanEmployee(await readJson(request));
  try {
    const row = await env.DB.prepare(`UPDATE employees SET ${COLS.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ? RETURNING *`)
      .bind(...bindVals(e), nowISO(), Number(params.id))
      .first();
    if (!row) throw new HttpError(404, "Employee not found");
    return json({ ok: true, employee: parseEmployee(row) }, 200, request);
  } catch (err) {
    if (/UNIQUE/i.test(String(err.message))) throw new HttpError(409, "An employee with this code already exists");
    throw err;
  }
});

route("GET", "/api/admin/payslips", async ({ request, env, url }) => {
  const id = Number(url.searchParams.get("employee_id"));
  if (!id) throw new HttpError(400, "employee_id is required");
  const rows = (await env.DB.prepare("SELECT * FROM payslips WHERE employee_id = ? ORDER BY month DESC").bind(id).all()).results;
  return json({ ok: true, payslips: rows.map((r) => ({ ...r, data: JSON.parse(r.data) })) }, 200, request);
});

route("POST", "/api/admin/payslips", async ({ request, env, admin }) => {
  const b = await readJson(request);
  const employeeId = Number(b.employee_id);
  const month = String(b.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "Invalid month");
  if (b.pay_date && !isISODate(b.pay_date)) throw new HttpError(400, "Invalid pay date");
  const d = b.data;
  if (!d || typeof d !== "object") throw new HttpError(400, "Payslip data missing");
  const data = JSON.stringify(d);
  if (data.length > 50000) throw new HttpError(400, "Payslip data too large");
  const n = (v) => Math.round((Number(v) || 0) * 100) / 100; // keep paise
  const emp = await env.DB.prepare("SELECT id FROM employees WHERE id = ?").bind(employeeId).first();
  if (!emp) throw new HttpError(404, "Employee not found");
  const now = nowISO();
  const row = await env.DB.prepare(
    `INSERT INTO payslips (employee_id, month, pay_date, net, gross, tds, data, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(employee_id, month) DO UPDATE SET pay_date = excluded.pay_date, net = excluded.net, gross = excluded.gross,
       tds = excluded.tds, data = excluded.data, created_by = excluded.created_by, updated_at = excluded.updated_at
     RETURNING *`
  )
    .bind(employeeId, month, b.pay_date || null, n(d.net), n(d.gross), n(d.tax && d.tax.thisMonth), data, admin, now, now)
    .first();
  return json({ ok: true, payslip: { ...row, data: JSON.parse(row.data) } }, 200, request);
});

route("DELETE", "/api/admin/payslips/:id", async ({ request, env, params }) => {
  const r = await env.DB.prepare("DELETE FROM payslips WHERE id = ?").bind(Number(params.id)).run();
  if (!r.meta.changes) throw new HttpError(404, "Payslip not found");
  return json({ ok: true }, 200, request);
});
