// Candidate session for the campus recruitment portal (shares the API client
// with the intern portal; separate token so both can be signed in at once).
export { api, API } from "./internApi";

const KEY = "ivis_candidate_token";

export const candidateToken = {
  get() {
    try {
      return localStorage.getItem(KEY) || "";
    } catch (_) {
      return "";
    }
  },
  set(t) {
    try {
      localStorage.setItem(KEY, t);
    } catch (_) {
      /* private mode */
    }
  },
  clear() {
    try {
      localStorage.removeItem(KEY);
    } catch (_) {
      /* ignore */
    }
  },
};

/** Read a File as a data: URL. */
export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("Could not read the file"));
    r.readAsDataURL(file);
  });
}

/** Fetch an authenticated PDF and open it in a new tab. */
export async function openAuthPdf(url, token) {
  const win = window.open("", "_blank");
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error("not found");
    const blob = await res.blob();
    const u = URL.createObjectURL(blob);
    if (win) win.location.href = u;
    else window.location.href = u;
  } catch (_) {
    if (win) win.close();
    alert("Could not open the resume.");
  }
}
