// Reports & Analytics — page 17 (optional). No mockup was provided (see
// PROFILE_REPORTS_NOTES.md), so this reuses the Maintenance pages' visual
// language rather than matching a specific design.
//
// Scoped deliberately to the Maintenance domain only (cost/downtime/repeat
// faults) — the fuller brief-level report list (safety trend by depot,
// drivers outside authorised categories, etc.) needs Safety/Fleet data this
// page doesn't own. See the notes file for what's out of scope and why.

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "reports" });

  let jobs, activities, lookups;
  try {
    [jobs, activities, lookups] = await Promise.all([
      API.get("/api/maintenance-jobs"),
      API.get("/api/maintenance-activities"),
      MNT.loadLookups(),
    ]);
  } catch (err) {
    document.getElementById("subtitle").textContent = "Couldn't load report data";
    document.getElementById("by-vehicle-rows").innerHTML = `<tr><td colspan="4" class="mnt-state mnt-state-error">${UI.escapeHtml(err.message)}</td></tr>`;
    document.getElementById("repeat-fault-rows").innerHTML = `<tr><td colspan="4" class="mnt-state mnt-state-error">${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  document.getElementById("subtitle").textContent = `Maintenance operations · ${jobs.length} jobs analyzed`;
  renderTiles(jobs, activities);
  renderByVehicle(jobs, lookups);
  renderRepeatFaults(jobs, activities, lookups);
}

function renderTiles(jobs, activities) {
  const openJobs = jobs.filter((j) => !j.ClosedDate).length;
  // Only counts DowntimeHours/TotalCost as actually recorded (i.e. on closed
  // jobs) — an open job's live elapsed time isn't a settled cost/downtime
  // figure, so it's excluded from this aggregate (unlike the live per-job
  // number shown on job-detail.html).
  const totalDowntime = jobs.reduce((sum, j) => sum + (Number(j.DowntimeHours) || 0), 0);
  const totalCost = jobs.reduce((sum, j) => sum + (Number(j.TotalCost) || 0), 0);
  const repeatFaults = activities.filter((a) => a.RepeatFault).length;

  const tiles = document.getElementById("tiles");
  tiles.hidden = false;
  tiles.innerHTML = [
    ["Open jobs", openJobs],
    ["Recorded downtime", `${totalDowntime.toFixed(0)} hrs`],
    ["Total cost", MNT.formatMoney(totalCost)],
    ["Repeat-fault activities", repeatFaults],
  ]
    .map(([label, value]) => `<div class="mnt-stat"><div class="mnt-stat-label">${label}</div><div class="mnt-stat-value">${value}</div></div>`)
    .join("");
}

function renderByVehicle(jobs, lookups) {
  const byVehicle = new Map();
  for (const j of jobs) {
    const row = byVehicle.get(j.VehicleId) || { jobs: 0, downtime: 0, cost: 0 };
    row.jobs += 1;
    row.downtime += Number(j.DowntimeHours) || 0;
    row.cost += Number(j.TotalCost) || 0;
    byVehicle.set(j.VehicleId, row);
  }
  const rows = [...byVehicle.entries()].sort((a, b) => b[1].cost - a[1].cost).slice(0, 10);

  const body = document.getElementById("by-vehicle-rows");
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="4" class="mnt-state">No jobs recorded yet.</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map(([vehicleId, r]) => {
      const reg = lookups.vehicles.byId[vehicleId]?.RegistrationNumber || `#${vehicleId}`;
      return `<tr><td>${UI.escapeHtml(reg)}</td><td>${r.jobs}</td><td>${r.downtime.toFixed(0)} hrs</td><td>${MNT.formatMoney(r.cost)}</td></tr>`;
    })
    .join("");
}

function renderRepeatFaults(jobs, activities, lookups) {
  const jobById = new Map(jobs.map((j) => [j.JobId, j]));
  const rows = activities.filter((a) => a.RepeatFault);

  const body = document.getElementById("repeat-fault-rows");
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="4" class="mnt-state">No repeat faults recorded.</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map((a) => {
      const job = jobById.get(a.JobId);
      const reg = job ? lookups.vehicles.byId[job.VehicleId]?.RegistrationNumber || `#${job.VehicleId}` : "–";
      const typeName = lookups.activityTypes.byId[a.ActivityTypeId]?.ActivityTypeName || `#${a.ActivityTypeId}`;
      return `
        <tr>
          <td>${UI.escapeHtml(reg)}</td>
          <td>${UI.escapeHtml(typeName)}</td>
          <td>${UI.escapeHtml(a.DiagnosticResult || "–")}</td>
          <td>${job ? `<a href="job-detail.html?id=${job.JobId}">#${job.JobId}</a>` : "–"}</td>
        </tr>`;
    })
    .join("");
}

load();
