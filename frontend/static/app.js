// Dashboard — page 2. One page, tiles adapted per role (see
// FRONTEND_DESIGN.md §4 "Dashboard — one page, different tiles per role").
// Only the Admin/Auditor tile set has a mockup (COS20031.pdf p.5); the other
// five role variants follow FRONTEND_DESIGN.md's spec and reuse the same
// mnt-* component kit — see DASHBOARD_ADMIN_NOTES.md for anything
// approximated because the schema doesn't have an exact column for it.
//
// Every count below comes from the SAME plain list endpoints every other
// page already uses (/api/vehicles, /api/drivers, ...) — the backend scopes
// each one by the signed-in role automatically (Depot Manager only ever
// sees their depot's rows, Driver only their own, etc.), so this file
// doesn't need separate per-role query logic. A role that can't read a
// table at all just gets `null` back for it (see loadAll below), and any
// tile depending on that is skipped.

const BLOCK_SCORE_THRESHOLD = 50; // mirrors drivers.js / assignments.js
const COACHING_SCORE_THRESHOLD = 75;
const CERT_EXPIRING_DAYS = 30;

const ENDPOINTS = {
  vehicles: "/api/vehicles",
  drivers: "/api/drivers",
  jobs: "/api/maintenance-jobs",
  alerts: "/api/predictive-alerts",
  scores: "/api/driver-safety-scores",
  reviews: "/api/incident-reviews",
  events: "/api/safety-events",
  driverCerts: "/api/driver-certifications",
  mechanicCerts: "/api/mechanic-certifications",
  assignments: "/api/vehicle-assignments",
  activityAssignments: "/api/activity-assignments",
  severities: "/api/severity-levels",
  alertTypes: "/api/alert-types",
  depots: "/api/depots",
  workshops: "/api/workshops",
};

async function loadAll() {
  const keys = Object.keys(ENDPOINTS);
  const results = await Promise.allSettled(keys.map((k) => API.get(ENDPOINTS[k])));
  const data = {};
  keys.forEach((k, i) => {
    data[k] = results[i].status === "fulfilled" ? results[i].value : null;
  });
  return data;
}

function latestScoreByDriver(scores) {
  const map = new Map();
  for (const s of scores || []) {
    const prev = map.get(s.DriverId);
    if (!prev || s.ScoreYear > prev.ScoreYear || (s.ScoreYear === prev.ScoreYear && s.ScoreMonth > prev.ScoreMonth)) {
      map.set(s.DriverId, s);
    }
  }
  return map;
}

function daysUntil(dateStr) {
  return Math.floor((new Date(dateStr) - Date.now()) / 86_400_000);
}

function daysSince(ts) {
  return -daysUntil(ts);
}

function expiringSoonCount(certRows, days = CERT_EXPIRING_DAYS) {
  return (certRows || []).filter((c) => c.ExpiryDate && daysUntil(c.ExpiryDate) >= 0 && daysUntil(c.ExpiryDate) <= days).length;
}

function formatMoneyCompact(v) {
  if (v === null || v === undefined) return "–";
  const n = Number(v);
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M₫`;
  return MNT.formatMoney(n);
}

function costThisMonth(jobs) {
  if (!jobs) return null;
  const now = new Date();
  const total = jobs
    .filter((j) => {
      const opened = new Date(j.OpenedDate.replace(" ", "T"));
      return opened.getFullYear() === now.getFullYear() && opened.getMonth() === now.getMonth();
    })
    .reduce((s, j) => s + (Number(j.TotalCost) || 0), 0);
  return formatMoneyCompact(total);
}

function avgDowntime(jobs) {
  const closed = (jobs || []).filter((j) => j.DowntimeHours != null);
  if (!jobs) return null;
  if (!closed.length) return "0 hrs";
  return `${(closed.reduce((s, j) => s + Number(j.DowntimeHours), 0) / closed.length).toFixed(0)} hrs`;
}

// --- Per-role tile sets ------------------------------------------------
// Each compute() returns a string/number to show, or null/undefined to
// skip the tile (usually because the underlying fetch 403'd for this role).
function tileSetFor(role, d, me) {
  const scoreMap = latestScoreByDriver(d.scores);
  const critical = (d.severities || []).find((s) => s.SeverityName === "Critical");
  const T = (label, compute, href) => ({ label, compute, href });

  if (role === "Admin" || role === "Auditor") {
    return [
      T("Total vehicles", () => d.vehicles?.length, "vehicles.html"),
      T("Drivers unavailable", () => d.drivers?.filter((x) => x.OperationalStatus === "Suspended").length, "drivers.html"),
      T("Score below 50", () => (d.scores ? [...scoreMap.values()].filter((s) => Number(s.Score) <= BLOCK_SCORE_THRESHOLD).length : null), "safety-scores.html"),
      T("Reviews pending", () => d.reviews?.filter((r) => r.ReviewStatus === "Pending").length, "incident-reviews.html"),
      T("Open maintenance jobs", () => d.jobs?.filter((j) => !j.ClosedDate).length, "maintenance-jobs.html"),
      T("Certs expiring 30D", () => (d.driverCerts || d.mechanicCerts ? expiringSoonCount(d.driverCerts) + expiringSoonCount(d.mechanicCerts) : null), "certifications.html"),
      T("Avg downtime", () => avgDowntime(d.jobs), "maintenance-jobs.html"),
      T("Maintenance cost /mo", () => costThisMonth(d.jobs), "reports.html"),
    ];
  }

  if (role === "Depot Manager") {
    return [
      T("My vehicles", () => {
        if (!d.vehicles) return null;
        const workshop = d.vehicles.filter((v) => v.Status === "Maintenance").length;
        return `${d.vehicles.length} · ${workshop} in workshop`;
      }, "vehicles.html"),
      T("Drivers unavailable", () => d.drivers?.filter((x) => x.OperationalStatus === "Suspended").length, "drivers.html"),
      T("Safety events (7d)", () => d.events?.filter((e) => daysSince(e.EventTimestamp) <= 7).length, "safety-events.html"),
      T("Vehicles in workshop", () => d.vehicles?.filter((v) => v.Status === "Maintenance").length, "vehicles.html"),
    ];
  }

  if (role === "Workshop Manager") {
    let myAlerts = null;
    if (d.alerts && d.vehicles) {
      const myWorkshopId = me?.scope?.workshop_id;
      const myDepotId = d.workshops?.find((w) => w.WorkshopId === myWorkshopId)?.DepotId;
      const vehiclesById = new Map(d.vehicles.map((v) => [v.VehicleId, v]));
      myAlerts = d.alerts.filter((a) => {
        const v = vehiclesById.get(a.VehicleId);
        const inMyWorkshop = myDepotId == null || v?.DepotId === myDepotId;
        const actioned = ["Acknowledged", "Escalated", "Job Created", "Resolved"].includes(a.ActionTaken);
        return inMyWorkshop && !actioned;
      }).length;
    }
    return [
      T("Open jobs", () => d.jobs?.filter((j) => !j.ClosedDate).length, "maintenance-jobs.html"),
      T("Unactioned alerts", () => myAlerts, "predictive-alerts.html"),
      T("Avg downtime", () => avgDowntime(d.jobs), "maintenance-jobs.html"),
      T("Cost this month", () => costThisMonth(d.jobs), "reports.html"),
    ];
  }

  if (role === "Safety Officer") {
    return [
      T("Reviews pending", () => d.reviews?.filter((r) => r.ReviewStatus === "Pending").length, "incident-reviews.html"),
      T("Critical events (7d)", () => {
        if (!d.events) return null;
        if (!critical) return 0;
        return d.events.filter((e) => e.SeverityId === critical.SeverityId && daysSince(e.EventTimestamp) <= 7).length;
      }, "safety-events.html"),
      T("Drivers below score", () => {
        if (!d.scores) return null;
        const vals = [...scoreMap.values()];
        const b75 = vals.filter((s) => Number(s.Score) <= COACHING_SCORE_THRESHOLD).length;
        const b50 = vals.filter((s) => Number(s.Score) <= BLOCK_SCORE_THRESHOLD).length;
        return `${b75} ≤75 · ${b50} ≤50`;
      }, "safety-scores.html"),
      T("Licences expiring 30d", () => (d.driverCerts ? expiringSoonCount(d.driverCerts) : null), "certifications.html"),
    ];
  }

  if (role === "Driver") {
    const myScore = d.scores && d.scores.length ? [...scoreMap.values()][0] : null;
    return [
      T("My safety score", () => (myScore ? Math.round(Number(myScore.Score)) : d.scores ? "–" : null), "safety-scores.html"),
      T("My recent events (30d)", () => d.events?.filter((e) => daysSince(e.EventTimestamp) <= 30).length, "safety-events.html"),
      T("My assigned vehicle", () => {
        if (!d.assignments || !d.vehicles) return null;
        const active = d.assignments.find((a) => !a.EndDate);
        if (!active) return "None";
        return d.vehicles.find((v) => v.VehicleId === active.VehicleId)?.RegistrationNumber || `#${active.VehicleId}`;
      }, "assignments.html"),
      T("Coaching due", () => (myScore ? (Number(myScore.Score) <= COACHING_SCORE_THRESHOLD ? "Yes" : "No") : d.scores ? "No" : null), "certifications.html"),
    ];
  }

  if (role === "Mechanic") {
    return [
      T("My assigned activities", () => d.activityAssignments?.length, null),
      T("My expiring certifications", () => (d.mechanicCerts ? expiringSoonCount(d.mechanicCerts) : null), "profile.html"),
    ];
  }

  return [];
}

function subtitleFor(role, me, d) {
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  if (role === "Admin" || role === "Auditor") return `Global overview · ${today}`;
  if (role === "Depot Manager") {
    const name = d.depots?.find((x) => x.DepotId === me?.scope?.depot_id)?.DepotName;
    return `${name || "My depot"} overview · ${today}`;
  }
  if (role === "Workshop Manager") {
    const name = d.workshops?.find((x) => x.WorkshopId === me?.scope?.workshop_id)?.WorkshopName;
    return `${name || "My workshop"} overview · ${today}`;
  }
  if (role === "Safety Officer") return `Global safety overview · ${today}`;
  return `My overview · ${today}`;
}

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount();

  const me = API.currentUser();
  const role = me?.role || "";

  let d;
  try {
    d = await loadAll();
  } catch (err) {
    document.getElementById("subtitle").textContent = "Couldn't load the dashboard";
    console.error(err);
    return;
  }

  document.getElementById("subtitle").textContent = subtitleFor(role, me, d);

  const tiles = tileSetFor(role, d, me)
    .map((t) => ({ ...t, value: t.compute() }))
    .filter((t) => t.value !== null && t.value !== undefined);

  const tilesEl = document.getElementById("tiles");
  if (tiles.length) {
    tilesEl.hidden = false;
    tilesEl.innerHTML = tiles
      .map((t) => {
        const inner = `<div class="mnt-stat-label">${UI.escapeHtml(t.label)}</div><div class="mnt-stat-value">${UI.escapeHtml(String(t.value))}</div>`;
        return t.href
          ? `<a class="mnt-stat" href="${t.href}" style="text-decoration:none;color:inherit;display:block;">${inner}</a>`
          : `<div class="mnt-stat">${inner}</div>`;
      })
      .join("");
  }

  renderActivity(d);
}

// --- Recent activity: recent Critical/High safety events + recently closed
// maintenance jobs, merged and sorted by recency. Only shows up for roles
// that can read at least one of those two tables (the backend already
// decided that via loadAll's per-endpoint null-on-403).
function renderActivity(d) {
  const items = [];
  if (d.events && d.severities) {
    const notable = new Map(d.severities.filter((s) => ["Critical", "High"].includes(s.SeverityName)).map((s) => [s.SeverityId, s.SeverityName]));
    for (const e of d.events) {
      if (!notable.has(e.SeverityId)) continue;
      items.push({ ts: e.EventTimestamp, icon: "⚠️", text: `Safety event — driver #${e.DriverId}, ${notable.get(e.SeverityId).toLowerCase()}` });
    }
  }
  if (d.jobs && d.vehicles) {
    const vehiclesById = new Map(d.vehicles.map((v) => [v.VehicleId, v]));
    for (const j of d.jobs) {
      if (!j.ClosedDate) continue;
      items.push({ ts: j.ClosedDate, icon: "🔧", text: `Maintenance job closed — ${vehiclesById.get(j.VehicleId)?.RegistrationNumber || `#${j.VehicleId}`}` });
    }
  }
  items.sort((a, b) => new Date(b.ts.replace(" ", "T")) - new Date(a.ts.replace(" ", "T")));

  const card = document.getElementById("activity-card");
  if (!items.length) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  document.getElementById("activity-list").innerHTML = items
    .slice(0, 8)
    .map((it) => `
      <div class="mnt-activity">
        <div class="mnt-activity-top">
          <div class="mnt-activity-title">${it.icon} ${UI.escapeHtml(it.text)}</div>
          <span class="mnt-activity-meta">${relativeTime(it.ts)}</span>
        </div>
      </div>`)
    .join("");
}

function relativeTime(ts) {
  const hrs = MNT.hoursSince(ts);
  if (hrs < 1) return "just now";
  if (hrs < 24) return `${Math.floor(hrs)} hrs ago`;
  return `${Math.floor(hrs / 24)} days ago`;
}

load();
