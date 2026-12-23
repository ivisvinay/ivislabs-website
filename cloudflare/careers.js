/**
 * IVIS LABS Campus Recruitment API (D1 + R2 + SMTP email).
 *
 *   Public     GET  /api/careers/jobs, /api/careers/jobs/:code
 *              POST /api/careers/register | verify | resend-verification | login | forgot | reset
 *   Candidate  /api/careers/me…, POST /api/careers/jobs/:code/apply,
 *              POST /api/careers/applications/:id/withdraw
 *   Admin      /api/careers/admin/… (jobs, applications, candidates, emails)
 *
 * Candidates must verify their email before they can sign in. Every step of an
 * application (received, each stage change, messages, withdrawal) emails the
 * candidate and is shown on their dashboard; new applications also email HR.
 */
import {
  ALLOWED_ORIGINS,
  HttpError,
  json,
  base64ToBytes,
  randomToken,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  bearer,
  adminFromToken,
  todayIST,
  isISODate,
  nowISO,
  corsHeaders,
} from "./lib.js";
import { EMAIL_SCHEMA, queueEmail, drainOutbox, sendSoon, renderEmail, mailConfigured } from "./mailer.js";

/* ------------------------------------------------------------------ */
/* Options (keep in sync with src/config/campusOptions.js)             */
/* ------------------------------------------------------------------ */
export const CAMPUS_DEGREES = [
  "B.E", "B.Tech", "M.E", "M.Tech", "B.C.A", "M.C.A", "B.Sc", "M.Sc",
  "B.Com", "M.Com", "B.B.A", "M.B.A", "B.A", "Diploma", "Other",
];
const JOB_TYPES = ["job", "internship"];
const WORK_MODES = ["On-site", "Remote", "Hybrid"];
const JOB_STATUSES = ["draft", "open", "closed"];

/** Application stages, in pipeline order. */
export const STAGES = {
  applied: "Application received",
  screening: "Under review",
  shortlisted: "Shortlisted",
  assessment: "Assessment scheduled",
  interview: "Interview scheduled",
  selected: "Selected",
  on_hold: "On hold",
  rejected: "Not selected",
  withdrawn: "Withdrawn",
};
const ADMIN_STAGES = Object.keys(STAGES).filter((s) => s !== "withdrawn");
const FINAL = ["selected", "rejected", "withdrawn"];
const SCHEDULED = ["assessment", "interview"];

const TOKEN_TTL = 30 * 24 * 3600;
const VERIFY_TTL_H = 48;
const RESET_TTL_H = 2;
const RESEND_GAP_S = 60;
const RESUME_MAX = 2 * 1024 * 1024;

/* ------------------------------------------------------------------ */
/* Schema                                                              */
/* ------------------------------------------------------------------ */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS jobs (
     id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE,
     type TEXT NOT NULL, title TEXT NOT NULL, department TEXT, location TEXT NOT NULL,
     work_mode TEXT NOT NULL, employment_type TEXT, duration TEXT, openings INTEGER,
     experience TEXT, compensation TEXT, eligible_degrees TEXT, eligible_years TEXT, min_cgpa TEXT,
     skills TEXT, description TEXT NOT NULL, responsibilities TEXT, requirements TEXT,
     selection_process TEXT, deadline TEXT, status TEXT NOT NULL DEFAULT 'draft',
     created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, published_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status)`,
  `CREATE TABLE IF NOT EXISTS candidates (
     id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE,
     pw_hash TEXT NOT NULL, pw_salt TEXT NOT NULL, token_version INTEGER NOT NULL DEFAULT 0,
     full_name TEXT NOT NULL, phone TEXT NOT NULL, college TEXT NOT NULL, university TEXT,
     degree TEXT NOT NULL, branch TEXT NOT NULL, graduation_year TEXT NOT NULL, cgpa TEXT,
     city TEXT, skills TEXT, linkedin TEXT, portfolio TEXT,
     resume_key TEXT, resume_name TEXT, resume_updated_at TEXT,
     email_verified_at TEXT, verify_hash TEXT, verify_expires TEXT, verify_sent_at TEXT,
     reset_hash TEXT, reset_expires TEXT, reset_sent_at TEXT,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_login_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS applications (
     id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE,
     job_id INTEGER NOT NULL, candidate_id INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'applied', cover_note TEXT,
     resume_key TEXT, resume_name TEXT, schedule TEXT, admin_note TEXT,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     UNIQUE(job_id, candidate_id))`,
  `CREATE INDEX IF NOT EXISTS idx_apps_job ON applications(job_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_apps_cand ON applications(candidate_id)`,
  `CREATE TABLE IF NOT EXISTS application_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT, application_id INTEGER NOT NULL,
     kind TEXT NOT NULL, status TEXT, title TEXT NOT NULL, message TEXT, schedule TEXT,
     actor TEXT NOT NULL, email_id INTEGER, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_events_app ON application_events(application_id, id)`,
  ...EMAIL_SCHEMA,
];

let schemaReady = null;
function ensureSchema(env) {
  if (!env.DB) throw new HttpError(500, "Server not configured (DB binding missing)");
  if (!schemaReady) {
    schemaReady = env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))).catch((e) => {
      schemaReady = null;
      throw e;
    });
  }
  return schemaReady;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
async function readJson(request) {
  try {
    return (await request.json()) || {};
  } catch (_) {
    throw new HttpError(400, "Invalid JSON body");
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9][0-9 -]{8,17}[0-9]$/;
const phoneKey = (p) => String(p || "").replace(/\D/g, "").slice(-10);
const PHONE_KEY_SQL = "substr(replace(replace(replace(phone, ' ', ''), '-', ''), '+', ''), -10)";
const maskEmail = (e) => {
  const [u, d] = String(e).split("@");
  return `${u.slice(0, 2)}${"*".repeat(Math.min(5, Math.max(1, u.length - 2)))}@${d}`;
};

function text(v, max, label, required) {
  const t = v == null ? "" : String(v).trim();
  if (!t) {
    if (required) throw new HttpError(400, `${label} is required`);
    return null;
  }
  if (t.length > max) throw new HttpError(400, `${label} is too long (max ${max} characters)`);
  return t;
}

async function sha256(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const hoursFromNow = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
const secondsSince = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 1000 : Infinity);

/** The site the request came from (for links in emails), else SITE_URL. */
function siteUrl(request, env) {
  const o = request.headers.get("Origin") || "";
  if (ALLOWED_ORIGINS.includes(o) || /^https:\/\/[a-z0-9-]+\.ivislabs-website\.pages\.dev$/.test(o)) return o;
  return String(env.SITE_URL || "https://ivislabs.in").replace(/\/+$/, "");
}
const hrEmail = (env) => String(env.HR_EMAIL || env.FROM_EMAIL || env.SMTP_USER || "").trim();

const fmtDate = (iso) => {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};
const fmtTime = (hhmm) => {
  if (!/^\d{2}:\d{2}$/.test(hhmm || "")) return "";
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} IST`;
};
const typeLabel = (t) => (t === "internship" ? "Internship" : "Job");

/* ------------------------------------------------------------------ */
/* Candidates                                                          */
/* ------------------------------------------------------------------ */
const CAND_FIELDS = [
  ["full_name", true, 100, "Full name"],
  ["phone", true, 20, "Phone"],
  ["college", true, 150, "College"],
  ["university", false, 150, "University"],
  ["degree", true, 20, "Degree"],
  ["branch", true, 100, "Branch / specialization"],
  ["graduation_year", true, 4, "Graduation year"],
  ["cgpa", false, 20, "CGPA / percentage"],
  ["city", false, 60, "City"],
  ["skills", false, 600, "Skills"],
  ["linkedin", false, 200, "LinkedIn"],
  ["portfolio", false, 200, "GitHub / portfolio"],
];

function cleanCandidate(body, { partial }) {
  const out = {};
  for (const [k, req, max, label] of CAND_FIELDS) {
    if (partial && !(k in body)) continue;
    out[k] = text(body[k], max, label, req);
  }
  if (out.full_name !== undefined && out.full_name && out.full_name.length < 2) throw new HttpError(400, "Please enter your full name");
  if (out.phone && !PHONE_RE.test(out.phone)) throw new HttpError(400, "Enter a valid phone number");
  if (out.degree && !CAMPUS_DEGREES.includes(out.degree)) throw new HttpError(400, "Choose your degree from the list");
  if (out.graduation_year && !/^(19|20)\d{2}$/.test(out.graduation_year)) throw new HttpError(400, "Enter a valid graduation year");
  for (const k of ["linkedin", "portfolio"]) {
    if (out[k] && !/^https?:\/\//i.test(out[k])) out[k] = "https://" + out[k];
  }
  return out;
}

const CAND_PRIVATE = ["pw_hash", "pw_salt", "token_version", "verify_hash", "verify_expires", "reset_hash", "reset_expires", "resume_key"];
function publicCandidate(row) {
  const o = { ...row };
  for (const k of CAND_PRIVATE) delete o[k];
  o.has_resume = !!row.resume_key;
  o.verified = !!row.email_verified_at;
  return o;
}

async function assertCandidateNew(env, { email, phone }, exceptId = 0) {
  if (email) {
    const row = await env.DB.prepare("SELECT id, email_verified_at FROM candidates WHERE email = ? AND id != ?").bind(email, exceptId).first();
    if (row)
      throw new HttpError(
        409,
        row.email_verified_at
          ? "This email is already registered. Sign in to view your applications or edit your profile."
          : "This email is already registered but not verified yet. Check your inbox for the verification link, or send a new one.",
        { code: "already_registered", field: "email", email, verified: !!row.email_verified_at }
      );
  }
  if (phone) {
    const row = await env.DB.prepare(`SELECT email FROM candidates WHERE ${PHONE_KEY_SQL} = ? AND id != ?`)
      .bind(phoneKey(phone), exceptId)
      .first();
    if (row)
      throw new HttpError(
        409,
        `This phone number is already registered (with ${maskEmail(row.email)}). Sign in with that email instead.`,
        { code: "already_registered", field: "phone", email_hint: maskEmail(row.email) }
      );
  }
}

async function requireCandidate(request, env) {
  const p = await verifyToken(env, bearer(request));
  if (!p || p.role !== "candidate") throw new HttpError(401, "Please sign in again");
  const row = await env.DB.prepare("SELECT * FROM candidates WHERE id = ?").bind(p.sub).first();
  if (!row || row.token_version !== p.v) throw new HttpError(401, "Session expired, please sign in again");
  if (!row.email_verified_at) throw new HttpError(403, "Please verify your email first", { code: "email_unverified" });
  return row;
}
const candidateToken = (env, row) => signToken(env, { sub: row.id, role: "candidate", v: row.token_version }, TOKEN_TTL);

async function requireAdmin(request, env) {
  const admin = await adminFromToken(request, env);
  if (!admin) throw new HttpError(401, "Admin sign-in required");
  return admin;
}

/* ------------------------------------------------------------------ */
/* Jobs                                                                */
/* ------------------------------------------------------------------ */
const JOB_TEXT = [
  ["title", true, 120, "Title"],
  ["department", false, 80, "Department"],
  ["location", true, 100, "Location"],
  ["employment_type", false, 40, "Employment type"],
  ["duration", false, 40, "Duration"],
  ["experience", false, 60, "Experience"],
  ["compensation", false, 80, "Salary / stipend"],
  ["eligible_degrees", false, 400, "Eligible degrees"],
  ["eligible_years", false, 100, "Eligible graduation years"],
  ["min_cgpa", false, 20, "Minimum CGPA"],
  ["skills", false, 600, "Skills"],
  ["description", true, 8000, "Job description"],
  ["responsibilities", false, 6000, "Responsibilities"],
  ["requirements", false, 6000, "Requirements"],
  ["selection_process", false, 2000, "Selection process"],
];

function cleanJob(body) {
  const out = {};
  for (const [k, req, max, label] of JOB_TEXT) out[k] = text(body[k], max, label, req);
  out.type = JOB_TYPES.includes(body.type) ? body.type : null;
  if (!out.type) throw new HttpError(400, "Choose Job or Internship");
  out.work_mode = WORK_MODES.includes(body.work_mode) ? body.work_mode : null;
  if (!out.work_mode) throw new HttpError(400, "Choose the work mode");
  out.status = JOB_STATUSES.includes(body.status) ? body.status : "draft";
  const n = body.openings === "" || body.openings == null ? null : Number(body.openings);
  if (n !== null && (!Number.isInteger(n) || n < 1 || n > 10000)) throw new HttpError(400, "Openings must be a whole number");
  out.openings = n;
  out.deadline = body.deadline ? String(body.deadline) : null;
  if (out.deadline && !isISODate(out.deadline)) throw new HttpError(400, "Invalid deadline date");
  if (out.eligible_years) {
    const ys = out.eligible_years.split(/[\s,]+/).filter(Boolean);
    if (ys.some((y) => !/^(19|20)\d{2}$/.test(y))) throw new HttpError(400, "Eligible years: list years like 2026, 2027");
    out.eligible_years = ys.join(", ");
  }
  if (out.eligible_degrees) {
    const ds = out.eligible_degrees.split(",").map((s) => s.trim()).filter(Boolean);
    if (ds.some((d) => !CAMPUS_DEGREES.includes(d))) throw new HttpError(400, "Unknown degree in eligible degrees");
    out.eligible_degrees = ds.join(", ");
  }
  return out;
}

const isAccepting = (job) => job.status === "open" && (!job.deadline || job.deadline >= todayIST());

function publicJob(row) {
  const o = { ...row };
  delete o.created_by;
  o.accepting = isAccepting(row);
  return o;
}

async function nextCode(env, table, prefix) {
  const year = todayIST().slice(0, 4);
  const like = `${prefix}-${year}-%`;
  const r = await env.DB.prepare(`SELECT code FROM ${table} WHERE code LIKE ? ORDER BY id DESC LIMIT 1`).bind(like).first();
  const n = r ? Number(String(r.code).split("-").pop()) + 1 : 1;
  return `${prefix}-${year}-${String(n).padStart(3, "0")}`;
}

/** Why a candidate can't apply to this job (eligibility), or null. */
function eligibilityProblem(job, c) {
  if (job.eligible_degrees) {
    const ds = job.eligible_degrees.split(",").map((s) => s.trim());
    if (!ds.includes(c.degree)) return `This opening is for ${job.eligible_degrees} students. Your profile says ${c.degree}.`;
  }
  if (job.eligible_years) {
    const ys = job.eligible_years.split(/[\s,]+/);
    if (!ys.includes(String(c.graduation_year)))
      return `This opening is for the ${job.eligible_years} graduating batch. Your profile says ${c.graduation_year}.`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Email content                                                       */
/* ------------------------------------------------------------------ */
const portalLink = (site, path = "") => `${site}/campus${path}`;

function jobTable(job, app) {
  return {
    table: [
      ["Position", `**${job.title}**`],
      ["Opening ID", job.code],
      ["Type", typeLabel(job.type)],
      ...(app ? [["Application ID", app.code]] : []),
      ["Location", `${job.location} (${job.work_mode})`],
    ],
  };
}

function scheduleRows(s) {
  if (!s) return null;
  const rows = [
    ["Date", s.date ? fmtDate(s.date) : ""],
    ["Time", fmtTime(s.time)],
    ["Mode", s.mode],
    [s.mode === "Online" ? "Meeting link" : "Venue", s.where],
  ].filter(([, v]) => v);
  return rows.length ? { table: rows } : null;
}

const STAGE_COPY = {
  applied: (j) => [`Thank you for applying for **${j.title}** at IVIS LABS. We have received your application and our team will review it shortly.`, "We will email you at every step, and you can follow your application on your dashboard at any time."],
  screening: (j) => [`Your application for **${j.title}** is now being reviewed by our hiring team.`, "We will get back to you as soon as the review is complete."],
  shortlisted: (j) => [`Good news! You have been **shortlisted** for **${j.title}**.`, "We will share the details of the next round with you soon."],
  assessment: (j) => [`You have been invited to the **assessment** for **${j.title}**. Please find the details below.`],
  interview: (j) => [`You have been invited to an **interview** for **${j.title}**. Please find the details below.`],
  selected: (j) => [`Congratulations! We are delighted to let you know that you have been **selected** for **${j.title}** at IVIS LABS.`, "Our team will contact you shortly with your offer and the next steps."],
  on_hold: (j) => [`Your application for **${j.title}** is currently **on hold**. We will update you as soon as there is progress.`],
  rejected: (j) => [`Thank you for your interest in **${j.title}** and for the time you invested in our process.`, "After careful consideration, we will not be moving forward with your application at this time. We encourage you to apply for future openings at IVIS LABS.", "We wish you the very best."],
  withdrawn: (j) => [`Your application for **${j.title}** has been **withdrawn** as requested.`, "You are welcome to apply for other openings at any time."],
};

const STAGE_SUBJECT = {
  applied: (j) => `Application received: ${j.title} (${j.code})`,
  screening: (j) => `Your application is under review: ${j.title}`,
  shortlisted: (j) => `You're shortlisted: ${j.title}`,
  assessment: (j) => `Assessment invitation: ${j.title}`,
  interview: (j) => `Interview invitation: ${j.title}`,
  selected: (j) => `Congratulations! You're selected: ${j.title}`,
  on_hold: (j) => `Application update: ${j.title}`,
  rejected: (j) => `Application update: ${j.title}`,
  withdrawn: (j) => `Application withdrawn: ${j.title}`,
};

function stageEmail({ stage, job, app, candidate, message, schedule, site }) {
  const blocks = [...STAGE_COPY[stage](job).map((p) => ({ p })), jobTable(job, app)];
  const sch = SCHEDULED.includes(stage) ? scheduleRows(schedule) : null;
  if (sch) blocks.push(sch);
  if (schedule && schedule.notes && SCHEDULED.includes(stage)) blocks.push({ note: schedule.notes });
  if (message) blocks.push({ note: `**Message from the hiring team:**\n${message}` });
  if (SCHEDULED.includes(stage)) blocks.push("Please be on time and keep a copy of your resume handy. Reply to this email if you need to reschedule.");
  blocks.push({ button: "View my application", href: portalLink(site, "/me") });
  const { html, text } = renderEmail({
    title: STAGES[stage],
    preheader: `${STAGES[stage]}: ${job.title}`,
    greeting: `Dear ${candidate.full_name},`,
    blocks,
  });
  return { subject: STAGE_SUBJECT[stage](job), html, text };
}

async function emailCandidate(env, candidate, mail, kind, ref) {
  return queueEmail(env, {
    to: candidate.email,
    toName: candidate.full_name,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    replyTo: hrEmail(env) || null,
    kind,
    ref,
  });
}

async function emailHr(env, subject, rendered, kind, ref, replyTo) {
  const to = hrEmail(env);
  if (!to) return null;
  return queueEmail(env, { to, toName: "IVIS LABS Hiring", subject, html: rendered.html, text: rendered.text, replyTo, kind, ref });
}

async function sendVerification(env, request, row) {
  const token = randomToken(24);
  await env.DB.prepare("UPDATE candidates SET verify_hash = ?, verify_expires = ?, verify_sent_at = ? WHERE id = ?")
    .bind(await sha256(token), hoursFromNow(VERIFY_TTL_H), nowISO(), row.id)
    .run();
  const site = siteUrl(request, env);
  const link = `${portalLink(site, "/verify")}?t=${token}`;
  const r = renderEmail({
    title: "Verify your email address",
    preheader: "Confirm your email to activate your IVIS LABS careers account",
    greeting: `Dear ${row.full_name},`,
    blocks: [
      "Thank you for registering on the IVIS LABS Campus Recruitment portal.",
      "Please confirm your email address to activate your account. You can sign in and apply for openings once it is verified.",
      { button: "Verify my email", href: link },
      { small: `This link is valid for ${VERIFY_TTL_H} hours. If the button does not work, copy this address into your browser:\n${link}` },
      { small: "If you did not create this account, you can ignore this email." },
    ],
  });
  await queueEmail(env, { to: row.email, toName: row.full_name, subject: "Verify your email · IVIS LABS Careers", ...r, kind: "verify", ref: `cand:${row.id}` });
}

/** Record an event on an application and (optionally) email the candidate. */
async function addEvent(env, { app, job, candidate, kind, status, title, message, schedule, actor, notify, site }) {
  let emailId = null;
  if (notify) {
    let mail;
    if (kind === "status") {
      mail = stageEmail({ stage: status, job, app, candidate, message, schedule, site });
    } else {
      const r = renderEmail({
        title: title || "Message from IVIS LABS",
        greeting: `Dear ${candidate.full_name},`,
        blocks: [{ p: message }, jobTable(job, app), { button: "View my application", href: portalLink(site, "/me") }],
      });
      mail = { subject: `${title || "Message"}: ${job.title} (${app.code})`, ...r };
    }
    emailId = await emailCandidate(env, candidate, mail, kind === "status" ? `stage:${status}` : "message", `app:${app.id}`);
  }
  await env.DB.prepare(
    `INSERT INTO application_events (application_id, kind, status, title, message, schedule, actor, email_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(app.id, kind, status || null, title || STAGES[status] || "Update", message || null, schedule ? JSON.stringify(schedule) : null, actor, emailId, nowISO())
    .run();
  return emailId;
}

function cleanSchedule(s) {
  if (!s || typeof s !== "object") return null;
  const out = {
    date: s.date ? String(s.date) : "",
    time: s.time ? String(s.time) : "",
    mode: ["Online", "In person", "Phone"].includes(s.mode) ? s.mode : "",
    where: text(s.where, 300, "Venue / link", false) || "",
    notes: text(s.notes, 1000, "Instructions", false) || "",
  };
  if (out.date && !isISODate(out.date)) throw new HttpError(400, "Invalid schedule date");
  if (out.time && !/^\d{2}:\d{2}$/.test(out.time)) throw new HttpError(400, "Invalid schedule time");
  return Object.values(out).some(Boolean) ? out : null;
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */
const routes = [];
function route(method, pattern, handler) {
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)") + "$");
  routes.push({ method, re, handler });
}

export async function handleCareers(request, env, ctx, url, path) {
  if (!path.startsWith("/api/careers")) return null;
  for (const r of routes) {
    if (r.method !== request.method) continue;
    const m = path.match(r.re);
    if (!m) continue;
    await ensureSchema(env);
    return r.handler({ request, env, ctx, url, params: m.groups || {} });
  }
  return json({ ok: false, error: "Not found" }, 404, request);
}

/* ---------------- Public: openings ---------------- */

route("GET", "/api/careers/jobs", async ({ request, env }) => {
  const rows = (
    await env.DB.prepare("SELECT * FROM jobs WHERE status = 'open' ORDER BY COALESCE(published_at, created_at) DESC").all()
  ).results;
  return json({ ok: true, jobs: rows.filter(isAccepting).map(publicJob) }, 200, request);
});

route("GET", "/api/careers/jobs/:code", async ({ request, env, params }) => {
  const row = await env.DB.prepare("SELECT * FROM jobs WHERE code = ? AND status != 'draft'").bind(params.code).first();
  if (!row) throw new HttpError(404, "This opening was not found");
  return json({ ok: true, job: publicJob(row) }, 200, request);
});

/* ---------------- Public: account ---------------- */

route("POST", "/api/careers/register", async ({ request, env, ctx }) => {
  const body = await readJson(request);
  const email = text(body.email, 120, "Email", true).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, "Enter a valid email address");
  const profile = cleanCandidate(body, { partial: false });
  const password = String(body.password || "");
  if (password.length < 8) throw new HttpError(400, "Password must be at least 8 characters");
  if (!body.consent) throw new HttpError(400, "Please accept the declaration");
  await assertCandidateNew(env, { email, phone: profile.phone });
  const { hash, salt } = await hashPassword(password);
  const cols = Object.keys(profile);
  const now = nowISO();
  let id;
  try {
    const r = await env.DB.prepare(
      `INSERT INTO candidates (email, ${cols.join(", ")}, pw_hash, pw_salt, created_at, updated_at)
       VALUES (?, ${cols.map(() => "?").join(", ")}, ?, ?, ?, ?)`
    )
      .bind(email, ...cols.map((c) => profile[c]), hash, salt, now, now)
      .run();
    id = r.meta.last_row_id;
  } catch (e) {
    if (/UNIQUE/i.test(String(e.message))) await assertCandidateNew(env, { email });
    throw e;
  }
  await sendVerification(env, request, { id, email, full_name: profile.full_name });
  sendSoon(env, ctx);
  return json({ ok: true, email, mail: mailConfigured(env) }, 201, request);
});

route("POST", "/api/careers/verify", async ({ request, env }) => {
  const { token } = await readJson(request);
  const fail = () => {
    throw new HttpError(400, "This verification link is invalid or has expired. If you have already verified, just sign in; otherwise request a new link.", { code: "bad_link" });
  };
  if (!token || typeof token !== "string") fail();
  const row = await env.DB.prepare("SELECT * FROM candidates WHERE verify_hash = ?").bind(await sha256(token)).first();
  if (!row || row.verify_expires < nowISO()) fail();
  const now = nowISO();
  await env.DB.prepare(
    "UPDATE candidates SET email_verified_at = COALESCE(email_verified_at, ?), verify_hash = NULL, verify_expires = NULL, updated_at = ? WHERE id = ?"
  )
    .bind(now, now, row.id)
    .run();
  return json({ ok: true, email: row.email }, 200, request);
});

route("POST", "/api/careers/resend-verification", async ({ request, env, ctx }) => {
  const { email } = await readJson(request);
  const row = await env.DB.prepare("SELECT * FROM candidates WHERE email = ?").bind(String(email || "").trim().toLowerCase()).first();
  // Same answer whether or not the email exists, so this can't be used to probe accounts.
  // Repeats within a minute are skipped silently (the page enforces the wait too).
  if (row && !row.email_verified_at && secondsSince(row.verify_sent_at) >= RESEND_GAP_S) {
    await sendVerification(env, request, row);
    sendSoon(env, ctx);
  }
  return json({ ok: true }, 200, request);
});

route("POST", "/api/careers/login", async ({ request, env }) => {
  const { email, password } = await readJson(request);
  const row = await env.DB.prepare("SELECT * FROM candidates WHERE email = ?").bind(String(email || "").trim().toLowerCase()).first();
  const ok = row
    ? await verifyPassword(String(password || ""), row.pw_salt, row.pw_hash)
    : (await hashPassword(String(password || "")), false);
  if (!ok) throw new HttpError(401, "Invalid email or password");
  if (!row.email_verified_at)
    throw new HttpError(403, "Please verify your email address first. We sent a verification link to your inbox when you registered.", {
      code: "email_unverified",
      email: row.email,
    });
  await env.DB.prepare("UPDATE candidates SET last_login_at = ? WHERE id = ?").bind(nowISO(), row.id).run();
  return json({ ok: true, token: await candidateToken(env, row), candidate: publicCandidate(row) }, 200, request);
});

route("POST", "/api/careers/forgot", async ({ request, env, ctx }) => {
  const { email } = await readJson(request);
  const row = await env.DB.prepare("SELECT * FROM candidates WHERE email = ?").bind(String(email || "").trim().toLowerCase()).first();
  if (row && secondsSince(row.reset_sent_at) >= RESEND_GAP_S) {
    const token = randomToken(24);
    await env.DB.prepare("UPDATE candidates SET reset_hash = ?, reset_expires = ?, reset_sent_at = ? WHERE id = ?")
      .bind(await sha256(token), hoursFromNow(RESET_TTL_H), nowISO(), row.id)
      .run();
    const link = `${portalLink(siteUrl(request, env), "/reset")}?t=${token}`;
    const r = renderEmail({
      title: "Reset your password",
      greeting: `Dear ${row.full_name},`,
      blocks: [
        "We received a request to reset the password of your IVIS LABS careers account.",
        { button: "Choose a new password", href: link },
        { small: `This link is valid for ${RESET_TTL_H} hours and can be used once. If you did not ask for this, ignore this email; your password will not change.` },
      ],
    });
    await queueEmail(env, { to: row.email, toName: row.full_name, subject: "Reset your password · IVIS LABS Careers", ...r, kind: "reset", ref: `cand:${row.id}` });
    sendSoon(env, ctx);
  }
  return json({ ok: true }, 200, request);
});

route("POST", "/api/careers/reset", async ({ request, env, ctx }) => {
  const { token, password } = await readJson(request);
  if (String(password || "").length < 8) throw new HttpError(400, "Password must be at least 8 characters");
  const row = token ? await env.DB.prepare("SELECT * FROM candidates WHERE reset_hash = ?").bind(await sha256(String(token))).first() : null;
  if (!row || row.reset_expires < nowISO())
    throw new HttpError(400, "This reset link is invalid or has expired. Please request a new one.", { code: "bad_link" });
  const { hash, salt } = await hashPassword(String(password));
  const now = nowISO();
  // Opening the link proves the email address, so it also counts as verification.
  await env.DB.prepare(
    `UPDATE candidates SET pw_hash = ?, pw_salt = ?, token_version = token_version + 1, reset_hash = NULL, reset_expires = NULL,
       email_verified_at = COALESCE(email_verified_at, ?), verify_hash = NULL, updated_at = ? WHERE id = ?`
  )
    .bind(hash, salt, now, now, row.id)
    .run();
  const r = renderEmail({
    title: "Your password was changed",
    greeting: `Dear ${row.full_name},`,
    blocks: ["The password of your IVIS LABS careers account was just changed.", { small: `If this wasn't you, reset it again from the sign-in page and contact us at ${hrEmail(env) || "our office"}.` }],
  });
  await queueEmail(env, { to: row.email, toName: row.full_name, subject: "Password changed · IVIS LABS Careers", ...r, kind: "password", ref: `cand:${row.id}` });
  sendSoon(env, ctx);
  return json({ ok: true, email: row.email }, 200, request);
});

/* ---------------- Candidate ---------------- */

async function candidateApplications(env, candidateId) {
  const apps = (
    await env.DB.prepare(
      `SELECT a.id, a.code, a.status, a.cover_note, a.schedule, a.resume_name, a.created_at, a.updated_at,
              j.code AS job_code, j.title AS job_title, j.type AS job_type, j.location AS job_location, j.work_mode AS job_work_mode
       FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.candidate_id = ? ORDER BY a.id DESC`
    )
      .bind(candidateId)
      .all()
  ).results;
  if (!apps.length) return [];
  const events = (
    await env.DB.prepare(
      `SELECT application_id, kind, status, title, message, schedule, actor, created_at FROM application_events
       WHERE application_id IN (${apps.map(() => "?").join(",")}) ORDER BY id`
    )
      .bind(...apps.map((a) => a.id))
      .all()
  ).results;
  return apps.map((a) => ({
    ...a,
    schedule: a.schedule ? JSON.parse(a.schedule) : null,
    events: events
      .filter((e) => e.application_id === a.id)
      .map((e) => ({ ...e, schedule: e.schedule ? JSON.parse(e.schedule) : null, actor: e.actor.startsWith("admin") ? "IVIS LABS" : e.actor })),
  }));
}

route("GET", "/api/careers/me", async ({ request, env }) => {
  const row = await requireCandidate(request, env);
  return json({ ok: true, candidate: publicCandidate(row), applications: await candidateApplications(env, row.id) }, 200, request);
});

route("PUT", "/api/careers/me", async ({ request, env }) => {
  const row = await requireCandidate(request, env);
  const patch = cleanCandidate(await readJson(request), { partial: true });
  if (patch.phone && phoneKey(patch.phone) !== phoneKey(row.phone)) await assertCandidateNew(env, { phone: patch.phone }, row.id);
  const cols = Object.keys(patch);
  if (cols.length) {
    await env.DB.prepare(`UPDATE candidates SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
      .bind(...cols.map((c) => patch[c]), nowISO(), row.id)
      .run();
  }
  const fresh = await env.DB.prepare("SELECT * FROM candidates WHERE id = ?").bind(row.id).first();
  return json({ ok: true, candidate: publicCandidate(fresh) }, 200, request);
});

route("POST", "/api/careers/me/password", async ({ request, env }) => {
  const row = await requireCandidate(request, env);
  const { current, password } = await readJson(request);
  if (!(await verifyPassword(String(current || ""), row.pw_salt, row.pw_hash))) throw new HttpError(400, "Current password is incorrect");
  if (String(password || "").length < 8) throw new HttpError(400, "New password must be at least 8 characters");
  const { hash, salt } = await hashPassword(String(password));
  await env.DB.prepare("UPDATE candidates SET pw_hash = ?, pw_salt = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?")
    .bind(hash, salt, nowISO(), row.id)
    .run();
  return json({ ok: true, token: await candidateToken(env, { ...row, token_version: row.token_version + 1 }) }, 200, request);
});

route("POST", "/api/careers/me/resume", async ({ request, env }) => {
  const row = await requireCandidate(request, env);
  const { file, name } = await readJson(request);
  const m = /^data:application\/pdf;base64,(.+)$/.exec(String(file || ""));
  if (!m) throw new HttpError(400, "Upload your resume as a PDF file");
  const bytes = base64ToBytes(m[1]);
  if (bytes.length > RESUME_MAX) throw new HttpError(400, "Resume must be under 2 MB");
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new HttpError(400, "File is not a valid PDF");
  // A new key per upload: applications keep pointing at the resume they were sent with.
  const key = `careers/resumes/${row.id}-${randomToken(9)}.pdf`;
  await env.CERTS.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
  const inUse = row.resume_key
    ? await env.DB.prepare("SELECT 1 FROM applications WHERE resume_key = ? LIMIT 1").bind(row.resume_key).first()
    : true;
  if (row.resume_key && !inUse) await env.CERTS.delete(row.resume_key);
  const fname = (text(name, 120, "File name", false) || "resume.pdf").replace(/[^\w .()-]/g, "_");
  await env.DB.prepare("UPDATE candidates SET resume_key = ?, resume_name = ?, resume_updated_at = ?, updated_at = ? WHERE id = ?")
    .bind(key, fname, nowISO(), nowISO(), row.id)
    .run();
  return json({ ok: true, resume_name: fname }, 200, request);
});

async function resumeResponse(request, env, key, name) {
  const obj = key ? await env.CERTS.get(key) : null;
  if (!obj) return new Response("Not found", { status: 404, headers: corsHeaders(request) });
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${String(name || "resume.pdf").replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      ...corsHeaders(request),
    },
  });
}

route("GET", "/api/careers/me/resume", async ({ request, env }) => {
  const row = await requireCandidate(request, env);
  return resumeResponse(request, env, row.resume_key, row.resume_name);
});

route("POST", "/api/careers/jobs/:code/apply", async ({ request, env, ctx, params }) => {
  const cand = await requireCandidate(request, env);
  const body = await readJson(request);
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE code = ?").bind(params.code).first();
  if (!job || job.status === "draft") throw new HttpError(404, "This opening was not found");
  if (!isAccepting(job)) throw new HttpError(400, "Applications for this opening are closed");
  const problem = eligibilityProblem(job, cand);
  if (problem) throw new HttpError(400, problem, { code: "not_eligible" });
  if (!cand.resume_key) throw new HttpError(400, "Please upload your resume (PDF) before applying", { code: "resume_required" });
  const existing = await env.DB.prepare("SELECT code, status FROM applications WHERE job_id = ? AND candidate_id = ?").bind(job.id, cand.id).first();
  if (existing)
    throw new HttpError(409, `You have already applied for this opening (application ${existing.code}).`, { code: "already_applied" });
  const cover = text(body.cover_note, 3000, "Cover note", false);
  const now = nowISO();
  const r = await env.DB.prepare(
    `INSERT INTO applications (job_id, candidate_id, status, cover_note, resume_key, resume_name, created_at, updated_at)
     VALUES (?, ?, 'applied', ?, ?, ?, ?, ?)`
  )
    .bind(job.id, cand.id, cover, cand.resume_key, cand.resume_name, now, now)
    .run();
  const id = r.meta.last_row_id;
  const code = `IVIS-APP-${String(id).padStart(5, "0")}`;
  await env.DB.prepare("UPDATE applications SET code = ? WHERE id = ?").bind(code, id).run();
  const app = { id, code };
  const site = siteUrl(request, env);

  await addEvent(env, { app, job, candidate: cand, kind: "status", status: "applied", actor: "candidate", notify: true, site });

  // Tell HR.
  const hr = renderEmail({
    title: "New application received",
    preheader: `${cand.full_name} applied for ${job.title}`,
    blocks: [
      `**${cand.full_name}** has applied for **${job.title}** (${job.code}).`,
      {
        table: [
          ["Application ID", code],
          ["Opening", `${job.title} · ${typeLabel(job.type)}`],
          ["Candidate", cand.full_name],
          ["Email", cand.email],
          ["Phone", cand.phone],
          ["College", cand.college],
          ["Degree", `${cand.degree} · ${cand.branch}`],
          ["Graduating", cand.graduation_year],
          ["CGPA / %", cand.cgpa],
          ["Skills", cand.skills],
        ],
      },
      ...(cover ? [{ note: `**Cover note:**\n${cover}` }] : []),
      { button: "Open in admin console", href: `${site}/admin` },
    ],
  });
  await emailHr(env, `New application: ${cand.full_name} for ${job.title} (${code})`, hr, "hr:new_application", `app:${id}`, cand.email);
  sendSoon(env, ctx);
  return json({ ok: true, application: { id, code } }, 201, request);
});

route("POST", "/api/careers/applications/:id/withdraw", async ({ request, env, ctx, params }) => {
  const cand = await requireCandidate(request, env);
  const app = await env.DB.prepare("SELECT * FROM applications WHERE id = ? AND candidate_id = ?").bind(Number(params.id), cand.id).first();
  if (!app) throw new HttpError(404, "Application not found");
  if (FINAL.includes(app.status)) throw new HttpError(400, "This application can no longer be withdrawn");
  const { reason } = await readJson(request);
  const why = text(reason, 500, "Reason", false);
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?").bind(app.job_id).first();
  await env.DB.prepare("UPDATE applications SET status = 'withdrawn', updated_at = ? WHERE id = ?").bind(nowISO(), app.id).run();
  const site = siteUrl(request, env);
  await addEvent(env, { app, job, candidate: cand, kind: "status", status: "withdrawn", message: why, actor: "candidate", notify: true, site });
  const hr = renderEmail({
    title: "Application withdrawn",
    blocks: [`**${cand.full_name}** withdrew application **${app.code}** for **${job.title}** (${job.code}).`, ...(why ? [{ note: `**Reason:**\n${why}` }] : [])],
  });
  await emailHr(env, `Withdrawn: ${cand.full_name} · ${job.title} (${app.code})`, hr, "hr:withdrawn", `app:${app.id}`, cand.email);
  sendSoon(env, ctx);
  return json({ ok: true }, 200, request);
});

/* ---------------- Admin: openings ---------------- */

route("GET", "/api/careers/admin/jobs", async ({ request, env }) => {
  await requireAdmin(request, env);
  const jobs = (await env.DB.prepare("SELECT * FROM jobs ORDER BY id DESC").all()).results;
  const counts = (await env.DB.prepare("SELECT job_id, status, COUNT(*) AS n FROM applications GROUP BY job_id, status").all()).results;
  for (const j of jobs) {
    j.accepting = isAccepting(j);
    j.counts = {};
    j.applications = 0;
    for (const c of counts) if (c.job_id === j.id) {
      j.counts[c.status] = c.n;
      j.applications += c.n;
    }
  }
  return json({ ok: true, jobs, mail: mailConfigured(env) }, 200, request);
});

route("POST", "/api/careers/admin/jobs", async ({ request, env }) => {
  const admin = await requireAdmin(request, env);
  const job = cleanJob(await readJson(request));
  const now = nowISO();
  const cols = Object.keys(job);
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = await nextCode(env, "jobs", "JD");
    try {
      const r = await env.DB.prepare(
        `INSERT INTO jobs (code, ${cols.join(", ")}, created_by, created_at, updated_at, published_at)
         VALUES (?, ${cols.map(() => "?").join(", ")}, ?, ?, ?, ?)`
      )
        .bind(code, ...cols.map((c) => job[c]), admin, now, now, job.status === "open" ? now : null)
        .run();
      return json({ ok: true, id: r.meta.last_row_id, code }, 201, request);
    } catch (e) {
      if (!/UNIQUE/i.test(String(e.message))) throw e;
    }
  }
  throw new HttpError(409, "Could not allocate an opening ID, please try again");
});

route("PUT", "/api/careers/admin/jobs/:id", async ({ request, env, params }) => {
  await requireAdmin(request, env);
  const cur = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?").bind(Number(params.id)).first();
  if (!cur) throw new HttpError(404, "Opening not found");
  const body = await readJson(request);
  // Status-only change (open / close) or a full edit.
  const job = Object.keys(body).length === 1 && "status" in body ? { status: body.status } : cleanJob(body);
  if (!JOB_STATUSES.includes(job.status)) throw new HttpError(400, "Invalid status");
  const now = nowISO();
  const cols = Object.keys(job);
  await env.DB.prepare(
    `UPDATE jobs SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ?, published_at = COALESCE(published_at, ?) WHERE id = ?`
  )
    .bind(...cols.map((c) => job[c]), now, job.status === "open" ? now : null, cur.id)
    .run();
  return json({ ok: true }, 200, request);
});

route("DELETE", "/api/careers/admin/jobs/:id", async ({ request, env, params }) => {
  await requireAdmin(request, env);
  const id = Number(params.id);
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE job_id = ?").bind(id).first();
  if (n && n.n > 0) throw new HttpError(400, "This opening has applications. Close it instead of deleting it.");
  await env.DB.prepare("DELETE FROM jobs WHERE id = ?").bind(id).run();
  return json({ ok: true }, 200, request);
});

/* ---------------- Admin: applications ---------------- */

const APP_LIST_SQL = `SELECT a.id, a.code, a.status, a.created_at, a.updated_at, a.schedule, a.admin_note, a.cover_note,
    a.resume_key IS NOT NULL AS has_resume, a.job_id,
    j.code AS job_code, j.title AS job_title, j.type AS job_type,
    c.id AS candidate_id, c.full_name, c.email, c.phone, c.college, c.university, c.degree, c.branch,
    c.graduation_year, c.cgpa, c.city, c.skills, c.linkedin, c.portfolio
  FROM applications a JOIN jobs j ON j.id = a.job_id JOIN candidates c ON c.id = a.candidate_id`;

route("GET", "/api/careers/admin/applications", async ({ request, env, url }) => {
  await requireAdmin(request, env);
  const where = [];
  const args = [];
  const jobId = url.searchParams.get("job_id");
  const status = url.searchParams.get("status");
  if (jobId) where.push("a.job_id = ?") && args.push(Number(jobId));
  if (status && STAGES[status]) where.push("a.status = ?") && args.push(status);
  const rows = (
    await env.DB.prepare(`${APP_LIST_SQL} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.id DESC LIMIT 2000`)
      .bind(...args)
      .all()
  ).results.map((r) => ({ ...r, has_resume: !!r.has_resume, schedule: r.schedule ? JSON.parse(r.schedule) : null }));
  return json({ ok: true, applications: rows }, 200, request);
});

route("GET", "/api/careers/admin/applications/:id", async ({ request, env, params }) => {
  await requireAdmin(request, env);
  const id = Number(params.id);
  const row = await env.DB.prepare(`${APP_LIST_SQL} WHERE a.id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, "Application not found");
  const events = (
    await env.DB.prepare(
      `SELECT e.*, m.status AS email_status, m.error AS email_error FROM application_events e
       LEFT JOIN email_log m ON m.id = e.email_id WHERE e.application_id = ? ORDER BY e.id`
    )
      .bind(id)
      .all()
  ).results.map((e) => ({ ...e, schedule: e.schedule ? JSON.parse(e.schedule) : null }));
  const others = (
    await env.DB.prepare(
      `SELECT a.id, a.code, a.status, j.title AS job_title FROM applications a JOIN jobs j ON j.id = a.job_id
       WHERE a.candidate_id = ? AND a.id != ? ORDER BY a.id DESC`
    )
      .bind(row.candidate_id, id)
      .all()
  ).results;
  return json(
    { ok: true, application: { ...row, has_resume: !!row.has_resume, schedule: row.schedule ? JSON.parse(row.schedule) : null }, events, others },
    200,
    request
  );
});

async function moveStage(env, request, admin, appId, { status, message, schedule, notify }) {
  const app = await env.DB.prepare("SELECT * FROM applications WHERE id = ?").bind(appId).first();
  if (!app) throw new HttpError(404, "Application not found");
  if (app.status === "withdrawn") throw new HttpError(400, `${app.code} was withdrawn by the candidate`);
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?").bind(app.job_id).first();
  const candidate = await env.DB.prepare("SELECT * FROM candidates WHERE id = ?").bind(app.candidate_id).first();
  const sch = SCHEDULED.includes(status) ? schedule : null;
  await env.DB.prepare("UPDATE applications SET status = ?, schedule = ?, updated_at = ? WHERE id = ?")
    // Keep the last schedule visible until a new one is set or the process ends.
    .bind(status, sch ? JSON.stringify(sch) : FINAL.includes(status) ? null : app.schedule, nowISO(), app.id)
    .run();
  return addEvent(env, {
    app,
    job,
    candidate,
    kind: "status",
    status,
    message,
    schedule: sch,
    actor: `admin:${admin}`,
    notify,
    site: siteUrl(request, env),
  });
}

function stageInput(body) {
  const status = String(body.status || "");
  if (!ADMIN_STAGES.includes(status)) throw new HttpError(400, "Choose a valid stage");
  const message = text(body.message, 3000, "Message", false);
  const schedule = cleanSchedule(body.schedule);
  if (SCHEDULED.includes(status) && (!schedule || !schedule.date))
    throw new HttpError(400, `Add the ${status === "interview" ? "interview" : "assessment"} date so the candidate knows when to attend`);
  return { status, message, schedule, notify: body.notify !== false };
}

route("POST", "/api/careers/admin/applications/:id/stage", async ({ request, env, ctx, params }) => {
  const admin = await requireAdmin(request, env);
  const input = stageInput(await readJson(request));
  await moveStage(env, request, admin, Number(params.id), input);
  if (input.notify) sendSoon(env, ctx);
  return json({ ok: true }, 200, request);
});

route("POST", "/api/careers/admin/applications/bulk-stage", async ({ request, env, ctx }) => {
  const admin = await requireAdmin(request, env);
  const body = await readJson(request);
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(Number).filter(Boolean))] : [];
  if (!ids.length) throw new HttpError(400, "Select at least one application");
  if (ids.length > 300) throw new HttpError(400, "Select at most 300 applications at a time");
  const input = stageInput(body);
  const results = [];
  for (const id of ids) {
    try {
      await moveStage(env, request, admin, id, input);
      results.push({ id, ok: true });
    } catch (e) {
      results.push({ id, ok: false, error: e.message });
    }
  }
  if (input.notify) sendSoon(env, ctx);
  return json({ ok: true, results }, 200, request);
});

route("POST", "/api/careers/admin/applications/:id/message", async ({ request, env, ctx, params }) => {
  const admin = await requireAdmin(request, env);
  const body = await readJson(request);
  const message = text(body.message, 5000, "Message", true);
  const title = text(body.subject, 120, "Subject", false) || "Message from IVIS LABS";
  const app = await env.DB.prepare("SELECT * FROM applications WHERE id = ?").bind(Number(params.id)).first();
  if (!app) throw new HttpError(404, "Application not found");
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?").bind(app.job_id).first();
  const candidate = await env.DB.prepare("SELECT * FROM candidates WHERE id = ?").bind(app.candidate_id).first();
  await addEvent(env, { app, job, candidate, kind: "message", title, message, actor: `admin:${admin}`, notify: true, site: siteUrl(request, env) });
  sendSoon(env, ctx);
  return json({ ok: true }, 200, request);
});

route("PUT", "/api/careers/admin/applications/:id/note", async ({ request, env, params }) => {
  await requireAdmin(request, env);
  const { admin_note } = await readJson(request);
  await env.DB.prepare("UPDATE applications SET admin_note = ? WHERE id = ?")
    .bind(text(admin_note, 3000, "Note", false), Number(params.id))
    .run();
  return json({ ok: true }, 200, request);
});

route("GET", "/api/careers/admin/applications/:id/resume", async ({ request, env, params }) => {
  await requireAdmin(request, env);
  const a = await env.DB.prepare("SELECT resume_key, resume_name FROM applications WHERE id = ?").bind(Number(params.id)).first();
  return resumeResponse(request, env, a && a.resume_key, a && a.resume_name);
});

/* ---------------- Admin: candidates ---------------- */

route("GET", "/api/careers/admin/candidates", async ({ request, env }) => {
  await requireAdmin(request, env);
  const rows = (
    await env.DB.prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM applications a WHERE a.candidate_id = c.id) AS applications
       FROM candidates c ORDER BY c.id DESC LIMIT 5000`
    ).all()
  ).results.map((r) => ({ ...publicCandidate(r), applications: r.applications }));
  return json({ ok: true, candidates: rows }, 200, request);
});

route("POST", "/api/careers/admin/candidates/:id/resend-verification", async ({ request, env, ctx, params }) => {
  await requireAdmin(request, env);
  const row = await env.DB.prepare("SELECT * FROM candidates WHERE id = ?").bind(Number(params.id)).first();
  if (!row) throw new HttpError(404, "Candidate not found");
  if (row.email_verified_at) throw new HttpError(400, "This email is already verified");
  await sendVerification(env, request, row);
  sendSoon(env, ctx);
  return json({ ok: true }, 200, request);
});

route("POST", "/api/careers/admin/candidates/:id/verify", async ({ request, env, params }) => {
  await requireAdmin(request, env);
  const now = nowISO();
  await env.DB.prepare(
    "UPDATE candidates SET email_verified_at = COALESCE(email_verified_at, ?), verify_hash = NULL, updated_at = ? WHERE id = ?"
  )
    .bind(now, now, Number(params.id))
    .run();
  return json({ ok: true }, 200, request);
});

route("GET", "/api/careers/admin/candidates/:id/resume", async ({ request, env, params }) => {
  await requireAdmin(request, env);
  const c = await env.DB.prepare("SELECT resume_key, resume_name FROM candidates WHERE id = ?").bind(Number(params.id)).first();
  return resumeResponse(request, env, c && c.resume_key, c && c.resume_name);
});

/* ---------------- Admin: email log ---------------- */

route("GET", "/api/careers/admin/emails", async ({ request, env, url }) => {
  await requireAdmin(request, env);
  const status = url.searchParams.get("status");
  const rows = (
    await env.DB.prepare(
      `SELECT id, to_email, to_name, subject, kind, ref, status, attempts, error, created_at, sent_at FROM email_log
       ${status ? "WHERE status = ?" : ""} ORDER BY id DESC LIMIT 500`
    )
      .bind(...(status ? [status] : []))
      .all()
  ).results;
  const counts = (await env.DB.prepare("SELECT status, COUNT(*) AS n FROM email_log GROUP BY status").all()).results;
  return json(
    {
      ok: true,
      emails: rows,
      counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      mail: mailConfigured(env),
      from: mailConfigured(env) ? String(env.FROM_EMAIL || env.SMTP_USER) : null,
      hr: hrEmail(env) || null,
    },
    200,
    request
  );
});

route("GET", "/api/careers/admin/emails/:id", async ({ request, env, params }) => {
  await requireAdmin(request, env);
  const row = await env.DB.prepare("SELECT * FROM email_log WHERE id = ?").bind(Number(params.id)).first();
  if (!row) throw new HttpError(404, "Email not found");
  return json({ ok: true, email: row }, 200, request);
});

route("POST", "/api/careers/admin/emails/retry", async ({ request, env }) => {
  await requireAdmin(request, env);
  const { ids } = await readJson(request);
  let list = Array.isArray(ids) ? ids.map(Number).filter(Boolean) : null;
  if (!list) {
    list = (await env.DB.prepare("SELECT id FROM email_log WHERE status IN ('failed','queued') ORDER BY id LIMIT 40").all()).results.map((r) => r.id);
  }
  if (!list.length) return json({ ok: true, sent: 0, failed: 0 }, 200, request);
  const r = await drainOutbox(env, { ids: list });
  return json({ ok: true, ...r }, 200, request);
});

route("POST", "/api/careers/admin/emails/test", async ({ request, env }) => {
  const admin = await requireAdmin(request, env);
  if (!mailConfigured(env)) throw new HttpError(400, "Email is not configured on the server (SMTP settings missing)");
  const { to } = await readJson(request);
  const addr = String(to || "").trim().toLowerCase();
  if (!EMAIL_RE.test(addr)) throw new HttpError(400, "Enter a valid email address");
  const r = renderEmail({
    title: "Test email",
    blocks: [`This is a test email from the IVIS LABS recruitment portal, sent by **${admin}**.`, "If you can read this, candidate emails are working."],
  });
  const id = await queueEmail(env, { to: addr, subject: "Test email · IVIS LABS Careers", ...r, kind: "test", ref: `admin:${admin}` });
  const res = await drainOutbox(env, { ids: [id] });
  const row = await env.DB.prepare("SELECT status, error FROM email_log WHERE id = ?").bind(id).first();
  return json({ ok: row.status === "sent", email_status: row.status, error: row.error, ...res }, row.status === "sent" ? 200 : 502, request);
});
