// Assignments — Fleet section (COS20031.pdf mockup). See drivers.js for why
// this reuses the mnt-* styles/MNT helpers built for the Maintenance pages.
//
// VehicleAssignment has no Status column (see db/init/01_schema.sql) — we
// treat an assignment as Active when EndDatetime is null or still in the
// future, same "open = no close timestamp yet" idea maintenance-jobs.js uses
// for MaintenanceJob.ClosedDate.
const BLOCK_SCORE_THRESHOLD = 50;

let assignments = [];
let lookups = null;
let scoresByDriver = new Map();
let searchTerm = "";

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "assignments" });

  try {
    const [assignmentRows, vehicles, drivers, scores, canWrite] = await Promise.all([
      API.get("/api/vehicle-assignments"),
      MNT.indexBy("/api/vehicles", "VehicleId"),
      MNT.indexBy("/api/drivers", "DriverId"),
      MNT.indexBy("/api/driver-safety-scores", "ScoreId"),
      MNT.canWrite("vehicle-assignments"),
    ]);
    assignments = assignmentRows;
    lookups = { vehicles, drivers };

    scoresByDriver = new Map();
    for (const s of scores.rows) {
      const prev = scoresByDriver.get(s.DriverId);
      if (!prev || s.ScoreYear > prev.ScoreYear || (s.ScoreYear === prev.ScoreYear && s.ScoreMonth > prev.ScoreMonth)) {
        scoresByDriver.set(s.DriverId, s);
      }
    }

    document.getElementById("new-assignment-card").hidden = !canWrite;
    if (canWrite) wireNewAssignmentForm();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="5" class="mnt-state mnt-state-error">Couldn't load assignments: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    render();
  });
  render();
}

function isActive(a) {
  return !a.EndDatetime || new Date(a.EndDatetime).getTime() > Date.now();
}

function isBlocked(driverId) {
  const driver = lookups.drivers.byId[driverId];
  const score = scoresByDriver.get(driverId);
  return !driver || driver.OperationalStatus === "Suspended" || (score && Number(score.Score) <= BLOCK_SCORE_THRESHOLD);
}

function visibleAssignments() {
  const term = searchTerm.trim().toLowerCase();
  if (!term) return assignments;
  return assignments.filter((a) => {
    const vehicle = lookups.vehicles.byId[a.VehicleId];
    const driver = lookups.drivers.byId[a.DriverId];
    return (
      (vehicle?.RegistrationNumber || "").toLowerCase().includes(term) ||
      (driver?.FullName || "").toLowerCase().includes(term)
    );
  });
}

function render() {
  const rows = visibleAssignments();
  const activeCount = assignments.filter(isActive).length;
  document.getElementById("subtitle").textContent = `${assignments.length} assignments · ${activeCount} active`;

  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="5" class="mnt-state">No assignments match.</td></tr>`;
    return;
  }
  body.innerHTML = [...rows]
    .sort((a, b) => new Date(b.StartDatetime) - new Date(a.StartDatetime))
    .map((a) => {
      const vehicle = lookups.vehicles.byId[a.VehicleId];
      const driver = lookups.drivers.byId[a.DriverId];
      const active = isActive(a);
      return `
        <tr>
          <td>${UI.escapeHtml(vehicle?.RegistrationNumber || `#${a.VehicleId}`)}</td>
          <td>${UI.escapeHtml(driver?.FullName || `#${a.DriverId}`)}</td>
          <td>${MNT.formatDateTime(a.StartDatetime)}</td>
          <td>${a.EndDatetime ? MNT.formatDateTime(a.EndDatetime) : "–"}</td>
          <td><span class="mnt-chip ${active ? "mnt-chip-ok" : "mnt-chip-neutral"}">${active ? "Active" : "Completed"}</span></td>
        </tr>`;
    })
    .join("");
}

function localDatetimeValue(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toSqlDatetime(localValue) {
  return localValue ? `${localValue.replace("T", " ")}:00` : null;
}

function wireNewAssignmentForm() {
  const vehicleSelect = document.getElementById("assignment-vehicle");
  const driverSelect = document.getElementById("assignment-driver");
  const banner = document.getElementById("assignment-blocked-banner");
  const createBtn = document.getElementById("create-assignment-btn");

  vehicleSelect.innerHTML = lookups.vehicles.rows
    .map((v) => `<option value="${v.VehicleId}">${UI.escapeHtml(v.RegistrationNumber)} — ${UI.escapeHtml(v.Status)}</option>`)
    .join("");
  driverSelect.innerHTML = lookups.drivers.rows
    .map((d) => `<option value="${d.DriverId}">${UI.escapeHtml(d.FullName)} — ${UI.escapeHtml(d.DriverCode)}</option>`)
    .join("");

  document.getElementById("assignment-start").value = localDatetimeValue(new Date());

  function checkEligibility() {
    const driverId = Number(driverSelect.value);
    const driver = lookups.drivers.byId[driverId];
    if (driver && isBlocked(driverId)) {
      const score = scoresByDriver.get(driverId);
      banner.hidden = false;
      banner.innerHTML = `⚠️ <div><strong>${UI.escapeHtml(driver.FullName)} cannot be assigned.</strong> ${
        driver.OperationalStatus === "Suspended"
          ? "Operational status is Suspended."
          : `Safety score ${Math.round(Number(score.Score))} is at or below ${BLOCK_SCORE_THRESHOLD}.`
      }</div>`;
      createBtn.disabled = true;
    } else {
      banner.hidden = true;
      createBtn.disabled = false;
    }
  }
  driverSelect.addEventListener("change", checkEligibility);
  checkEligibility();

  document.getElementById("new-assignment-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("new-assignment-error");
    errEl.hidden = true;
    createBtn.disabled = true;
    try {
      const assignment = await API.post("/api/vehicle-assignments", {
        VehicleId: Number(vehicleSelect.value),
        DriverId: Number(driverSelect.value),
        StartDatetime: toSqlDatetime(document.getElementById("assignment-start").value),
        EndDatetime: toSqlDatetime(document.getElementById("assignment-end").value),
      });
      assignments.push(assignment);
      document.getElementById("assignment-end").value = "";
      MNT.toast("Assignment created.");
      render();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      checkEligibility();
    }
  });
}

load();
