// Reports & Analytics — page 17 (optional). No mockup was provided (see
// PROFILE_REPORTS_NOTES.md), so this reuses the Maintenance pages' visual
// language rather than matching a specific design.
//
// The page used to be Maintenance-only. It now also answers the four coverage
// questions whose data existed but which nothing aggregated: #1 drivers with
// the most incidents, #2 repeated speeding, #8 depots by incident rate, #24
// workshop workload — plus #20, urgent repairs, which needed a priority column
// before it could be asked at all (db/init/06_job_priority.sql).
//
// EVERY fetch goes through MNT.indexBy, which degrades a 403 to {ok:false}
// instead of throwing. That matters here more than anywhere else in the app:
// this is the only page that reads across both domains, and no single role can
// read all of it. A Safety Officer cannot read maintenance jobs, a Workshop
// Manager cannot read safety events. Previously one bare API.get threw and took
// the whole page down; now each section says what it needs and the rest render.

const SEVERITY_ORDER = ["Low", "Medium", "High", "Critical"];

const PRIORITY_CHIP = {
  Urgent: "mnt-chip-bad",
  High: "mnt-chip-warning",
  Normal: "mnt-chip-neutral",
  Low: "mnt-chip-neutral",
};
const PRIORITY_RANK = { Urgent: 0, High: 1, Normal: 2, Low: 3 };

let data = {};

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "reports" });

  const [jobs, activities, activityTypes, activityAssignments, mechanics, workshops, vehicles,
         safetyEvents, drivers, depots, eventTypes, severities, scores] = await Promise.all([
    MNT.indexBy("/api/maintenance-jobs", "JobId"),
    MNT.indexBy("/api/maintenance-activities", "ActivityId"),
    MNT.indexBy("/api/activity-types", "ActivityTypeId"),
    MNT.indexBy("/api/activity-assignments", "AssignmentId"),
    MNT.indexBy("/api/mechanics", "MechanicId"),
    MNT.indexBy("/api/workshops", "WorkshopId"),
    MNT.indexBy("/api/vehicles", "VehicleId"),
    MNT.indexBy("/api/safety-events", "SafetyEventId"),
    MNT.indexBy("/api/drivers", "DriverId"),
    MNT.indexBy("/api/depots", "DepotId"),
    MNT.indexBy("/api/event-types", "EventTypeId"),
    MNT.indexBy("/api/severity-levels", "SeverityId"),
    MNT.indexBy("/api/driver-safety-scores", "ScoreId"),
  ]);
  data = { jobs, activities, activityTypes, activityAssignments, mechanics, workshops, vehicles,
           safetyEvents, drivers, depots, eventTypes, severities, scores };

  const parts = [];
  if (jobs.ok) parts.push(`${jobs.rows.length} jobs`);
  if (safetyEvents.ok) parts.push(`${safetyEvents.rows.length} safety events`);
  document.getElementById("subtitle").textContent =
    parts.length ? `Fleet operations · ${parts.join(" · ")} analyzed` : "No report data is readable by your role";

  renderTiles();
  renderByVehicle();
  renderRepeatFaults();
  renderUrgent();
  renderWorkload();
  renderIncidentRank();
  renderSpeeding();
  renderDepotRate();
}

// A section whose source table the current role cannot read says so, rather
// than showing an empty table that reads as "nothing to report".
function unavailable(bodyId, cols, needs) {
  document.getElementById(bodyId).innerHTML =
    `<tr><td colspan="${cols}" class="mnt-state">Your role cannot read ${needs}.</td></tr>`;
}

function empty(bodyId, cols, message) {
  document.getElementById(bodyId).innerHTML = `<tr><td colspan="${cols}" class="mnt-state">${message}</td></tr>`;
}

function severityName(id) {
  return data.severities.byId[id]?.SeverityName || `#${id}`;
}

function driverLabel(id) {
  const d = data.drivers.byId[id];
  return d ? `${d.FullName} (${d.DriverCode})` : `Driver #${id}`;
}

function renderTiles() {
  const tiles = document.getElementById("tiles");
  const cells = [];

  if (data.jobs.ok) {
    const jobs = data.jobs.rows;
    // Only counts DowntimeHours/TotalCost as actually recorded (i.e. on closed
    // jobs) — an open job's live elapsed time isn't a settled cost/downtime
    // figure, so it's excluded from this aggregate (unlike the live per-job
    // number shown on job-detail.html).
    const totalDowntime = jobs.reduce((sum, j) => sum + (Number(j.DowntimeHours) || 0), 0);
    const totalCost = jobs.reduce((sum, j) => sum + (Number(j.TotalCost) || 0), 0);
    const urgent = jobs.filter((j) => !j.ClosedDate && (j.Priority === "Urgent" || j.Priority === "High")).length;
    cells.push(["Open jobs", jobs.filter((j) => !j.ClosedDate).length]);
    cells.push(["Urgent / high open", urgent]);
    cells.push(["Recorded downtime", `${totalDowntime.toFixed(0)} hrs`]);
    cells.push(["Total cost", MNT.formatMoney(totalCost)]);
  }
  if (data.activities.ok) {
    cells.push(["Repeat-fault activities", data.activities.rows.filter((a) => a.RepeatFault).length]);
  }
  if (data.safetyEvents.ok) {
    const critical = data.safetyEvents.rows.filter((e) => severityName(e.SeverityId) === "Critical").length;
    cells.push(["Safety events", data.safetyEvents.rows.length]);
    cells.push(["Critical events", critical]);
  }

  tiles.hidden = cells.length === 0;
  tiles.innerHTML = cells
    .map(([label, value]) => `<div class="mnt-stat"><div class="mnt-stat-label">${label}</div><div class="mnt-stat-value">${value}</div></div>`)
    .join("");
}

function renderByVehicle() {
  if (!data.jobs.ok) return unavailable("by-vehicle-rows", 4, "maintenance jobs");
  const byVehicle = new Map();
  for (const j of data.jobs.rows) {
    const row = byVehicle.get(j.VehicleId) || { jobs: 0, downtime: 0, cost: 0 };
    row.jobs += 1;
    row.downtime += Number(j.DowntimeHours) || 0;
    row.cost += Number(j.TotalCost) || 0;
    byVehicle.set(j.VehicleId, row);
  }
  const rows = [...byVehicle.entries()].sort((a, b) => b[1].cost - a[1].cost).slice(0, 10);
  if (!rows.length) return empty("by-vehicle-rows", 4, "No jobs recorded yet.");

  document.getElementById("by-vehicle-rows").innerHTML = rows
    .map(([vehicleId, r]) => {
      const reg = data.vehicles.byId[vehicleId]?.RegistrationNumber || `#${vehicleId}`;
      return `<tr><td>${UI.escapeHtml(reg)}</td><td>${r.jobs}</td><td>${r.downtime.toFixed(0)} hrs</td><td>${MNT.formatMoney(r.cost)}</td></tr>`;
    })
    .join("");
}

function renderRepeatFaults() {
  if (!data.jobs.ok || !data.activities.ok) return unavailable("repeat-fault-rows", 4, "maintenance activities");
  const rows = data.activities.rows.filter((a) => a.RepeatFault);
  if (!rows.length) return empty("repeat-fault-rows", 4, "No repeat faults recorded.");

  document.getElementById("repeat-fault-rows").innerHTML = rows
    .map((a) => {
      const job = data.jobs.byId[a.JobId];
      const reg = job ? data.vehicles.byId[job.VehicleId]?.RegistrationNumber || `#${job.VehicleId}` : "–";
      const typeName = data.activityTypes.byId[a.ActivityTypeId]?.ActivityTypeName;
      return `
        <tr>
          <td>${UI.escapeHtml(reg)}</td>
          <td>${UI.escapeHtml(typeName || `Type #${a.ActivityTypeId}`)}</td>
          <td>${UI.escapeHtml(a.DiagnosticResult || "–")}</td>
          <td>${job ? `<a href="job-detail.html?id=${job.JobId}">#${job.JobId}</a>` : "–"}</td>
        </tr>`;
    })
    .join("");
}

// #20 — "vehicles requiring urgent repair". Priority, not age: the Overdue chip
// elsewhere counts hours since opening, which is a different question.
function renderUrgent() {
  if (!data.jobs.ok) return unavailable("urgent-rows", 6, "maintenance jobs");
  const rows = data.jobs.rows
    .filter((j) => !j.ClosedDate && (j.Priority === "Urgent" || j.Priority === "High"))
    .sort((a, b) => (PRIORITY_RANK[a.Priority] - PRIORITY_RANK[b.Priority])
                 || (new Date(a.OpenedDate) - new Date(b.OpenedDate)));
  if (!rows.length) return empty("urgent-rows", 6, "Nothing urgent open. Every high-priority job is closed.");

  document.getElementById("urgent-rows").innerHTML = rows
    .slice(0, 25)
    .map((j) => {
      const reg = data.vehicles.byId[j.VehicleId]?.RegistrationNumber || `#${j.VehicleId}`;
      const shop = data.workshops.byId[j.WorkshopId]?.WorkshopName || `#${j.WorkshopId}`;
      const hours = MNT.hoursSince(j.OpenedDate);
      return `
        <tr>
          <td>${UI.escapeHtml(reg)}</td>
          <td><span class="mnt-chip ${PRIORITY_CHIP[j.Priority] || "mnt-chip-neutral"}">${UI.escapeHtml(j.Priority || "Normal")}</span></td>
          <td>${UI.escapeHtml(shop)}</td>
          <td>${MNT.formatDateTime(j.OpenedDate)}</td>
          <td>${Number.isFinite(hours) ? `${Math.floor(hours)} hrs` : "–"}</td>
          <td><a href="job-detail.html?id=${j.JobId}">#${j.JobId}</a></td>
        </tr>`;
    })
    .join("");
}

// #24 — workshop workload. Labour hours reach a workshop only through
// ActivityAssignment -> MaintenanceActivity -> MaintenanceJob, which is why
// nothing surfaced this before: it is a three-table join no page was making.
function renderWorkload() {
  if (!data.jobs.ok || !data.workshops.ok) return unavailable("workload-rows", 6, "maintenance jobs");

  const jobOf = data.jobs.byId;
  const workshopOfActivity = new Map();
  for (const a of data.activities.rows) {
    const job = jobOf[a.JobId];
    if (job) workshopOfActivity.set(a.ActivityId, job.WorkshopId);
  }

  const stats = new Map();
  const bucket = (id) => {
    if (!stats.has(id)) stats.set(id, { open: 0, total: 0, hours: 0, mechanics: 0 });
    return stats.get(id);
  };
  for (const j of data.jobs.rows) {
    const b = bucket(j.WorkshopId);
    b.total += 1;
    if (!j.ClosedDate) b.open += 1;
  }
  for (const aa of data.activityAssignments.rows) {
    const wid = workshopOfActivity.get(aa.ActivityId);
    if (wid != null) bucket(wid).hours += Number(aa.LabourHours) || 0;
  }
  for (const m of data.mechanics.rows) {
    if (m.EmploymentStatus === "Active") bucket(m.WorkshopId).mechanics += 1;
  }

  const rows = [...stats.entries()].sort((a, b) => b[1].hours - a[1].hours);
  if (!rows.length) return empty("workload-rows", 6, "No workshop activity recorded.");

  const hoursKnown = data.activityAssignments.ok;
  document.getElementById("workload-rows").innerHTML = rows
    .map(([wid, s]) => {
      const name = data.workshops.byId[wid]?.WorkshopName || `Workshop #${wid}`;
      const per = s.mechanics ? (s.hours / s.mechanics).toFixed(1) : "–";
      return `
        <tr>
          <td>${UI.escapeHtml(name)}</td>
          <td>${s.open}</td>
          <td>${s.total}</td>
          <td>${hoursKnown ? s.hours.toFixed(1) : "–"}</td>
          <td>${s.mechanics || "–"}</td>
          <td>${hoursKnown ? per : "–"}</td>
        </tr>`;
    })
    .join("");
}

// Groups every safety event by driver once; #1, #2 and #8 all read from it.
function eventsByDriver() {
  const map = new Map();
  for (const e of data.safetyEvents.rows) {
    if (!map.has(e.DriverId)) map.set(e.DriverId, { total: 0, bySeverity: {}, speeding: 0, lastSpeeding: null });
    const row = map.get(e.DriverId);
    row.total += 1;
    const sev = severityName(e.SeverityId);
    row.bySeverity[sev] = (row.bySeverity[sev] || 0) + 1;
    if (data.eventTypes.byId[e.EventTypeId]?.EventTypeName === "Excessive Speeding") {
      row.speeding += 1;
      if (!row.lastSpeeding || new Date(e.EventTimestamp) > new Date(row.lastSpeeding)) {
        row.lastSpeeding = e.EventTimestamp;
      }
    }
  }
  return map;
}

function latestScoreByDriver() {
  const best = new Map();
  for (const s of data.scores.rows) {
    const prev = best.get(s.DriverId);
    if (!prev || s.ScoreYear > prev.ScoreYear || (s.ScoreYear === prev.ScoreYear && s.ScoreMonth > prev.ScoreMonth)) {
      best.set(s.DriverId, s);
    }
  }
  return best;
}

// #1 — drivers ranked by incident count. The Safety Events page can filter to a
// driver but never orders drivers against each other, which is the question.
function renderIncidentRank() {
  if (!data.safetyEvents.ok) return unavailable("incident-rank-rows", 8, "safety events");
  const byDriver = eventsByDriver();
  const scores = latestScoreByDriver();
  const rows = [...byDriver.entries()]
    // Ties on count are broken by how severe those events were, so a driver
    // with three criticals outranks one with three low-severity events.
    .sort((a, b) => (b[1].total - a[1].total)
      || (SEVERITY_ORDER.reduce((acc, s, i) => acc + (b[1].bySeverity[s] || 0) * i, 0)
        - SEVERITY_ORDER.reduce((acc, s, i) => acc + (a[1].bySeverity[s] || 0) * i, 0)))
    .slice(0, 15);
  if (!rows.length) return empty("incident-rank-rows", 8, "No safety events recorded.");

  document.getElementById("incident-rank-rows").innerHTML = rows
    .map(([driverId, r]) => {
      const d = data.drivers.byId[driverId];
      const depot = d ? data.depots.byId[d.DepotId]?.DepotName || `#${d.DepotId}` : "–";
      const score = scores.get(driverId);
      const cells = SEVERITY_ORDER.map((s) => `<td>${r.bySeverity[s] || 0}</td>`).join("");
      return `
        <tr>
          <td>${UI.escapeHtml(driverLabel(driverId))}</td>
          <td>${UI.escapeHtml(depot)}</td>
          <td><strong>${r.total}</strong></td>
          ${cells}
          <td>${score ? Math.round(Number(score.Score)) : "–"}</td>
        </tr>`;
    })
    .join("");
}

// #2 — repeated speeding. "Repeated" is the whole question, so a driver with a
// single speeding event is not an answer to it.
function renderSpeeding() {
  if (!data.safetyEvents.ok) return unavailable("speeding-rows", 5, "safety events");
  if (!data.eventTypes.ok) return unavailable("speeding-rows", 5, "event types");
  const rows = [...eventsByDriver().entries()]
    .filter(([, r]) => r.speeding >= 2)
    .sort((a, b) => b[1].speeding - a[1].speeding);
  if (!rows.length) return empty("speeding-rows", 5, "No driver has more than one speeding event on record.");

  document.getElementById("speeding-rows").innerHTML = rows
    .slice(0, 15)
    .map(([driverId, r]) => {
      const d = data.drivers.byId[driverId];
      const depot = d ? data.depots.byId[d.DepotId]?.DepotName || `#${d.DepotId}` : "–";
      const suspended = d?.OperationalStatus === "Suspended";
      return `
        <tr>
          <td>${UI.escapeHtml(driverLabel(driverId))}</td>
          <td>${UI.escapeHtml(depot)}</td>
          <td><strong>${r.speeding}</strong></td>
          <td>${r.lastSpeeding ? MNT.formatDate(r.lastSpeeding) : "–"}</td>
          <td><span class="mnt-chip ${suspended ? "mnt-chip-bad" : "mnt-chip-ok"}">${UI.escapeHtml(d?.OperationalStatus || "–")}</span></td>
        </tr>`;
    })
    .join("");
}

// #8 — depots by incident RATE. A raw count only ever ranks the largest depot
// first, which tells you nothing you did not already know about headcount.
function renderDepotRate() {
  if (!data.safetyEvents.ok) return unavailable("depot-rate-rows", 6, "safety events");
  if (!data.drivers.ok) return unavailable("depot-rate-rows", 6, "drivers");

  const stats = new Map();
  const bucket = (id) => {
    if (!stats.has(id)) stats.set(id, { drivers: 0, events: 0, serious: 0 });
    return stats.get(id);
  };
  for (const d of data.drivers.rows) bucket(d.DepotId).drivers += 1;
  for (const e of data.safetyEvents.rows) {
    const b = bucket(e.DepotId);
    b.events += 1;
    const sev = severityName(e.SeverityId);
    if (sev === "High" || sev === "Critical") b.serious += 1;
  }

  const rows = [...stats.entries()]
    .filter(([, s]) => s.drivers > 0)
    .map(([id, s]) => [id, s, s.events / s.drivers])
    .sort((a, b) => b[2] - a[2]);
  if (!rows.length) return empty("depot-rate-rows", 6, "No safety events recorded.");

  const worst = rows[0][2] || 1;
  document.getElementById("depot-rate-rows").innerHTML = rows
    .map(([id, s, rate]) => {
      const name = data.depots.byId[id]?.DepotName || `Depot #${id}`;
      const pct = Math.max(4, Math.round((rate / worst) * 100));
      return `
        <tr>
          <td>${UI.escapeHtml(name)}</td>
          <td>${s.drivers}</td>
          <td>${s.events}</td>
          <td><strong>${rate.toFixed(2)}</strong></td>
          <td>${s.serious}</td>
          <td><span class="mnt-meter" style="--pct:${pct}%" aria-label="${rate.toFixed(2)} events per driver"></span></td>
        </tr>`;
    })
    .join("");
}

load();
