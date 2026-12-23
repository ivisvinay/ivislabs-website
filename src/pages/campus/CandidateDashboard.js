import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api, API, fileToDataUrl, openAuthPdf } from "../../services/campusApi";
import { Alert, Button, Card, Field, inputCls } from "../interns/ui";
import { FINAL, PROGRESS, SCHEDULED, fmtDate, fmtTime, fmtWhen, stage } from "../../config/campusOptions";
import { ProfileFields, EMPTY_PROFILE } from "./CampusAuth";
import { StageBadge, TypeBadge } from "./Openings";

export default function CandidateDashboard({ session }) {
  const location = useLocation();
  const [tab, setTab] = useState(location.state?.tab || "applications");
  const [notice, setNotice] = useState(location.state?.notice || "");
  const { me } = session;

  useEffect(() => {
    if (location.state?.notice) setNotice(location.state.notice);
    if (location.state?.tab) setTab(location.state.tab);
  }, [location.state]);

  if (!me) return <div className="text-sm text-slate-500">Loading…</div>;
  const c = me.candidate;
  const active = me.applications.filter((a) => !FINAL.includes(a.status)).length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Hello, {c.full_name.split(" ")[0]}</h1>
        <p className="text-sm text-slate-500">
          {me.applications.length
            ? `${me.applications.length} application${me.applications.length > 1 ? "s" : ""}, ${active} in progress. Updates are also emailed to ${c.email}.`
            : "You haven't applied yet. Browse the openings to get started."}
        </p>
      </div>
      {notice && <Alert kind="success">{notice}</Alert>}
      {!c.has_resume && (
        <Alert kind="info">
          Upload your resume in <button className="underline font-semibold" onClick={() => setTab("profile")}>My profile</button> so you can apply in one click.
        </Alert>
      )}
      <div className="flex gap-1 bg-white rounded-lg p-1 border border-slate-200 w-fit">
        {[
          ["applications", "My applications"],
          ["profile", "My profile"],
        ].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`text-sm px-3 py-1.5 rounded-md ${tab === k ? "bg-slate-900 text-white font-semibold" : "text-slate-600 hover:bg-slate-100"}`}>
            {l}
          </button>
        ))}
      </div>
      {tab === "applications" ? <Applications session={session} /> : <Profile session={session} onSaved={setNotice} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Applications({ session }) {
  const apps = session.me.applications;
  if (!apps.length)
    return (
      <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center space-y-3">
        <div className="text-slate-500 text-sm">No applications yet.</div>
        <Link to="/careers" className="inline-block bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2 rounded-lg">
          Browse openings
        </Link>
      </div>
    );
  return (
    <div className="space-y-4">
      {apps.map((a) => (
        <ApplicationCard key={a.id} app={a} session={session} />
      ))}
    </div>
  );
}

function Progress({ status }) {
  if (["rejected", "withdrawn", "on_hold"].includes(status)) return null;
  const at = status === "assessment" ? PROGRESS.indexOf("shortlisted") + 0.5 : PROGRESS.indexOf(status);
  return (
    <ol className="flex items-center gap-1 mt-4" aria-label="Progress">
      {PROGRESS.map((k, i) => {
        const done = i <= at;
        return (
          <li key={k} className="flex-1 min-w-0">
            <div className={`h-1.5 rounded-full ${done ? (status === "selected" ? "bg-green-500" : "bg-blue-500") : "bg-slate-200"}`} />
            <div className={`text-[10px] sm:text-xs mt-1 truncate ${done ? "text-slate-700 font-medium" : "text-slate-400"}`}>{stage(k).label}</div>
          </li>
        );
      })}
    </ol>
  );
}

export function ScheduleBox({ schedule, status }) {
  if (!schedule) return null;
  const isLink = /^https?:\/\//i.test(schedule.where || "");
  return (
    <div className="bg-fuchsia-50 border border-fuchsia-100 rounded-xl p-4 text-sm space-y-1">
      <div className="font-semibold text-fuchsia-900">{status === "assessment" ? "Assessment" : "Interview"} details</div>
      <div className="text-slate-800">
        📅 {fmtDate(schedule.date)}
        {schedule.time && ` · ${fmtTime(schedule.time)} IST`}
        {schedule.mode && ` · ${schedule.mode}`}
      </div>
      {schedule.where && (
        <div className="text-slate-800 break-all">
          {schedule.mode === "Online" ? "🔗 " : "📍 "}
          {isLink ? (
            <a href={schedule.where} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">
              {schedule.where}
            </a>
          ) : (
            schedule.where
          )}
        </div>
      )}
      {schedule.notes && <div className="text-slate-600 whitespace-pre-line">{schedule.notes}</div>}
    </div>
  );
}

function ApplicationCard({ app, session }) {
  const [open, setOpen] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const events = [...app.events].reverse();
  const latest = events[0];

  const withdraw = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/api/careers/applications/${app.id}/withdraw`, { method: "POST", token: session.token, body: { reason } });
      await session.refresh();
      setWithdrawing(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <TypeBadge type={app.job_type} />
            <span className="text-xs text-slate-400">
              {app.code} · {app.job_code}
            </span>
          </div>
          <Link to={`/careers/jobs/${app.job_code}`} className="block font-semibold text-slate-900 text-lg mt-1 hover:text-blue-700">
            {app.job_title}
          </Link>
          <div className="text-xs text-slate-500">
            {app.job_location} · {app.job_work_mode} · Applied {fmtDate(app.created_at)}
          </div>
        </div>
        <StageBadge status={app.status} />
      </div>
      <Progress status={app.status} />
      {SCHEDULED.includes(app.status) && app.schedule && (
        <div className="mt-4">
          <ScheduleBox schedule={app.schedule} status={app.status} />
        </div>
      )}
      {latest && latest.message && (
        <div className="mt-4 text-sm bg-slate-50 rounded-xl p-3">
          <div className="text-xs text-slate-500 mb-1">
            Latest update · {fmtWhen(latest.created_at)}
          </div>
          <div className="text-slate-800 whitespace-pre-line">{latest.message}</div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 mt-4">
        <button onClick={() => setOpen((o) => !o)} className="text-sm text-blue-600 font-semibold">
          {open ? "Hide history" : `Show history (${events.length})`}
        </button>
        {!FINAL.includes(app.status) && !withdrawing && (
          <button onClick={() => setWithdrawing(true)} className="text-sm text-slate-500 hover:text-red-600 ml-auto">
            Withdraw application
          </button>
        )}
      </div>
      {withdrawing && (
        <div className="mt-3 border border-red-100 bg-red-50 rounded-xl p-4 space-y-3">
          <div className="text-sm text-red-900 font-semibold">Withdraw your application for {app.job_title}?</div>
          <textarea className={inputCls} rows={2} placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          <Alert>{error}</Alert>
          <div className="flex gap-2">
            <Button variant="danger" onClick={withdraw} disabled={busy}>
              {busy ? "Withdrawing…" : "Yes, withdraw"}
            </Button>
            <Button variant="ghost" onClick={() => setWithdrawing(false)} disabled={busy}>
              Keep it
            </Button>
          </div>
        </div>
      )}
      {open && (
        <ol className="mt-4 border-l-2 border-slate-200 ml-1.5 space-y-4">
          {events.map((e, i) => (
            <li key={i} className="pl-4 relative">
              <span className={`absolute -left-[7px] top-1 w-3 h-3 rounded-full border-2 border-white ${i === 0 ? "bg-blue-500" : "bg-slate-300"}`} />
              <div className="text-sm font-semibold text-slate-800">{e.kind === "message" ? `✉ ${e.title}` : e.title}</div>
              <div className="text-xs text-slate-400">
                {fmtWhen(e.created_at)} · {e.actor === "candidate" ? "You" : "IVIS LABS"}
              </div>
              {e.message && <div className="text-sm text-slate-700 mt-1 whitespace-pre-line">{e.message}</div>}
              {e.schedule && (
                <div className="text-xs text-slate-600 mt-1">
                  📅 {fmtDate(e.schedule.date)} {e.schedule.time && fmtTime(e.schedule.time)} {e.schedule.mode && `· ${e.schedule.mode}`}
                  {e.schedule.where && ` · ${e.schedule.where}`}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Profile({ session, onSaved }) {
  const c = session.me.candidate;
  const [f, setF] = useState(() => Object.fromEntries(Object.keys(EMPTY_PROFILE).map((k) => [k, c[k] || ""])));
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/api/careers/me", { method: "PUT", token: session.token, body: f });
      await session.refresh();
      setMsg("Profile saved.");
      onSaved && onSaved("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <ResumeCard session={session} />
      <Card title="My details">
        <form onSubmit={save} className="space-y-4">
          <Field label="Email (sign-in)">
            <input className={inputCls} value={c.email} disabled />
          </Field>
          <ProfileFields f={f} set={set} />
          <Alert>{error}</Alert>
          {msg && <Alert kind="success">{msg}</Alert>}
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
          <p className="text-xs text-slate-400">Changes apply to future applications. The hiring team sees your latest details.</p>
        </form>
      </Card>
      <PasswordCard session={session} />
    </div>
  );
}

function ResumeCard({ session }) {
  const c = session.me.candidate;
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const upload = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    setError("");
    setMsg("");
    if (f.type !== "application/pdf") return setError("Please choose a PDF file.");
    if (f.size > 2 * 1024 * 1024) return setError("Resume must be under 2 MB.");
    setBusy(true);
    try {
      await api("/api/careers/me/resume", { method: "POST", token: session.token, body: { file: await fileToDataUrl(f), name: f.name } });
      await session.refresh();
      setMsg("Resume uploaded.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Resume">
      <div className="space-y-3">
        {c.has_resume ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-slate-700">📄 {c.resume_name}</span>
            <span className="text-xs text-slate-400">Updated {fmtWhen(c.resume_updated_at)}</span>
            <button className="text-blue-600 font-semibold" onClick={() => openAuthPdf(`${API}/api/careers/me/resume`, session.token)}>
              View
            </button>
          </div>
        ) : (
          <div className="text-sm text-slate-500">No resume uploaded yet. A resume is needed to apply.</div>
        )}
        <Button variant="light" onClick={() => ref.current.click()} disabled={busy}>
          {busy ? "Uploading…" : c.has_resume ? "Replace resume" : "⬆ Upload resume"}
        </Button>
        <input ref={ref} type="file" accept="application/pdf" className="hidden" onChange={upload} />
        <div className="text-xs text-slate-400">PDF only, up to 2 MB. Applications you've already sent keep the resume they were sent with.</div>
        <Alert>{error}</Alert>
        {msg && <Alert kind="success">{msg}</Alert>}
      </div>
    </Card>
  );
}

function PasswordCard({ session }) {
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const save = async (e) => {
    e.preventDefault();
    setError("");
    setMsg("");
    if (pw.length < 8) return setError("New password must be at least 8 characters.");
    setBusy(true);
    try {
      const r = await api("/api/careers/me/password", { method: "POST", token: session.token, body: { current: cur, password: pw } });
      session.setToken(r.token);
      setCur("");
      setPw("");
      setMsg("Password changed. Other devices have been signed out.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Change password">
      <form onSubmit={save} className="grid sm:grid-cols-2 gap-4">
        <Field label="Current password">
          <input className={inputCls} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
        </Field>
        <Field label="New password">
          <input className={inputCls} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        </Field>
        <div className="sm:col-span-2 space-y-2">
          <Alert>{error}</Alert>
          {msg && <Alert kind="success">{msg}</Alert>}
          <Button type="submit" variant="light" disabled={busy}>
            {busy ? "Saving…" : "Change password"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
