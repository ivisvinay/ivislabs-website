// Options for the campus recruitment portal.
// Keep CAMPUS_DEGREES and STAGES in sync with cloudflare/careers.js.

export const CAMPUS_DEGREES = [
  "B.E", "B.Tech", "M.E", "M.Tech", "B.C.A", "M.C.A", "B.Sc", "M.Sc",
  "B.Com", "M.Com", "B.B.A", "M.B.A", "B.A", "Diploma", "Other",
];

export const WORK_MODES = ["On-site", "Remote", "Hybrid"];
export const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract"];
export const SCHEDULE_MODES = ["Online", "In person", "Phone"];

/** Application stages in pipeline order, with display labels and colours. */
export const STAGES = [
  { key: "applied", label: "Applied", long: "Application received", cls: "bg-slate-100 text-slate-700" },
  { key: "screening", label: "Under review", long: "Under review", cls: "bg-sky-100 text-sky-800" },
  { key: "shortlisted", label: "Shortlisted", long: "Shortlisted", cls: "bg-indigo-100 text-indigo-800" },
  { key: "assessment", label: "Assessment", long: "Assessment scheduled", cls: "bg-violet-100 text-violet-800" },
  { key: "interview", label: "Interview", long: "Interview scheduled", cls: "bg-fuchsia-100 text-fuchsia-800" },
  { key: "selected", label: "Selected", long: "Selected", cls: "bg-green-100 text-green-800" },
  { key: "on_hold", label: "On hold", long: "On hold", cls: "bg-amber-100 text-amber-800" },
  { key: "rejected", label: "Not selected", long: "Not selected", cls: "bg-red-100 text-red-700" },
  { key: "withdrawn", label: "Withdrawn", long: "Withdrawn", cls: "bg-slate-200 text-slate-600" },
];
export const stage = (k) => STAGES.find((s) => s.key === k) || { key: k, label: k, long: k, cls: "bg-slate-100 text-slate-700" };
export const ADMIN_STAGES = STAGES.filter((s) => s.key !== "withdrawn");
export const SCHEDULED = ["assessment", "interview"];
export const FINAL = ["selected", "rejected", "withdrawn"];
/** The main path shown as a progress bar on the candidate dashboard. */
export const PROGRESS = ["applied", "screening", "shortlisted", "interview", "selected"];

export function graduationYears() {
  const y = new Date().getFullYear();
  return Array.from({ length: 7 }, (_, i) => String(y - 2 + i));
}

export const typeLabel = (t) => (t === "internship" ? "Internship" : "Job");

export function fmtTime(hhmm) {
  if (!/^\d{2}:\d{2}$/.test(hhmm || "")) return "";
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "22 Dec 2026" for a date or timestamp, in IST. */
export function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00+05:30" : iso);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}
/** "22 Dec 2026, 2:15 pm" in IST. */
export function fmtWhen(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}
