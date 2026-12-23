import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../services/campusApi";
import { Alert, Button, Field, Select, inputCls } from "../interns/ui";
import { CAMPUS_DEGREES, graduationYears } from "../../config/campusOptions";

function AuthCard({ title, subtitle, children, wide }) {
  return (
    <div className={`mx-auto ${wide ? "max-w-3xl" : "max-w-md"} bg-white rounded-2xl shadow-sm border border-slate-100 p-6 sm:p-8`}>
      <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{title}</h1>
      {subtitle && <p className="text-sm text-slate-500 mt-1">{subtitle}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

/** Button that sends a verification link, then counts down before allowing another. */
function ResendVerification({ email }) {
  const [wait, setWait] = useState(0);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearInterval(timer.current), []);
  const start = () => {
    setWait(60);
    clearInterval(timer.current);
    timer.current = setInterval(
      () =>
        setWait((w) => {
          if (w > 1) return w - 1;
          clearInterval(timer.current);
          return 0;
        }),
      1000
    );
  };
  const send = async () => {
    setErr("");
    setMsg("");
    try {
      await api("/api/careers/resend-verification", { method: "POST", body: { email } });
      setMsg(`A new verification link has been sent to ${email}.`);
      start();
    } catch (e) {
      setErr(e.message);
    }
  };
  return (
    <div className="space-y-2">
      <Button variant="light" className="w-full" onClick={send} disabled={wait > 0 || !email}>
        {wait > 0 ? `Resend available in ${wait}s` : "Resend verification link"}
      </Button>
      {msg && <Alert kind="success">{msg}</Alert>}
      <Alert>{err}</Alert>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function Login({ onLogin }) {
  const location = useLocation();
  const st = location.state || {};
  const [email, setEmail] = useState(st.email || "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unverified, setUnverified] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setUnverified("");
    setBusy(true);
    try {
      const r = await api("/api/careers/login", { method: "POST", body: { email, password } });
      onLogin(r.token, st.from);
    } catch (err) {
      if (err.data && err.data.code === "email_unverified") setUnverified(err.data.email || email);
      else setError(err.message);
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Sign in" subtitle="Campus recruitment · track and manage your applications">
      <form onSubmit={submit} className="space-y-4">
        {st.notice && <Alert kind="success">{st.notice}</Alert>}
        <Field label="Email" required>
          <input className={inputCls} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" required>
          <input className={inputCls} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Alert>{error}</Alert>
        {unverified && (
          <div className="space-y-2">
            <Alert kind="info">
              Your email address is not verified yet. Open the link we emailed to <strong>{unverified}</strong> (check Spam/Promotions too), then sign in.
            </Alert>
            <ResendVerification email={unverified} />
          </div>
        )}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <div className="flex justify-between text-sm">
          <Link to="/careers/forgot" state={{ email }} className="text-blue-600 hover:underline">
            Forgot password?
          </Link>
          <Link to="/careers/register" state={{ from: st.from }} className="text-blue-600 hover:underline">
            Create a profile
          </Link>
        </div>
      </form>
    </AuthCard>
  );
}

/* ------------------------------------------------------------------ */

export const EMPTY_PROFILE = {
  full_name: "", phone: "", college: "", university: "", degree: "", branch: "", graduation_year: "",
  cgpa: "", city: "", skills: "", linkedin: "", portfolio: "",
};

/** Profile fields shared by registration and the dashboard's profile editor. */
export function ProfileFields({ f, set }) {
  const t = (k, props = {}) => <input className={inputCls} value={f[k] || ""} onChange={(e) => set(k, e.target.value)} {...props} />;
  return (
    <div className="grid sm:grid-cols-2 gap-4">
      <Field label="Full name" required>{t("full_name", { required: true, autoComplete: "name" })}</Field>
      <Field label="Phone" required hint="10-digit mobile number">{t("phone", { required: true, type: "tel", autoComplete: "tel" })}</Field>
      <Field label="College" required>{t("college", { required: true })}</Field>
      <Field label="University">{t("university")}</Field>
      <Field label="Degree" required>
        <Select value={f.degree} onChange={(v) => set("degree", v)} options={CAMPUS_DEGREES} required />
      </Field>
      <Field label="Branch / specialization" required>{t("branch", { required: true, placeholder: "e.g. Computer Science" })}</Field>
      <Field label="Graduation year" required>
        <Select value={f.graduation_year} onChange={(v) => set("graduation_year", v)} options={graduationYears()} required />
      </Field>
      <Field label="CGPA / percentage">{t("cgpa", { placeholder: "e.g. 8.2 or 78%" })}</Field>
      <Field label="City">{t("city")}</Field>
      <Field label="LinkedIn">{t("linkedin", { placeholder: "linkedin.com/in/…" })}</Field>
      <Field label="Skills" className="sm:col-span-2" hint="Comma separated, e.g. Python, OpenCV, React">
        {t("skills")}
      </Field>
      <Field label="GitHub / portfolio" className="sm:col-span-2">{t("portfolio", { placeholder: "github.com/…" })}</Field>
    </div>
  );
}

export function Register() {
  const location = useLocation();
  const [f, setF] = useState({ ...EMPTY_PROFILE, email: "", password: "", confirm: "", consent: false });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (f.password.length < 8) return setError({ message: "Password must be at least 8 characters." });
    if (f.password !== f.confirm) return setError({ message: "Passwords do not match." });
    if (!f.degree || !f.graduation_year) return setError({ message: "Choose your degree and graduation year." });
    setBusy(true);
    try {
      const { confirm, ...body } = f;
      const r = await api("/api/careers/register", { method: "POST", body });
      setDone(r.email);
      window.scrollTo(0, 0);
    } catch (err) {
      setError({ message: err.message, data: err.data });
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <AuthCard title="Check your inbox" subtitle="One more step to activate your account">
        <div className="space-y-4 text-sm text-slate-700">
          <div className="text-5xl text-center">✉️</div>
          <p>
            We've sent a verification link to <strong>{done}</strong>. Open it to verify your email address. You can sign in and apply once
            it's verified.
          </p>
          <p className="text-slate-500">Didn't get it? Check your Spam or Promotions folder, or send a new link.</p>
          <ResendVerification email={done} />
          <Link to="/careers/login" state={{ email: done, from: location.state?.from }} className="block text-center text-blue-600 hover:underline">
            I've verified, sign in →
          </Link>
        </div>
      </AuthCard>
    );

  const dup = error && error.data && error.data.code === "already_registered";
  return (
    <AuthCard wide title="Create your profile" subtitle="Register once and apply to any job or internship at IVIS LABS.">
      <form onSubmit={submit} className="space-y-6">
        <section>
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Sign-in details</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Email" required className="sm:col-span-2" hint="We'll send a verification link here. All updates about your applications come to this address.">
              <input className={inputCls} type="email" autoComplete="email" required value={f.email} onChange={(e) => set("email", e.target.value)} />
            </Field>
            <Field label="Password" required hint="At least 8 characters">
              <input className={inputCls} type="password" autoComplete="new-password" required value={f.password} onChange={(e) => set("password", e.target.value)} />
            </Field>
            <Field label="Confirm password" required>
              <input className={inputCls} type="password" autoComplete="new-password" required value={f.confirm} onChange={(e) => set("confirm", e.target.value)} />
            </Field>
          </div>
        </section>
        <section>
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Your details</h2>
          <ProfileFields f={f} set={set} />
        </section>
        <label className="flex items-start gap-2 text-sm text-slate-600">
          <input type="checkbox" className="mt-1" checked={f.consent} onChange={(e) => set("consent", e.target.checked)} required />
          <span>I confirm the details above are true, and I agree that IVIS LABS may contact me by email and phone about my applications.</span>
        </label>
        {dup ? (
          <div className="border border-amber-200 bg-amber-50 rounded-lg p-4 text-sm text-amber-900 space-y-3">
            <div className="font-semibold">Already registered</div>
            <div>{error.message}</div>
            <div className="flex flex-wrap gap-2">
              <Link
                to="/careers/login"
                state={{ email: error.data.email || "" }}
                className="inline-block bg-slate-900 text-white font-semibold px-4 py-2 rounded-lg"
              >
                Sign in →
              </Link>
              {error.data.field === "email" && error.data.verified === false && <ResendVerification email={error.data.email} />}
            </div>
          </div>
        ) : (
          <Alert>{error && error.message}</Alert>
        )}
        <Button type="submit" className="w-full sm:w-auto" disabled={busy}>
          {busy ? "Creating your profile…" : "Create profile"}
        </Button>
        <p className="text-sm text-slate-500">
          Already registered?{" "}
          <Link to="/careers/login" className="text-blue-600 hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}

/* ------------------------------------------------------------------ */

export function Verify() {
  const [params] = useSearchParams();
  const t = params.get("t") || "";
  const [state, setState] = useState({ busy: true });
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return; // links are single-use: don't verify twice in StrictMode
    ran.current = true;
    api("/api/careers/verify", { method: "POST", body: { token: t } })
      .then((r) => setState({ email: r.email }))
      .catch((e) => setState({ error: e.message }));
  }, [t]);

  if (state.busy) return <AuthCard title="Verifying your email…" />;
  if (state.error)
    return (
      <AuthCard title="Link not valid">
        <div className="space-y-4">
          <Alert>{state.error}</Alert>
          <Link to="/careers/login" className="block text-center bg-blue-600 text-white font-semibold text-sm px-4 py-2 rounded-lg">
            Go to sign in
          </Link>
        </div>
      </AuthCard>
    );
  return (
    <AuthCard title="Email verified ✔" subtitle="Your account is active.">
      <div className="space-y-4">
        <Alert kind="success">
          Thank you. <strong>{state.email}</strong> is verified. Sign in to apply for openings.
        </Alert>
        <Link
          to="/careers/login"
          state={{ email: state.email }}
          className="block text-center bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm px-4 py-2 rounded-lg"
        >
          Sign in
        </Link>
      </div>
    </AuthCard>
  );
}

export function Forgot() {
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email || "");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api("/api/careers/forgot", { method: "POST", body: { email } });
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Reset your password" subtitle="We'll email you a link to choose a new password.">
      {sent ? (
        <div className="space-y-4">
          <Alert kind="success">
            If <strong>{email}</strong> is registered, a reset link is on its way. It is valid for 2 hours.
          </Alert>
          <Link to="/careers/login" state={{ email }} className="block text-center text-blue-600 hover:underline text-sm">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email" required>
            <input className={inputCls} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Alert>{error}</Alert>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Sending…" : "Email me a reset link"}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

export function Reset() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (pw.length < 8) return setError("Password must be at least 8 characters.");
    if (pw !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    try {
      const r = await api("/api/careers/reset", { method: "POST", body: { token: params.get("t") || "", password: pw } });
      navigate("/careers/login", { replace: true, state: { email: r.email, notice: "Password changed. Sign in with your new password." } });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Choose a new password">
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password" required hint="At least 8 characters">
          <input className={inputCls} type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        <Field label="Confirm new password" required>
          <input className={inputCls} type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Alert>{error}</Alert>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Saving…" : "Save password"}
        </Button>
      </form>
    </AuthCard>
  );
}
