// Assignments — Fleet section (COS20031.pdf mockup). See drivers.js for why
// this reuses the mnt-* styles/MNT helpers built for the Maintenance pages.
//
// VehicleAssignment has no Status column (see db/init/01_schema.sql) — we
// treat an assignment as Active when EndDatetime is null or still in the
// future, same "open = no close timestamp yet" idea maintenance-jobs.js uses
// for MaintenanceJob.ClosedDate.
const BLOCK_SCORE_THRESHOLD = 50;

// A vehicle in the workshop is off the road, so it never reaches the picker.
// 'In Use' stays assignable — reassigning a vehicle is normal dispatch work.
// Mirrors UNASSIGNABLE_VEHICLE_STATUS in backend/app/api.py, which is the
// authority; this list only keeps the option out of the dropdown.
const UNASSIGNABLE_VEHICLE_STATUS = new Set(["Maintenance"]);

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

// Earliest start a dispatcher may pick: now, to the minute. The backend applies
// the same rule (rules.py) with a one-minute allowance for clock skew, so a form
// submitted a few seconds after it was filled in is never rejected.
function earliestStartValue() {
  return localDatetimeValue(new Date());
}

function toSqlDatetime(localValue) {
  return localValue ? `${localValue.replace("T", " ")}:00` : null;
}

function assignableVehicles() {
  return lookups.vehicles.rows.filter((v) => !UNASSIGNABLE_VEHICLE_STATUS.has(v.Status));
}

function wireNewAssignmentForm() {
  const vehicleSelect = document.getElementById("assignment-vehicle");
  const driverSelect = document.getElementById("assignment-driver");
  const startInput = document.getElementById("assignment-start");
  const endInput = document.getElementById("assignment-end");
  const banner = document.getElementById("assignment-blocked-banner");
  const createBtn = document.getElementById("create-assignment-btn");

  const vehicles = assignableVehicles();
  vehicleSelect.innerHTML = vehicles
    .map((v) => `<option value="${v.VehicleId}">${UI.escapeHtml(v.RegistrationNumber)} — ${UI.escapeHtml(v.Status)}</option>`)
    .join("");
  const hiddenCount = lookups.vehicles.rows.length - vehicles.length;
  document.getElementById("assignment-vehicle-note").textContent =
    hiddenCount > 0 ? `${hiddenCount} vehicle${hiddenCount === 1 ? "" : "s"} in maintenance hidden` : "";

  driverSelect.innerHTML = lookups.drivers.rows
    .map((d) => `<option value="${d.DriverId}">${UI.escapeHtml(d.FullName)} — ${UI.escapeHtml(d.DriverCode)}</option>`)
    .join("");

  // Default to the next quarter hour, not this exact second: a realistic
  // dispatch slot, and it leaves time to finish the form without the prefilled
  // value ageing into the past before it is submitted.
  function nextQuarterHour() {
    const d = new Date();
    d.setSeconds(0, 0);
    d.setMinutes(Math.ceil((d.getMinutes() + 1) / 15) * 15);
    return d;
  }
  // `min` is a snapshot, so refresh it whenever the picker is opened — a page
  // left open overnight would otherwise still be offering yesterday.
  const refreshMin = () => { startInput.min = earliestStartValue(); };
  refreshMin();
  startInput.addEventListener("focus", refreshMin);
  startInput.value = localDatetimeValue(nextQuarterHour());
  // End can never precede start (CHK_VehicleAssignment_EndDate), so keep the
  // end picker's floor in step with whatever start currently says.
  const syncEndMin = () => { endInput.min = startInput.value || startInput.min; };
  startInput.addEventListener("change", syncEndMin);
  syncEndMin();

  function checkEligibility() {
    const driverId = Number(driverSelect.value);
    const driver = lookups.drivers.byId[driverId];
    if (vehicles.length === 0) {
      banner.hidden = false;
      banner.innerHTML = `⚠️ <div><strong>No vehicle is available.</strong> Every vehicle is currently in maintenance.</div>`;
      createBtn.disabled = true;
    } else if (driver && isBlocked(driverId)) {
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

    // `min` on the inputs already blocks these in a modern browser, but the
    // check is repeated here because a stale `min` (page left open overnight)
    // would otherwise let yesterday through.
    const fail = (message) => {
      errEl.textContent = message;
      errEl.hidden = false;
    };
    const start = startInput.value;
    const end = endInput.value;
    if (!start || start < earliestStartValue()) return fail("The assignment cannot start in the past — pick the current time or later.");
    if (end && end <= start) return fail("The assignment must end after it starts.");

    createBtn.disabled = true;
    try {
      const assignment = await API.post("/api/vehicle-assignments", {
        VehicleId: Number(vehicleSelect.value),
        DriverId: Number(driverSelect.value),
        StartDatetime: toSqlDatetime(start),
        EndDatetime: toSqlDatetime(end),
      });
      assignments.push(assignment);
      endInput.value = "";
      MNT.toast("Assignment created.");
      render();
    } catch (err) {
      fail(err.message);
    } finally {
      checkEligibility();
    }
  });
}

load();
