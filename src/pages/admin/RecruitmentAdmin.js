import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api, API, openAuthPdf } from "../../services/campusApi";
import { Alert, Button, Card, Field, Select, inputCls } from "../interns/ui";
import {
  ADMIN_STAGES,
  CAMPUS_DEGREES,
  EMPLOYMENT_TYPES,
  SCHEDULED,
  SCHEDULE_MODES,
  STAGES,
  WORK_MODES,
  fmtDate,
  fmtTime,
  fmtWhen,
  stage,
  typeLabel,
} from "../../config/campusOptions";
import { StageBadge, TypeBadge } from "../campus/Openings";

/**
 * Admin → Hiring: post JDs (jobs / internships), review applications, move
 * candidates through stages (each change emails the candidate), message them,
 * and watch the outgoing email log.
 */
export default function RecruitmentAdmin({ token, onAuthError }) {
  const [view, setView] = useState("openings");
  const [jobFilter, setJobFilter] = useState("");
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
  const openApplications = (jobId) => {
    setJobFilter(String(jobId || ""));
    setView("applications");
    window.scrollTo(0, 0);
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-lg font-bold text-slate-900">Campus recruitment</h1>
        <div className="flex gap-1 bg-white rounded-lg p-1 border border-slate-200 overflow-x-auto max-w-full">
          {[
            ["openings", "Openings"],
            ["applications", "Applications"],
            ["candidates", "Candidates"],
            ["emails", "Emails"],
          ].map(([k, l]) => (
            <button
              key={k}
              onClick={() => setView(k)}
              className={`text-sm px-3 py-1 rounded-md whitespace-nowrap ${view === k ? "bg-slate-900 text-white font-semibold" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      {view === "openings" && <OpeningsView call={call} onApplications={openApplications} />}
      {view === "applications" && <ApplicationsView call={call} token={token} jobFilter={jobFilter} setJobFilter={setJobFilter} />}
      {view === "candidates" && <CandidatesView call={call} token={token} />}
      {view === "emails" && <EmailsView call={call} />}
    </div>
  );
}

const portalUrl = (code) => `${window.location.origin}/campus/jobs/${code}`;

/* ------------------------------------------------------------------ */
/* Openings                                                            */
/* ------------------------------------------------------------------ */

const JOB_STATUS_CLS = { draft: "bg-slate-200 text-slate-700", open: "bg-green-100 text-green-800", closed: "bg-red-100 text-red-700" };

function OpeningsView({ call, onApplications }) {
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null); // null | {} (new) | job
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  const load = useCallback(() => {
    call("/api/careers/admin/jobs")
      .then(setData)
      .catch((e) => setError(e.message));
  }, [call]);
  useEffect(load, [load]);

  const setStatus = async (j, status) => {
    setError("");
    try {
      await call(`/api/careers/admin/jobs/${j.id}`, { method: "PUT", body: { status } });
      load();
    } catch (e) {
      setError(e.message);
    }
  };
  const remove = async (j) => {
    if (!window.confirm(`Delete ${j.code} "${j.title}"? This cannot be undone.`)) return;
    try {
      await call(`/api/careers/admin/jobs/${j.id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setError(e.message);
    }
  };
  const copy = async (j) => {
    try {
      await navigator.clipboard.writeText(portalUrl(j.code));
      setCopied(j.code);
      setTimeout(() => setCopied(""), 2000);
    } catch (_) {
      window.prompt("Copy this link", portalUrl(j.code));
    }
  };

  if (editing)
    return (
      <JobForm
        call={call}
        job={editing}
        onDone={() => {
          setEditing(null);
          load();
        }}
      />
    );

  return (
    <div className="space-y-4">
      {data && !data.mail && (
        <Alert kind="info">Email is not configured on the server yet, so candidates won't receive verification links or updates. Add the SMTP settings and redeploy the Worker.</Alert>
      )}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-slate-500">
          Candidates see open positions at{" "}
          <a href="/campus" target="_blank" rel="noreferrer" className="text-blue-600 underline">
            {window.location.host}/campus
          </a>
        </p>
        <Button onClick={() => setEditing({})}>+ Post a JD</Button>
      </div>
      <Alert>{error}</Alert>
      {!data && !error && <div className="text-sm text-slate-500">Loading…</div>}
      {data && !data.jobs.length && (
        <Card>
          <div className="text-center text-sm text-slate-500 py-6">No openings yet. Post your first JD to start receiving applications.</div>
        </Card>
      )}
      <div className="space-y-3">
        {data &&
          data.jobs.map((j) => (
            <div key={j.id} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <TypeBadge type={j.type} />
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full capitalize ${JOB_STATUS_CLS[j.status]}`}>{j.status}</span>
                    {j.status === "open" && !j.accepting && <span className="text-xs text-red-600">Deadline passed</span>}
                    <span className="text-xs text-slate-400">{j.code}</span>
                  </div>
                  <div className="font-semibold text-slate-900 mt-1">{j.title}</div>
                  <div className="text-xs text-slate-500">
                    {[j.department, `${j.location} · ${j.work_mode}`, j.compensation, j.deadline ? `Apply by ${fmtDate(j.deadline)}` : "No deadline"]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <button onClick={() => onApplications(j.id)} className="text-right shrink-0">
                  <div className="text-2xl font-bold text-slate-900 leading-none">{j.applications}</div>
                  <div className="text-xs text-blue-600 font-semibold">applications →</div>
                </button>
              </div>
              {j.applications > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {STAGES.filter((s) => j.counts[s.key]).map((s) => (
                    <span key={s.key} className={`text-xs px-2 py-0.5 rounded-full ${s.cls}`}>
                      {s.label} {j.counts[s.key]}
                    </span>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-2 mt-3 text-sm">
                <Button variant="light" className="!py-1 !px-3" onClick={() => setEditing(j)}>
                  Edit
                </Button>
                {j.status !== "open" && (
                  <Button variant="light" className="!py-1 !px-3" onClick={() => setStatus(j, "open")}>
                    {j.status === "draft" ? "Publish" : "Reopen"}
                  </Button>
                )}
                {j.status === "open" && (
                  <Button variant="light" className="!py-1 !px-3" onClick={() => setStatus(j, "closed")}>
                    Close
                  </Button>
                )}
                {j.status !== "draft" && (
                  <Button variant="light" className="!py-1 !px-3" onClick={() => copy(j)}>
                    {copied === j.code ? "✔ Link copied" : "Copy link"}
                  </Button>
                )}
                {j.applications === 0 && (
                  <Button variant="ghost" className="!py-1 !px-3 text-red-600" onClick={() => remove(j)}>
                    Delete
                  </Button>
                )}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}

const JOB_BLANK = {
  type: "job", title: "", department: "", location: "Mysuru", work_mode: "On-site", employment_type: "Full-time", duration: "",
  openings: "", experience: "Freshers", compensation: "", eligible_degrees: "", eligible_years: "", min_cgpa: "", skills: "",
  description: "", responsibilities: "", requirements: "", selection_process: "", deadline: "", status: "open",
};

function JobForm({ call, job, onDone }) {
  const isNew = !job.id;
  const [f, setF] = useState(() => {
    const base = { ...JOB_BLANK };
    for (const k of Object.keys(base)) if (job[k] !== undefined && job[k] !== null) base[k] = String(job[k]);
    return base;
  });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const degrees = f.eligible_degrees ? f.eligible_degrees.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const toggleDegree = (d) => set("eligible_degrees", (degrees.includes(d) ? degrees.filter((x) => x !== d) : [...degrees, d]).join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const intern = f.type === "internship";

  const save = async (status) => {
    setError("");
    setBusy(true);
    try {
      const body = { ...f, status: status || f.status };
      if (isNew) await call("/api/careers/admin/jobs", { method: "POST", body });
      else await call(`/api/careers/admin/jobs/${job.id}`, { method: "PUT", body });
      onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const t = (k, props = {}) => <input className={inputCls} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} />;
  const ta = (k, rows, props = {}) => <textarea className={inputCls} rows={rows} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} />;

  return (
    <Card
      title={isNew ? "Post a JD" : `Edit ${job.code}`}
      actions={
        <button className="text-sm text-slate-500 hover:text-slate-800" onClick={onDone}>
          ✕ Cancel
        </button>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="space-y-5"
      >
        <div className="flex gap-2">
          {["job", "internship"].map((k) => (
            <button
              type="button"
              key={k}
              onClick={() => set("type", k)}
              className={`px-4 py-2 rounded-lg text-sm font-semibold border ${f.type === k ? "bg-blue-600 text-white border-blue-600" : "bg-white text-slate-700 border-slate-200"}`}
            >
              {typeLabel(k)}
            </button>
          ))}
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Field label="Title" required className="sm:col-span-2">{t("title", { required: true, placeholder: intern ? "e.g. Computer Vision Intern" : "e.g. Associate AI Engineer" })}</Field>
          <Field label="Department">{t("department", { placeholder: "e.g. R&D" })}</Field>
          <Field label="Location" required>{t("location", { required: true })}</Field>
          <Field label="Work mode" required>
            <Select value={f.work_mode} onChange={(v) => set("work_mode", v)} options={WORK_MODES} />
          </Field>
          {intern ? (
            <Field label="Duration">{t("duration", { placeholder: "e.g. 3 months" })}</Field>
          ) : (
            <Field label="Employment type">
              <Select value={f.employment_type} onChange={(v) => set("employment_type", v)} options={EMPLOYMENT_TYPES} />
            </Field>
          )}
          <Field label={intern ? "Stipend" : "Salary (CTC)"}>{t("compensation", { placeholder: intern ? "e.g. ₹10,000/month" : "e.g. ₹4–6 LPA" })}</Field>
          <Field label="Openings">{t("openings", { type: "number", min: 1 })}</Field>
          <Field label="Experience">{t("experience")}</Field>
          <Field label="Apply by" hint="Leave empty to keep it open until you close it">{t("deadline", { type: "date" })}</Field>
          <Field label="Graduating batch" hint="e.g. 2026, 2027 · empty = any">{t("eligible_years")}</Field>
          <Field label="Minimum CGPA / %">{t("min_cgpa", { placeholder: "e.g. 7.0 (shown to candidates)" })}</Field>
        </div>
        <div>
          <div className="text-xs font-semibold text-slate-500 mb-2 uppercase tracking-wide">Eligible degrees (none ticked = any degree)</div>
          <div className="flex flex-wrap gap-2">
            {CAMPUS_DEGREES.map((d) => (
              <label key={d} className={`text-sm px-3 py-1 rounded-full border cursor-pointer select-none ${degrees.includes(d) ? "bg-blue-50 border-blue-400 text-blue-800" : "border-slate-200 text-slate-600"}`}>
                <input type="checkbox" className="hidden" checked={degrees.includes(d)} onChange={() => toggleDegree(d)} />
                {d}
              </label>
            ))}
          </div>
        </div>
        <Field label="Job description" required>{ta("description", 6, { required: true, placeholder: "About the role, the team and what the candidate will work on" })}</Field>
        <div className="grid lg:grid-cols-2 gap-4">
          <Field label="Responsibilities">{ta("responsibilities", 5, { placeholder: "One per line" })}</Field>
          <Field label="Requirements">{ta("requirements", 5, { placeholder: "One per line" })}</Field>
          <Field label="Skills">{ta("skills", 2, { placeholder: "Python, OpenCV, PyTorch" })}</Field>
          <Field label="Selection process">{ta("selection_process", 2, { placeholder: "e.g. Online test → Technical interview → HR round" })}</Field>
        </div>
        <Alert>{error}</Alert>
        <div className="flex flex-wrap gap-2">
          {isNew ? (
            <>
              <Button type="button" disabled={busy} onClick={() => save("open")}>
                {busy ? "Saving…" : "Publish now"}
              </Button>
              <Button type="button" variant="light" disabled={busy} onClick={() => save("draft")}>
                Save as draft
              </Button>
            </>
          ) : (
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Applications                                                        */
/* ------------------------------------------------------------------ */

function StageForm({ onSubmit, count, current, busy }) {
  const [status, setStatus] = useState("");
  const [message, setMessage] = useState("");
  const [notify, setNotify] = useState(true);
  const [sch, setSch] = useState({ date: "", time: "", mode: "Online", where: "", notes: "" });
  const setS = (k, v) => setSch((x) => ({ ...x, [k]: v }));
  const scheduled = SCHEDULED.includes(status);
  const submit = async (e) => {
    e.preventDefault();
    const ok = await onSubmit({ status, message, notify, schedule: scheduled ? sch : null });
    if (ok) {
      setMessage("");
      setStatus("");
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label={count ? `Move ${count} selected to` : "Move to stage"}>
          <Select value={status} onChange={setStatus} options={ADMIN_STAGES.filter((s) => s.key !== current).map((s) => ({ value: s.key, label: s.long }))} placeholder="Choose a stage…" />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700 sm:mt-6">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          Email the candidate{count > 1 ? "s" : ""}
        </label>
      </div>
      {scheduled && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-fuchsia-50 rounded-xl p-3">
          <Field label="Date" required>
            <input type="date" className={inputCls} value={sch.date} onChange={(e) => setS("date", e.target.value)} required />
          </Field>
          <Field label="Time (IST)">
            <input type="time" className={inputCls} value={sch.time} onChange={(e) => setS("time", e.target.value)} />
          </Field>
          <Field label="Mode">
            <Select value={sch.mode} onChange={(v) => setS("mode", v)} options={SCHEDULE_MODES} />
          </Field>
          <Field label={sch.mode === "Online" ? "Meeting link" : sch.mode === "Phone" ? "Number / note" : "Venue"}>
            <input className={inputCls} value={sch.where} onChange={(e) => setS("where", e.target.value)} />
          </Field>
          <Field label="Instructions" className="sm:col-span-2 lg:col-span-4">
            <input className={inputCls} value={sch.notes} onChange={(e) => setS("notes", e.target.value)} placeholder="e.g. Carry college ID and a laptop" />
          </Field>
        </div>
      )}
      <Field label="Message to the candidate (optional, included in the email)">
        <textarea className={inputCls} rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
      </Field>
      <Button type="submit" disabled={busy || !status}>
        {busy ? "Updating…" : count ? `Update ${count} application${count > 1 ? "s" : ""}` : "Update stage"}
      </Button>
    </form>
  );
}

function ApplicationsView({ call, token, jobFilter, setJobFilter }) {
  const [jobs, setJobs] = useState([]);
  const [apps, setApps] = useState(null);
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(new Set());
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState("");
  const [bulkMsg, setBulkMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call("/api/careers/admin/jobs").then((r) => setJobs(r.jobs)).catch(() => {});
  }, [call]);
  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (jobFilter) p.set("job_id", jobFilter);
    if (status) p.set("status", status);
    call(`/api/careers/admin/applications?${p}`)
      .then((r) => setApps(r.applications))
      .catch((e) => setError(e.message));
  }, [call, jobFilter, status]);
  useEffect(() => {
    setApps(null);
    setSel(new Set());
    load();
  }, [load]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (apps || []).filter((a) => !t || [a.full_name, a.email, a.phone, a.college, a.code, a.branch, a.skills].some((v) => String(v || "").toLowerCase().includes(t)));
  }, [apps, q]);
  const selectable = shown.filter((a) => a.status !== "withdrawn");
  const allSel = selectable.length > 0 && selectable.every((a) => sel.has(a.id));
  const toggle = (id) => setSel((s) => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });

  const bulk = async (input) => {
    setBusy(true);
    setBulkMsg("");
    setError("");
    try {
      const r = await call("/api/careers/admin/applications/bulk-stage", { method: "POST", body: { ids: [...sel], ...input } });
      const bad = r.results.filter((x) => !x.ok);
      setBulkMsg(`${r.results.length - bad.length} moved to "${stage(input.status).long}"${input.notify ? " and emailed" : ""}.${bad.length ? ` ${bad.length} skipped: ${bad.map((b) => b.error).join("; ")}` : ""}`);
      setSel(new Set(bad.map((b) => b.id)));
      load();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const exportXlsx = async () => {
    const XLSX = await import("xlsx");
    const rows = shown.map((a) => ({
      "Application ID": a.code, "Opening ID": a.job_code, Opening: a.job_title, Type: typeLabel(a.job_type), Stage: stage(a.status).long,
      "Applied on": fmtDate(a.created_at), Name: a.full_name, Email: a.email, Phone: a.phone, College: a.college, University: a.university || "",
      Degree: a.degree, Branch: a.branch, "Graduation year": a.graduation_year, "CGPA / %": a.cgpa || "", City: a.city || "", Skills: a.skills || "",
      LinkedIn: a.linkedin || "", Portfolio: a.portfolio || "", "Cover note": a.cover_note || "", "Internal note": a.admin_note || "",
      "Scheduled": a.schedule ? `${fmtDate(a.schedule.date)} ${fmtTime(a.schedule.time)} ${a.schedule.mode || ""}`.trim() : "",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Applications");
    const job = jobs.find((j) => String(j.id) === jobFilter);
    XLSX.writeFile(wb, `ivislabs-applications-${job ? job.code : "all"}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (openId)
    return <ApplicationDetail call={call} token={token} id={openId} onBack={() => {
          setOpenId(null);
          load();
        }} onOpen={setOpenId} />;

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-3 gap-2">
        <select className={inputCls} value={jobFilter} onChange={(e) => setJobFilter(e.target.value)}>
          <option value="">All openings</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.code} · {j.title}
            </option>
          ))}
        </select>
        <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All stages</option>
          {STAGES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.long}
            </option>
          ))}
        </select>
        <input className={inputCls} placeholder="Search name, college, email, ID…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Alert>{error}</Alert>
      {bulkMsg && <Alert kind="success">{bulkMsg}</Alert>}
      {sel.size > 0 && (
        <Card title={`Bulk update · ${sel.size} selected`} className="border-blue-200">
          <StageForm onSubmit={bulk} count={sel.size} busy={busy} />
        </Card>
      )}
      <div className="flex items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2 text-slate-600">
          <input type="checkbox" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(selectable.map((a) => a.id)))} disabled={!selectable.length} />
          Select all ({shown.length} shown)
        </label>
        <Button variant="light" className="!py-1 !px-3" onClick={exportXlsx} disabled={!shown.length}>
          ⬇ Excel
        </Button>
      </div>
      {!apps && !error && <div className="text-sm text-slate-500">Loading…</div>}
      {apps && !shown.length && <Card><div className="text-center text-sm text-slate-500 py-6">No applications here yet.</div></Card>}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm divide-y divide-slate-100">
        {shown.map((a) => (
          <div key={a.id} className={`flex items-start gap-3 p-3 sm:p-4 ${sel.has(a.id) ? "bg-blue-50/60" : ""}`}>
            <input type="checkbox" className="mt-1.5" checked={sel.has(a.id)} disabled={a.status === "withdrawn"} onChange={() => toggle(a.id)} aria-label={`Select ${a.full_name}`} />
            <button className="flex-1 min-w-0 text-left" onClick={() => setOpenId(a.id)}>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-slate-900">{a.full_name}</span>
                <StageBadge status={a.status} />
                <span className="text-xs text-slate-400">{a.code}</span>
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                {a.degree} {a.branch} · {a.graduation_year} · {a.college}
                {a.cgpa ? ` · ${a.cgpa}` : ""}
              </div>
              <div className="text-xs text-slate-400 mt-0.5 truncate">
                {jobFilter ? "" : `${a.job_title} · `}Applied {fmtDate(a.created_at)}
                {a.schedule && SCHEDULED.includes(a.status) ? ` · 📅 ${fmtDate(a.schedule.date)} ${fmtTime(a.schedule.time)}` : ""}
              </div>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

const EMAIL_CLS = { sent: "text-green-700", queued: "text-amber-700", sending: "text-amber-700", failed: "text-red-600" };

function ApplicationDetail({ call, token, id, onBack, onOpen }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteMsg, setNoteMsg] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const load = useCallback(() => {
    call(`/api/careers/admin/applications/${id}`)
      .then((r) => {
        setD(r);
        setNote(r.application.admin_note || "");
      })
      .catch((e) => setError(e.message));
  }, [call, id]);
  useEffect(load, [load]);
  // Refresh once shortly after an action so the email status (queued → sent) shows.
  const reloadSoon = () => {
    load();
    setTimeout(load, 4000);
  };

  if (!d)
    return (
      <div className="space-y-3">
        <button onClick={onBack} className="text-sm text-blue-600">← Applications</button>
        {error ? <Alert>{error}</Alert> : <div className="text-sm text-slate-500">Loading…</div>}
      </div>
    );
  const a = d.application;

  const move = async (input) => {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await call(`/api/careers/admin/applications/${id}/stage`, { method: "POST", body: input });
      setMsg(`Moved to "${stage(input.status).long}"${input.notify ? `. Email sent to ${a.email}.` : " (no email)."}`);
      reloadSoon();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await call(`/api/careers/admin/applications/${id}/message`, { method: "POST", body: { subject, message: body } });
      setSubject("");
      setBody("");
      setMsg(`Message emailed to ${a.email}.`);
      reloadSoon();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const saveNote = async () => {
    try {
      await call(`/api/careers/admin/applications/${id}/note`, { method: "PUT", body: { admin_note: note } });
      setNoteMsg("Saved");
      setTimeout(() => setNoteMsg(""), 2000);
    } catch (e) {
      setError(e.message);
    }
  };

  const info = [
    ["Email", a.email],
    ["Phone", a.phone],
    ["College", a.college],
    ["University", a.university],
    ["Degree", `${a.degree} · ${a.branch}`],
    ["Graduating", a.graduation_year],
    ["CGPA / %", a.cgpa],
    ["City", a.city],
    ["Skills", a.skills],
  ].filter(([, v]) => v);

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm text-blue-600">
        ← Applications
      </button>
      <div className="grid lg:grid-cols-5 gap-4 items-start">
        <div className="lg:col-span-2 space-y-4">
          <Card>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-lg font-bold text-slate-900">{a.full_name}</div>
                <div className="text-xs text-slate-500">
                  {a.code} · {a.job_code} {a.job_title}
                </div>
              </div>
              <StageBadge status={a.status} />
            </div>
            <dl className="mt-4 space-y-2 text-sm">
              {info.map(([k, v]) => (
                <div key={k} className="grid grid-cols-3 gap-2">
                  <dt className="text-slate-400 text-xs uppercase tracking-wide pt-0.5">{k}</dt>
                  <dd className="col-span-2 text-slate-800 break-words">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap gap-2 mt-4">
              {a.has_resume && (
                <Button variant="light" className="!py-1 !px-3" onClick={() => openAuthPdf(`${API}/api/careers/admin/applications/${id}/resume`, token)}>
                  📄 Resume
                </Button>
              )}
              {a.linkedin && (
                <a className="text-sm px-3 py-1 rounded-lg border border-slate-300 text-slate-700" href={a.linkedin} target="_blank" rel="noreferrer">
                  LinkedIn
                </a>
              )}
              {a.portfolio && (
                <a className="text-sm px-3 py-1 rounded-lg border border-slate-300 text-slate-700" href={a.portfolio} target="_blank" rel="noreferrer">
                  Portfolio
                </a>
              )}
            </div>
            {a.cover_note && (
              <div className="mt-4 text-sm bg-slate-50 rounded-xl p-3">
                <div className="text-xs text-slate-500 mb-1">Cover note</div>
                <div className="whitespace-pre-line text-slate-800">{a.cover_note}</div>
              </div>
            )}
            {d.others.length > 0 && (
              <div className="mt-4 text-sm">
                <div className="text-xs text-slate-500 mb-1">Other applications</div>
                {d.others.map((o) => (
                  <button key={o.id} onClick={() => onOpen(o.id)} className="flex items-center gap-2 text-left text-blue-700 hover:underline">
                    {o.job_title} <StageBadge status={o.status} />
                  </button>
                ))}
              </div>
            )}
          </Card>
          <Card title="Internal note" actions={noteMsg && <span className="text-xs text-green-700">{noteMsg}</span>}>
            <textarea className={inputCls} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Only visible to admins" />
            <Button variant="light" className="mt-2 !py-1 !px-3" onClick={saveNote}>
              Save note
            </Button>
          </Card>
        </div>
        <div className="lg:col-span-3 space-y-4">
          <Alert>{error}</Alert>
          {msg && <Alert kind="success">{msg}</Alert>}
          {a.status === "withdrawn" ? (
            <Alert kind="info">The candidate withdrew this application.</Alert>
          ) : (
            <Card title="Update stage">
              <StageForm onSubmit={move} current={a.status} busy={busy} />
            </Card>
          )}
          <Card title="Send a message">
            <form onSubmit={send} className="space-y-3">
              <input className={inputCls} placeholder="Subject (optional)" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} />
              <textarea className={inputCls} rows={3} placeholder={`Message to ${a.full_name}`} value={body} onChange={(e) => setBody(e.target.value)} required />
              <Button type="submit" variant="light" disabled={busy || !body.trim()}>
                ✉ Email candidate
              </Button>
            </form>
          </Card>
          <Card title="Timeline">
            <ol className="border-l-2 border-slate-200 ml-1.5 space-y-4">
              {[...d.events].reverse().map((e) => (
                <li key={e.id} className="pl-4 relative">
                  <span className="absolute -left-[7px] top-1 w-3 h-3 rounded-full bg-slate-300 border-2 border-white" />
                  <div className="text-sm font-semibold text-slate-800">{e.kind === "message" ? `✉ ${e.title}` : e.title}</div>
                  <div className="text-xs text-slate-400">
                    {fmtWhen(e.created_at)} · {e.actor === "candidate" ? "Candidate" : e.actor.replace(/^admin:/, "")}
                    {e.email_id ? (
                      <span className={`ml-2 font-semibold ${EMAIL_CLS[e.email_status] || ""}`} title={e.email_error || ""}>
                        · email {e.email_status}
                      </span>
                    ) : (
                      e.actor !== "candidate" && <span className="ml-2">· no email</span>
                    )}
                  </div>
                  {e.message && <div className="text-sm text-slate-700 mt-1 whitespace-pre-line">{e.message}</div>}
                  {e.schedule && (
                    <div className="text-xs text-slate-600 mt-1">
                      📅 {fmtDate(e.schedule.date)} {fmtTime(e.schedule.time)} · {e.schedule.mode} {e.schedule.where && `· ${e.schedule.where}`}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Candidates                                                          */
/* ------------------------------------------------------------------ */

function CandidatesView({ call, token }) {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState("all");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const load = useCallback(() => {
    call("/api/careers/admin/candidates")
      .then((r) => setRows(r.candidates))
      .catch((e) => setError(e.message));
  }, [call]);
  useEffect(load, [load]);
  const act = async (c, what) => {
    setError("");
    setMsg("");
    try {
      await call(`/api/careers/admin/candidates/${c.id}/${what}`, { method: "POST" });
      setMsg(what === "verify" ? `${c.email} marked as verified. They can sign in now.` : `New verification link sent to ${c.email}.`);
      load();
    } catch (e) {
      setError(e.message);
    }
  };
  const shown = (rows || []).filter((c) => {
    const t = q.trim().toLowerCase();
    if (only === "unverified" && c.verified) return false;
    return !t || [c.full_name, c.email, c.phone, c.college, c.branch].some((v) => String(v || "").toLowerCase().includes(t));
  });
  const unverified = (rows || []).filter((c) => !c.verified).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row gap-2">
        <input className={inputCls} placeholder="Search name, email, phone, college…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={`${inputCls} sm:max-w-[220px]`} value={only} onChange={(e) => setOnly(e.target.value)}>
          <option value="all">All candidates ({rows ? rows.length : 0})</option>
          <option value="unverified">Email not verified ({unverified})</option>
        </select>
      </div>
      <Alert>{error}</Alert>
      {msg && <Alert kind="success">{msg}</Alert>}
      {!rows && !error && <div className="text-sm text-slate-500">Loading…</div>}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm divide-y divide-slate-100">
        {shown.map((c) => (
          <div key={c.id} className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-slate-900">{c.full_name}</span>
                {c.verified ? (
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-800">Verified</span>
                ) : (
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Email not verified</span>
                )}
                <span className="text-xs text-slate-400">{c.applications} application{c.applications === 1 ? "" : "s"}</span>
              </div>
              <div className="text-xs text-slate-500 truncate">
                {c.email} · {c.phone}
              </div>
              <div className="text-xs text-slate-400 truncate">
                {c.degree} {c.branch} · {c.graduation_year} · {c.college} · Registered {fmtDate(c.created_at)}
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {c.has_resume && (
                <Button variant="light" className="!py-1 !px-3" onClick={() => openAuthPdf(`${API}/api/careers/admin/candidates/${c.id}/resume`, token)}>
                  📄 Resume
                </Button>
              )}
              {!c.verified && (
                <>
                  <Button variant="light" className="!py-1 !px-3" onClick={() => act(c, "resend-verification")}>
                    Resend link
                  </Button>
                  <Button variant="ghost" className="!py-1 !px-3" onClick={() => window.confirm(`Mark ${c.email} as verified without the email link?`) && act(c, "verify")}>
                    Mark verified
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
        {rows && !shown.length && <div className="p-6 text-center text-sm text-slate-500">No candidates found.</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Email log                                                           */
/* ------------------------------------------------------------------ */

const KIND_LABEL = (k) =>
  !k ? "" : k.startsWith("stage:") ? `Stage: ${stage(k.slice(6)).long}` : { verify: "Verification", reset: "Password reset", password: "Password changed", message: "Message", test: "Test", "hr:new_application": "HR alert: new application", "hr:withdrawn": "HR alert: withdrawn" }[k] || k;

function EmailsView({ call }) {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [preview, setPreview] = useState(null);

  const load = useCallback(() => {
    call(`/api/careers/admin/emails${status ? `?status=${status}` : ""}`)
      .then((r) => {
        setData(r);
        setTestTo((t) => t || r.from || "");
      })
      .catch((e) => setError(e.message));
  }, [call, status]);
  useEffect(load, [load]);

  const retry = async (ids) => {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const r = await call("/api/careers/admin/emails/retry", { method: "POST", body: ids ? { ids } : {} });
      setMsg(`Sent ${r.sent}${r.failed ? `, ${r.failed} still failing${r.error ? ` (${r.error})` : ""}` : ""}.`);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const test = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await call("/api/careers/admin/emails/test", { method: "POST", body: { to: testTo } });
      setMsg(`Test email sent to ${testTo}. Check that inbox (and Spam).`);
    } catch (err) {
      setError(`Test email failed: ${err.message}`);
    } finally {
      setBusy(false);
      load();
    }
  };
  const open = async (id) => {
    try {
      setPreview((await call(`/api/careers/admin/emails/${id}`)).email);
    } catch (e) {
      setError(e.message);
    }
  };

  const counts = data ? data.counts : {};
  const pendingCount = (counts.failed || 0) + (counts.queued || 0);
  return (
    <div className="space-y-4">
      {data && !data.mail && <Alert kind="info">Email is not configured on the server: add the SMTP settings to the Worker and redeploy.</Alert>}
      <div className="grid sm:grid-cols-2 gap-4">
        <Card title="Sending">
          <div className="text-sm text-slate-600 space-y-1">
            <div>
              From: <strong>{data?.from || "not configured"}</strong>
            </div>
            <div>
              New-application alerts go to: <strong>{data?.hr || "—"}</strong>
            </div>
            <div className="flex flex-wrap gap-3 pt-2 text-xs">
              {["sent", "queued", "sending", "failed"].map((k) => (
                <span key={k} className={EMAIL_CLS[k]}>
                  {k}: <strong>{counts[k] || 0}</strong>
                </span>
              ))}
            </div>
            {pendingCount > 0 && (
              <Button variant="light" className="!py-1 !px-3 mt-2" onClick={() => retry(null)} disabled={busy}>
                ↻ Send queued & retry failed ({pendingCount})
              </Button>
            )}
          </div>
        </Card>
        <Card title="Send a test email">
          <form onSubmit={test} className="flex flex-col sm:flex-row gap-2">
            <input className={inputCls} type="email" required value={testTo} onChange={(e) => setTestTo(e.target.value)} />
            <Button type="submit" disabled={busy || !data?.mail} className="shrink-0">
              Send test
            </Button>
          </form>
        </Card>
      </div>
      <Alert>{error}</Alert>
      {msg && <Alert kind="success">{msg}</Alert>}
      {preview && (
        <Card
          title={preview.subject}
          actions={
            <button className="text-sm text-slate-500" onClick={() => setPreview(null)}>
              ✕ Close
            </button>
          }
        >
          <div className="text-xs text-slate-500 mb-2">
            To {preview.to_email} · {fmtWhen(preview.created_at)} · {preview.status}
          </div>
          <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="w-full h-[520px] border border-slate-200 rounded-lg bg-white" />
        </Card>
      )}
      <div className="flex items-center gap-2">
        <select className={`${inputCls} max-w-[200px]`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All emails</option>
          <option value="sent">Sent</option>
          <option value="queued">Queued</option>
          <option value="failed">Failed</option>
        </select>
        <span className="text-xs text-slate-400">Latest 500</span>
      </div>
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm divide-y divide-slate-100">
        {data &&
          data.emails.map((m) => (
            <div key={m.id} className="p-3 flex items-start gap-3">
              <button className="flex-1 min-w-0 text-left" onClick={() => open(m.id)}>
                <div className="text-sm font-medium text-slate-900 truncate">{m.subject}</div>
                <div className="text-xs text-slate-500 truncate">
                  {m.to_email} · {KIND_LABEL(m.kind)} · {fmtWhen(m.created_at)}
                </div>
                {m.error && m.status !== "sent" && <div className="text-xs text-red-600 truncate">{m.error}</div>}
              </button>
              <div className="text-right shrink-0">
                <div className={`text-xs font-semibold capitalize ${EMAIL_CLS[m.status] || ""}`}>{m.status}</div>
                {m.status === "failed" && (
                  <button className="text-xs text-blue-600" onClick={() => retry([m.id])} disabled={busy}>
                    Retry
                  </button>
                )}
              </div>
            </div>
          ))}
        {data && !data.emails.length && <div className="p-6 text-center text-sm text-slate-500">No emails yet.</div>}
      </div>
    </div>
  );
}

