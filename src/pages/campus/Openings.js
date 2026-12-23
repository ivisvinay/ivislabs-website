import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, fileToDataUrl } from "../../services/campusApi";
import { Alert, Button, inputCls } from "../interns/ui";
import { fmtDate, stage, typeLabel } from "../../config/campusOptions";

const TYPE_CLS = { job: "bg-blue-100 text-blue-800", internship: "bg-teal-100 text-teal-800" };

export function TypeBadge({ type }) {
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${TYPE_CLS[type] || ""}`}>{typeLabel(type)}</span>;
}

export function StageBadge({ status }) {
  const s = stage(status);
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${s.cls}`}>{s.label}</span>;
}

const appliedMap = (me) => Object.fromEntries((me?.applications || []).map((a) => [a.job_code, a]));

export function Openings({ session }) {
  const [jobs, setJobs] = useState(null);
  const [error, setError] = useState("");
  const [type, setType] = useState("all");
  const [q, setQ] = useState("");

  useEffect(() => {
    api("/api/careers/jobs")
      .then((r) => setJobs(r.jobs))
      .catch((e) => setError(e.message));
  }, []);

  const applied = appliedMap(session.me);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (jobs || []).filter(
      (j) =>
        (type === "all" || j.type === type) &&
        (!t || [j.title, j.department, j.location, j.skills, j.code].some((v) => String(v || "").toLowerCase().includes(t)))
    );
  }, [jobs, type, q]);

  return (
    <div className="space-y-5">
      <div className="bg-gradient-to-br from-[#0b1f3a] to-[#0f3b5f] rounded-2xl p-6 sm:p-8 text-white">
        <h1 className="text-2xl sm:text-3xl font-bold">Start your career at IVIS LABS</h1>
        <p className="text-slate-200 mt-2 max-w-2xl text-sm sm:text-base">
          Jobs and internships with our Mysuru team, from AI and computer vision to marketing and operations. Register once, apply to any
          opening, and get an email at every step of the process.
        </p>
        {!session.token && (
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/careers/register" className="bg-teal-500 hover:bg-teal-400 text-white font-semibold text-sm px-4 py-2 rounded-lg">
              Create your profile
            </Link>
            <Link to="/careers/login" className="bg-white/10 hover:bg-white/20 text-white font-semibold text-sm px-4 py-2 rounded-lg">
              Sign in
            </Link>
          </div>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
        <div className="flex gap-1 bg-white rounded-lg p-1 border border-slate-200 self-start">
          {[
            ["all", "All"],
            ["job", "Jobs"],
            ["internship", "Internships"],
          ].map(([k, l]) => (
            <button
              key={k}
              onClick={() => setType(k)}
              className={`text-sm px-3 py-1 rounded-md ${type === k ? "bg-slate-900 text-white font-semibold" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {l}
            </button>
          ))}
        </div>
        <input className={`${inputCls} sm:max-w-xs sm:ml-auto`} placeholder="Search title, skill, location…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <Alert>{error}</Alert>
      {!jobs && !error && <div className="text-sm text-slate-500">Loading openings…</div>}
      {jobs && shown.length === 0 && (
        <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center text-slate-500 text-sm">
          {jobs.length ? "No openings match your search." : "There are no open positions right now. Please check back soon."}
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-4">
        {shown.map((j) => (
          <Link
            key={j.id}
            to={`/careers/jobs/${j.code}`}
            className="block bg-white rounded-2xl border border-slate-100 shadow-sm hover:shadow-md hover:border-blue-200 transition p-5"
          >
            <div className="flex items-center gap-2 flex-wrap">
              <TypeBadge type={j.type} />
              <span className="text-xs text-slate-400">{j.code}</span>
              {applied[j.code] && (
                <span className="ml-auto">
                  <StageBadge status={applied[j.code].status} />
                </span>
              )}
            </div>
            <h2 className="font-semibold text-slate-900 text-lg mt-2">{j.title}</h2>
            <div className="text-sm text-slate-500 mt-1">
              {[j.department, `${j.location} · ${j.work_mode}`, j.type === "internship" ? j.duration : j.employment_type].filter(Boolean).join(" · ")}
            </div>
            {j.compensation && <div className="text-sm text-slate-700 mt-2 font-medium">{j.compensation}</div>}
            <div className="text-xs text-slate-400 mt-3">{j.deadline ? `Apply by ${fmtDate(j.deadline)}` : "Open until filled"}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}

function Section({ title, children }) {
  if (!children) return null;
  return (
    <section className="mt-6">
      <h3 className="font-semibold text-slate-900 mb-2">{title}</h3>
      <div className="text-sm text-slate-700 whitespace-pre-line leading-relaxed">{children}</div>
    </section>
  );
}

export function JobDetail({ session }) {
  const { code } = useParams();
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setJob(null);
    api(`/api/careers/jobs/${encodeURIComponent(code)}`)
      .then((r) => setJob(r.job))
      .catch((e) => setError(e.message));
  }, [code]);

  if (error)
    return (
      <div className="space-y-4">
        <Alert>{error}</Alert>
        <Link to="/careers" className="text-sm text-blue-600 hover:underline">
          ← All openings
        </Link>
      </div>
    );
  if (!job) return <div className="text-sm text-slate-500">Loading…</div>;

  const facts = [
    ["Type", typeLabel(job.type)],
    ["Location", `${job.location} (${job.work_mode})`],
    [job.type === "internship" ? "Duration" : "Employment", job.type === "internship" ? job.duration : job.employment_type],
    [job.type === "internship" ? "Stipend" : "Salary", job.compensation],
    ["Openings", job.openings],
    ["Experience", job.experience],
    ["Eligible degrees", job.eligible_degrees],
    ["Graduating batch", job.eligible_years],
    ["Minimum CGPA", job.min_cgpa],
    ["Apply by", job.deadline ? fmtDate(job.deadline) : ""],
  ].filter(([, v]) => v);

  return (
    <div className="space-y-4">
      <Link to="/careers" className="text-sm text-blue-600 hover:underline">
        ← All openings
      </Link>
      <div className="grid lg:grid-cols-3 gap-5 items-start">
        <article className="lg:col-span-2 bg-white rounded-2xl border border-slate-100 shadow-sm p-5 sm:p-7">
          <div className="flex items-center gap-2 flex-wrap">
            <TypeBadge type={job.type} />
            <span className="text-xs text-slate-400">Opening ID {job.code}</span>
            {!job.accepting && <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">Closed</span>}
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-2">{job.title}</h1>
          {job.department && <div className="text-slate-500 text-sm mt-1">{job.department}</div>}
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 mt-5 text-sm">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-slate-400 uppercase tracking-wide">{k}</dt>
                <dd className="text-slate-800 font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          <Section title="About the role">{job.description}</Section>
          <Section title="Responsibilities">{job.responsibilities}</Section>
          <Section title="Requirements">{job.requirements}</Section>
          <Section title="Skills">{job.skills}</Section>
          <Section title="Selection process">{job.selection_process}</Section>
        </article>
        <ApplyPanel job={job} session={session} />
      </div>
    </div>
  );
}

function eligibilityProblem(job, c) {
  if (!c) return null;
  if (job.eligible_degrees && !job.eligible_degrees.split(",").map((s) => s.trim()).includes(c.degree))
    return `This opening is for ${job.eligible_degrees} students. Your profile says ${c.degree}.`;
  if (job.eligible_years && !job.eligible_years.split(/[\s,]+/).includes(String(c.graduation_year)))
    return `This opening is for the ${job.eligible_years} graduating batch. Your profile says ${c.graduation_year}.`;
  return null;
}

function ApplyPanel({ job, session }) {
  const navigate = useNavigate();
  const { token, me, refresh } = session;
  const [cover, setCover] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [upMsg, setUpMsg] = useState("");
  const fileRef = useRef(null);

  const box = (children) => <aside className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-3 lg:sticky lg:top-20">{children}</aside>;

  if (!token)
    return box(
      <>
        <h2 className="font-semibold text-slate-900">Apply for this {job.type === "internship" ? "internship" : "job"}</h2>
        <p className="text-sm text-slate-600">Sign in or create your free profile to apply. It takes two minutes, and we email you at every step.</p>
        <Button className="w-full" onClick={() => navigate("/careers/login", { state: { from: `/careers/jobs/${job.code}` } })}>
          Sign in to apply
        </Button>
        <Button variant="light" className="w-full" onClick={() => navigate("/careers/register", { state: { from: `/careers/jobs/${job.code}` } })}>
          Create a profile
        </Button>
      </>
    );
  if (!me) return box(<div className="text-sm text-slate-500">Loading your profile…</div>);

  const existing = me.applications.find((a) => a.job_code === job.code);
  if (existing)
    return box(
      <>
        <h2 className="font-semibold text-slate-900">You have applied</h2>
        <div className="flex items-center gap-2 text-sm">
          <StageBadge status={existing.status} />
          <span className="text-slate-500">{existing.code}</span>
        </div>
        <p className="text-sm text-slate-600">Applied on {fmtDate(existing.created_at)}. We'll email you when anything changes.</p>
        <Link to="/careers/me" className="block text-center text-sm font-semibold text-blue-600 hover:underline">
          Track my application →
        </Link>
      </>
    );
  if (!job.accepting) return box(<p className="text-sm text-slate-600">Applications for this opening are closed.</p>);

  const c = me.candidate;
  const problem = eligibilityProblem(job, c);

  const upload = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    setError("");
    if (f.type !== "application/pdf") return setError("Please choose a PDF file.");
    if (f.size > 2 * 1024 * 1024) return setError("Resume must be under 2 MB.");
    setBusy(true);
    try {
      await api("/api/careers/me/resume", { method: "POST", token, body: { file: await fileToDataUrl(f), name: f.name } });
      await refresh();
      setUpMsg("Resume uploaded.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setError("");
    setBusy(true);
    try {
      const r = await api(`/api/careers/jobs/${job.code}/apply`, { method: "POST", token, body: { cover_note: cover } });
      await refresh();
      navigate("/careers/me", {
        state: { notice: `Application ${r.application.code} submitted for ${job.title}. A confirmation has been emailed to ${c.email}.` },
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return box(
    <>
      <h2 className="font-semibold text-slate-900">Apply for this {job.type === "internship" ? "internship" : "job"}</h2>
      {problem ? (
        <Alert kind="info">
          {problem} If your details are wrong, <Link to="/careers/me" state={{ tab: "profile" }} className="underline font-semibold">update your profile</Link>.
        </Alert>
      ) : (
        <>
          <div className="text-sm">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Resume (PDF)</div>
            {c.has_resume ? (
              <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                <span className="truncate text-slate-700">📄 {c.resume_name}</span>
                <button onClick={() => fileRef.current.click()} className="text-blue-600 text-xs font-semibold shrink-0" disabled={busy}>
                  Replace
                </button>
              </div>
            ) : (
              <Button variant="light" className="w-full" onClick={() => fileRef.current.click()} disabled={busy}>
                ⬆ Upload resume (PDF, max 2 MB)
              </Button>
            )}
            <input ref={fileRef} type="file" accept="application/pdf" className="hidden" onChange={upload} />
            {upMsg && <div className="text-xs text-green-700 mt-1">{upMsg}</div>}
          </div>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-500 mb-1 uppercase tracking-wide">Why are you a good fit? (optional)</span>
            <textarea className={inputCls} rows={4} maxLength={3000} value={cover} onChange={(e) => setCover(e.target.value)} placeholder="A few lines about your interest, projects or skills" />
          </label>
          <Alert>{error}</Alert>
          <Button className="w-full" onClick={apply} disabled={busy || !c.has_resume}>
            {busy ? "Please wait…" : "Submit application"}
          </Button>
          <p className="text-xs text-slate-400">
            Applying as {c.full_name} ({c.email}). Your profile details are shared with the hiring team.
          </p>
        </>
      )}
    </>
  );
}
