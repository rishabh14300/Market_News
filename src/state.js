// Small JSON file that remembers what was already sent (kept between runs via GitHub Actions cache).
import fs from "node:fs";
import path from "node:path";

const FILE = path.resolve("data", "state.json");

export function loadState() {
  try {
    return { sentKeys: {}, moveAlerts: {}, alertsByDay: {}, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
  } catch {
    return { sentKeys: {}, moveAlerts: {}, alertsByDay: {}, lastDigestAt: null };
  }
}

export function saveState(state) {
  // Drop entries older than 3 days so the file stays small.
  const cutoff = Date.now() - 3 * 24 * 3600 * 1000;
  for (const bucket of ["sentKeys", "moveAlerts"]) {
    for (const [k, t] of Object.entries(state[bucket] || {})) if (t < cutoff) delete state[bucket][k];
  }
  const days = Object.keys(state.alertsByDay || {}).sort();
  for (const d of days.slice(0, -3)) delete state.alertsByDay[d];

  for (const bucket of ["deliveriesByDay", "digestMessages"]) {
    const dates = Object.keys(state[bucket] || {}).sort();
    for (const date of dates.slice(0, -3)) delete state[bucket][date];
  }

  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(state, null, 2));
}
