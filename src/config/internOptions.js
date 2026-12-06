// Options for the intern registration form.
// Keep DEGREES / SPECIALIZATIONS / DURATIONS in sync with cloudflare/interns.js,
// which validates them server-side.

export const DEGREES = [
  "Diploma",
  "B.C.A",
  "B.Sc",
  "B.B.A",
  "B.Com",
  "B.A",
  "M.Sc",
  "M.C.A",
  "M.B.A",
  "M.Com",
  "B.E",
  "B.Tech",
];

export const SPECIALIZATIONS = [
  "Computer Science (All CS Branches)",
  "HR",
  "Finance",
  "Marketing",
  "Others",
];

export const DURATIONS = [
  { value: "1m", label: "1 Month", months: 1 },
  { value: "2m", label: "2 Months", months: 2 },
  { value: "3m", label: "3 Months", months: 3 },
  { value: "4m", label: "4 Months", months: 4 },
  { value: "6m", label: "6 Months", months: 6 },
  { value: "12m", label: "1 Year", months: 12 },
];

export const durationMonths = (v) => (DURATIONS.find((d) => d.value === v) || {}).months || 1;
export const durationLabel = (v) => (DURATIONS.find((d) => d.value === v) || {}).label || v;

export const YEARS_OF_STUDY = ["1st Year", "2nd Year", "3rd Year", "4th Year", "Final Year", "Graduated"];

export const GENDERS = ["Male", "Female", "Other", "Prefer not to say"];

export const specLabel = (i) =>
  i.specialization === "Others" ? i.specialization_other || "Others" : i.specialization;

// Shown on the registration page, grouped by who each programme is for.
// `fee` is the programme's 1-month fee (from the posters); longer durations use FEES.
export const PROGRAMME_GROUPS = [
  { key: "tech", label: "For B.Sc & B.C.A graduates" },
  { key: "business", label: "For B.Com & B.B.A graduates" },
];
export const PROGRAMMES = [
  { key: "ai-ml", group: "tech", title: "Artificial Intelligence & Machine Learning", accent: "coral", fee: 3000 },
  { key: "genai", group: "tech", title: "Generative AI", accent: "coral", fee: 3000 },
  { key: "devops", group: "tech", title: "DevOps", accent: "coral", fee: 3000 },
  { key: "cloud-db", group: "tech", title: "Cloud Computing & Database", accent: "coral", fee: 3000 },
  { key: "data-analytics", group: "tech", title: "Data Analytics", accent: "coral", fee: 3000 },
  { key: "fullstack", group: "tech", title: "AI Powered Full Stack Development", sub: "using Python", tags: ["Python", "Frontend", "Backend", "Databases", "APIs"], accent: "teal", fee: 2500 },
  { key: "ai-python", group: "tech", title: "AI with Python", tags: ["Python", "Machine learning", "Data analysis"], accent: "teal", fee: 2500 },
  { key: "digital-marketing", group: "business", title: "AI Powered Digital Marketing", tags: ["SEO", "Social media", "Content", "Ads"], accent: "amber", fee: 2500 },
  { key: "accounting", group: "business", title: "AI Powered Accounting", tags: ["Bookkeeping", "GST", "Financial statements"], accent: "amber", fee: 2500 },
];
export const FEES = { "1m": 2500, "3m": 5900, "4m": 9400 };
/** Fee for a duration, using the programme's own 1-month fee when it has one. */
export const feeFor = (programme, duration) =>
  duration === "1m" && programme && programme.fee ? programme.fee : FEES[duration];
export const fmtINR = (n) => `₹${n.toLocaleString("en-IN")}/-`;
