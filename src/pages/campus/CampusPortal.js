import React, { useCallback, useEffect, useState } from "react";
import { Routes, Route, Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { api, candidateToken } from "../../services/campusApi";
import { Openings, JobDetail } from "./Openings";
import { Register, Login, Verify, Forgot, Reset } from "./CampusAuth";
import CandidateDashboard from "./CandidateDashboard";

/**
 * /campus — IVIS LABS campus recruitment portal.
 * Public: openings and JD pages. Candidates register, verify their email,
 * sign in, apply, and follow each application on /campus/me.
 */
export default function CampusPortal() {
  const [token, setToken] = useState(candidateToken.get());
  const [me, setMe] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    document.title = "IVIS LABS · Campus Recruitment";
  }, []);

  const logout = useCallback(() => {
    candidateToken.clear();
    setToken("");
    setMe(null);
  }, []);

  const refresh = useCallback(async () => {
    if (!token) return null;
    try {
      const r = await api("/api/careers/me", { token });
      setMe(r);
      return r;
    } catch (e) {
      if (e.status === 401 || e.status === 403) logout();
      return null;
    }
  }, [token, logout]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const onLogin = (t, to) => {
    candidateToken.set(t);
    setToken(t);
    navigate(to || "/campus/me", { replace: true });
  };

  const session = { token, me, refresh, logout, onLogin, setToken: (t) => {
      candidateToken.set(t);
      setToken(t);
    } };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      <Header session={session} />
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <Routes>
          <Route index element={<Openings session={session} />} />
          <Route path="jobs/:code" element={<JobDetail session={session} />} />
          <Route path="register" element={token ? <Navigate to="/campus/me" replace /> : <Register />} />
          <Route path="login" element={token ? <Navigate to="/campus/me" replace /> : <Login onLogin={onLogin} />} />
          <Route path="verify" element={<Verify />} />
          <Route path="forgot" element={<Forgot />} />
          <Route path="reset" element={<Reset />} />
          <Route path="me" element={token ? <CandidateDashboard session={session} /> : <Navigate to="/campus/login" replace state={{ from: "/campus/me" }} />} />
          <Route path="*" element={<Navigate to="/campus" replace />} />
        </Routes>
      </main>
      <footer className="text-center text-xs text-slate-400 py-6 px-4">
        IVIS LABS · 113/A First Floor, Temple Road, Jayalakshmipuram, Mysuru 570012 · +91 63644 11444 ·{" "}
        <Link to="/" className="underline hover:text-slate-600">
          ivislabs.in
        </Link>
      </footer>
    </div>
  );
}

function Header({ session }) {
  const { token, me, logout } = session;
  const { pathname } = useLocation();
  const link = (to, label, active) => (
    <Link
      to={to}
      className={`text-sm px-3 py-1.5 rounded-lg whitespace-nowrap ${active ? "bg-white text-slate-900 font-semibold" : "text-slate-200 hover:text-white"}`}
    >
      {label}
    </Link>
  );
  return (
    <header className="bg-[#0b1f3a] text-white sticky top-0 z-30">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <Link to="/campus" className="min-w-0 shrink-0">
          <div className="font-bold leading-tight tracking-wide">IVIS LABS</div>
          <div className="text-xs text-teal-300 truncate">Campus Recruitment</div>
        </Link>
        <nav className="flex items-center gap-0.5 sm:gap-2 shrink-0">
          {link("/campus", "Openings", pathname === "/campus" || pathname.startsWith("/campus/jobs"))}
          {token ? (
            <>
              {link(
                "/campus/me",
                <>
                  <span className="sm:hidden">My apps</span>
                  <span className="hidden sm:inline">My applications</span>
                </>,
                pathname === "/campus/me"
              )}
              <span className="hidden md:inline text-xs text-slate-300 max-w-[140px] truncate">{me?.candidate?.full_name}</span>
              <button onClick={logout} className="text-sm text-slate-300 hover:text-white px-2 py-1.5 whitespace-nowrap">
                Sign out
              </button>
            </>
          ) : (
            <>
              {link("/campus/login", "Sign in", pathname === "/campus/login")}
              <Link to="/campus/register" className="text-sm px-3 py-1.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-white font-semibold whitespace-nowrap">
                Register
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
