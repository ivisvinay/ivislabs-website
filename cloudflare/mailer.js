/**
 * Outgoing email for the IVIS LABS Worker: a small SMTP client (STARTTLS on
 * port 587, or implicit TLS on 465) over Cloudflare TCP sockets, plus an outbox.
 *
 * Mail is never sent inside the request. `queueEmail` stores it in the
 * `email_log` table and `drainOutbox` (run with ctx.waitUntil) sends queued
 * mail over one SMTP connection. Failed sends are retried up to 3 times by
 * later drains; the admin console shows the log and can retry by hand.
 *
 * Configuration (Worker secrets / vars):
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, FROM_EMAIL, FROM_NAME
 */
import { connect } from "cloudflare:sockets";
import { esc, nowISO } from "./lib.js";

export const EMAIL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS email_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     to_email TEXT NOT NULL, to_name TEXT, subject TEXT NOT NULL,
     html TEXT NOT NULL, text TEXT NOT NULL, reply_to TEXT,
     kind TEXT, ref TEXT,
     status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
     error TEXT, created_at TEXT NOT NULL, attempt_at TEXT, sent_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_email_status ON email_log(status, id)`,
  `CREATE INDEX IF NOT EXISTS idx_email_ref ON email_log(ref)`,
];

const MAX_ATTEMPTS = 3;
const BATCH = 40; // messages per drain (one SMTP connection)
const enc = new TextEncoder();
const dec = new TextDecoder();

export function mailConfigured(env) {
  return !!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD && (env.FROM_EMAIL || env.SMTP_USER));
}

/** Store a message in the outbox. Returns its id. */
export async function queueEmail(env, { to, toName, subject, html, text, replyTo, kind, ref }) {
  const r = await env.DB.prepare(
    `INSERT INTO email_log (to_email, to_name, subject, html, text, reply_to, kind, ref, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
  )
    .bind(String(to).trim(), toName || null, subject, html, text, replyTo || null, kind || null, ref || null, nowISO())
    .run();
  return r.meta.last_row_id;
}

/**
 * Send queued mail (and retry recent failures). Safe to run concurrently:
 * rows are claimed with an UPDATE … RETURNING before sending.
 */
export async function drainOutbox(env, { ids } = {}) {
  if (!mailConfigured(env)) return { sent: 0, failed: 0, skipped: "SMTP not configured" };
  const stale = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const now = nowISO();
  const where = ids && ids.length
    ? `id IN (${ids.map(() => "?").join(",")}) AND status IN ('queued','failed')`
    : `status = 'queued' OR (status = 'sending' AND attempt_at < ?)`;
  const claimed = (
    await env.DB.prepare(
      `UPDATE email_log SET status = 'sending', attempt_at = ?, attempts = attempts + 1
       WHERE id IN (SELECT id FROM email_log WHERE ${where} ORDER BY id LIMIT ${BATCH})
       RETURNING *`
    )
      .bind(now, ...(ids && ids.length ? ids : [stale]))
      .all()
  ).results;
  if (!claimed.length) return { sent: 0, failed: 0 };

  const done = async (row, err) => {
    const status = err ? (row.attempts >= MAX_ATTEMPTS || ids ? "failed" : "queued") : "sent";
    await env.DB.prepare("UPDATE email_log SET status = ?, error = ?, sent_at = ? WHERE id = ?")
      .bind(status, err ? String(err.message || err).slice(0, 400) : null, err ? null : nowISO(), row.id)
      .run();
  };

  let sent = 0;
  let failed = 0;
  let smtp = null;
  try {
    smtp = await SmtpSession.open(env);
  } catch (e) {
    for (const row of claimed) await done(row, e);
    return { sent: 0, failed: claimed.length, error: String(e.message || e) };
  }
  for (const row of claimed) {
    try {
      await smtp.send(buildMessage(env, row), fromAddress(env), row.to_email);
      await done(row, null);
      sent++;
    } catch (e) {
      failed++;
      await done(row, e);
      // A broken connection fails every later message too: reconnect once.
      if (!smtp.alive) {
        try {
          smtp = await SmtpSession.open(env);
        } catch (e2) {
          const rest = claimed.slice(claimed.indexOf(row) + 1);
          for (const r of rest) await done(r, e2);
          failed += rest.length;
          break;
        }
      }
    }
  }
  if (smtp) await smtp.close();
  return { sent, failed };
}

/** Queue and immediately try to send (used by request handlers via waitUntil). */
export function sendSoon(env, ctx) {
  const p = drainOutbox(env).catch((e) => console.error("mail drain failed", e));
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
  return p;
}

/* ------------------------------------------------------------------ */
/* MIME                                                                */
/* ------------------------------------------------------------------ */

const fromAddress = (env) => String(env.FROM_EMAIL || env.SMTP_USER).trim();

function b64(str) {
  const bytes = enc.encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
const wrap76 = (s) => s.replace(/.{1,76}/g, "$&\r\n");
const encodeWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const addr = (email, name) =>
  name ? `${/^[\w .'-]*$/.test(name) ? `"${name.replace(/"/g, "")}"` : encodeWord(name)} <${email}>` : `<${email}>`;

function buildMessage(env, row) {
  const boundary = "=_ivis_" + crypto.randomUUID().replace(/-/g, "");
  const from = fromAddress(env);
  const domain = from.split("@")[1] || "ivislabs.in";
  const headers = [
    `From: ${addr(from, env.FROM_NAME || "IVIS LABS")}`,
    `To: ${addr(row.to_email, row.to_name)}`,
    ...(row.reply_to ? [`Reply-To: <${row.reply_to}>`] : []),
    `Subject: ${encodeWord(row.subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type, body) =>
    `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64(body))}`;
  return (
    headers.join("\r\n") +
    "\r\n\r\n" +
    part("text/plain", row.text) +
    part("text/html", row.html) +
    `--${boundary}--\r\n`
  );
}

/* ------------------------------------------------------------------ */
/* SMTP                                                                */
/* ------------------------------------------------------------------ */

class SmtpSession {
  static async open(env) {
    const s = new SmtpSession(env);
    await withTimeout(s.handshake(), 20000, "SMTP connection timed out");
    return s;
  }

  constructor(env) {
    this.env = env;
    this.host = String(env.SMTP_HOST).trim();
    this.port = Number(env.SMTP_PORT || 587);
    this.alive = true;
  }

  attach(socket) {
    this.socket = socket;
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
    this.buf = "";
  }

  async handshake() {
    const implicitTls = this.port === 465;
    const local = /^(localhost|127\.0\.0\.1)$/.test(this.host);
    this.attach(
      connect({ hostname: this.host, port: this.port }, { secureTransport: implicitTls ? "on" : "starttls", allowHalfOpen: false })
    );
    await this.expect([220]);
    let ext = await this.ehlo();
    if (!implicitTls) {
      if (/^STARTTLS/im.test(ext)) {
        await this.cmd("STARTTLS", [220]);
        this.reader.releaseLock();
        this.writer.releaseLock();
        this.attach(this.socket.startTls());
        ext = await this.ehlo();
      } else if (!local) {
        throw new Error("SMTP server does not offer STARTTLS; refusing to send the password unencrypted");
      }
    }
    if (/^AUTH\b/im.test(ext)) {
      const user = String(this.env.SMTP_USER).trim();
      const pass = String(this.env.SMTP_PASSWORD).replace(/\s+/g, ""); // Gmail app passwords are shown with spaces
      await this.cmd(`AUTH PLAIN ${b64(`\u0000${user}\u0000${pass}`)}`, [235], "SMTP sign-in failed");
    }
  }

  ehlo() {
    return this.cmd("EHLO ivislabs-worker", [250]);
  }

  async send(message, from, to) {
    await withTimeout(
      (async () => {
        await this.cmd(`MAIL FROM:<${from}>`, [250]);
        await this.cmd(`RCPT TO:<${to}>`, [250, 251]);
        await this.cmd("DATA", [354]);
        // Dot-stuffing: a line starting with "." gets an extra ".".
        const body = message.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
        await this.write(body + (body.endsWith("\r\n") ? "" : "\r\n") + ".\r\n");
        await this.expect([250]);
      })(),
      30000,
      "SMTP send timed out"
    ).catch(async (e) => {
      // A timeout leaves the conversation in an unknown state: drop the connection.
      if (/timed out/.test(e.message)) this.alive = false;
      // Otherwise the server only refused this message: reset and carry on.
      if (this.alive) await this.cmd("RSET", [250]).catch(() => (this.alive = false));
      throw e;
    });
  }

  async close() {
    try {
      if (this.alive) await withTimeout(this.cmd("QUIT", [221]), 3000, "");
    } catch (_) {
      /* ignore */
    }
    try {
      await this.socket.close();
    } catch (_) {
      /* ignore */
    }
  }

  async write(s) {
    try {
      await this.writer.write(enc.encode(s));
    } catch (e) {
      this.alive = false;
      throw e;
    }
  }

  async cmd(line, okCodes, label) {
    await this.write(line + "\r\n");
    return this.expect(okCodes, label || line.split(" ")[0]);
  }

  /** Read one (possibly multi-line) reply and check its code. Returns the text. */
  async expect(okCodes, label = "SMTP") {
    const lines = [];
    for (;;) {
      let i;
      while ((i = this.buf.indexOf("\r\n")) < 0) {
        const { value, done } = await this.reader.read();
        if (done) {
          this.alive = false;
          throw new Error(`${label}: connection closed by server`);
        }
        this.buf += dec.decode(value, { stream: true });
      }
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 2);
      lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) break;
    }
    const code = Number(lines[lines.length - 1].slice(0, 3));
    const text = lines.map((l) => l.slice(4)).join("\n");
    if (!okCodes.includes(code)) {
      if (code === 421) this.alive = false;
      throw new Error(`${label}: ${code} ${text}`.slice(0, 300));
    }
    return text;
  }
}

function withTimeout(promise, ms, message) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error(message || "Timed out")), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

/* ------------------------------------------------------------------ */
/* Branded email layout                                                */
/* ------------------------------------------------------------------ */

const BRAND = {
  navy: "#0b1f3a",
  teal: "#0d9488",
  address: "113/A First Floor, Temple Road, Jayalakshmipuram, Mysuru 570012",
  phone: "+91 63644 11444",
  web: "www.ivislabs.in",
};

/**
 * Render an email. `blocks` is a list of:
 *   "paragraph text" | { p } | { button: label, href } | { table: [[k, v], …] }
 *   | { note } (highlighted box) | { small }
 * Text is escaped; `**bold**` is supported inside paragraphs and notes.
 */
export function renderEmail({ title, preheader, greeting, blocks, footerNote }) {
  const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");
  const html = [];
  const text = [];
  if (greeting) {
    html.push(`<p style="margin:0 0 14px">${rich(greeting)}</p>`);
    text.push(greeting, "");
  }
  for (const b of blocks) {
    if (typeof b === "string" || b.p) {
      const s = typeof b === "string" ? b : b.p;
      html.push(`<p style="margin:0 0 14px">${rich(s)}</p>`);
      text.push(s.replace(/\*\*/g, ""), "");
    } else if (b.button) {
      html.push(
        `<p style="margin:22px 0"><a href="${esc(b.href)}" style="background:${BRAND.teal};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;display:inline-block">${esc(b.button)}</a></p>`
      );
      text.push(`${b.button}: ${b.href}`, "");
    } else if (b.table) {
      const rows = b.table.filter(([, v]) => v !== undefined && v !== null && v !== "");
      html.push(
        `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 16px;font-size:14px">${rows
          .map(
            ([k, v]) =>
              `<tr><td style="padding:7px 10px 7px 0;color:#64748b;width:38%;vertical-align:top;border-bottom:1px solid #eef2f7">${esc(k)}</td><td style="padding:7px 0;border-bottom:1px solid #eef2f7;vertical-align:top">${rich(v)}</td></tr>`
          )
          .join("")}</table>`
      );
      for (const [k, v] of rows) text.push(`${k}: ${String(v).replace(/\*\*/g, "")}`);
      text.push("");
    } else if (b.note) {
      html.push(
        `<div style="background:#f0fdfa;border-left:4px solid ${BRAND.teal};padding:12px 14px;margin:0 0 16px;border-radius:4px">${rich(b.note)}</div>`
      );
      text.push(b.note.replace(/\*\*/g, ""), "");
    } else if (b.small) {
      html.push(`<p style="margin:0 0 12px;font-size:12px;color:#64748b">${rich(b.small)}</p>`);
      text.push(b.small, "");
    }
  }
  text.push("—", "IVIS LABS · Talent Acquisition", `${BRAND.address}`, `${BRAND.phone} · ${BRAND.web}`);
  if (footerNote) text.push("", footerNote);

  const body = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader || title)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${BRAND.navy};padding:18px 26px;color:#ffffff">
  <div style="font-size:18px;font-weight:700;letter-spacing:.5px">IVIS LABS</div>
  <div style="font-size:12px;color:#99f6e4;margin-top:2px">Campus Recruitment</div>
</td></tr>
<tr><td style="padding:26px 26px 8px;font-size:15px;line-height:1.55">
  <h1 style="font-size:19px;margin:0 0 16px;color:${BRAND.navy}">${esc(title)}</h1>
  ${html.join("\n  ")}
</td></tr>
<tr><td style="padding:16px 26px 22px;border-top:1px solid #eef2f7;font-size:12px;color:#64748b;line-height:1.5">
  <strong style="color:#334155">IVIS LABS · Talent Acquisition</strong><br>
  ${esc(BRAND.address)}<br>${esc(BRAND.phone)} · ${esc(BRAND.web)}
  ${footerNote ? `<br><br>${rich(footerNote)}` : ""}
</td></tr>
</table></td></tr></table></body></html>`;
  return { html: body, text: text.join("\n") };
}
