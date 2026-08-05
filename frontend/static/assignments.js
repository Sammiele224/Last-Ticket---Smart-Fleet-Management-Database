// Assignments — Fleet section (COS20031.pdf mockup). See drivers.js for why
// this reuses the mnt-* styles/MNT helpers built for the Maintenance pages.
//
// VehicleAssignment has no Status column (see db/init/01_schema.sql) — we
// treat an assignment as Active when EndDatetime is null or still in the
// future, same "open = no close timestamp yet" idea maintenance-jobs.js uses
// for MaintenanceJob.ClosedDate.
const BLOCK_SCORE_THRESHOLD = 50;

// A vehicle in any of these states is off the road, so it never reaches the
// picker. 'In Use' stays assignable — re-booking a vehicle for a later slot is
// normal dispatch work. Mirrors UNASSIGNABLE_VEHICLE_STATUS in
// backend/app/rules.py, which is the authority; this only keeps the option out
// of the list.
const UNASSIGNABLE_VEHICLE_STATUS = new Set([
  "Maintenance", "Under Maintenance", "Out of Service", "Awaiting Inspection", "Retired",
]);

let assignments = [];
let lookups = null;
let scoresByDriver = new Map();
let searchTerm = "";
let activeTab = "all"; // all | active | completed
let canWriteAssignments = false;
let currentPage = 1;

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

    canWriteAssignments = canWrite;
    document.getElementById("new-assignment-card").hidden = !canWrite;
    if (canWrite) wireNewAssignmentForm();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="6" class="mnt-state mnt-state-error">Couldn't load assignments: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    currentPage = 1;
    render();
  });
  document.querySelectorAll("#tabs .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tabs .mnt-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      currentPage = 1;
      render();
    });
  });
  render();
}

// EndDatetime is NOT NULL, so "active" is simply "not finished yet" — a booking
// that runs into the future, whether or not it has started. There is no
// open-ended state to special-case any more.
function isActive(a) {
  return new Date(a.EndDatetime).getTime() > Date.now();
}

function isBlocked(driverId) {
  const driver = lookups.drivers.byId[driverId];
  const score = scoresByDriver.get(driverId);
  return !driver || driver.OperationalStatus === "Suspended" || (score && Number(score.Score) <= BLOCK_SCORE_THRESHOLD);
}

function visibleAssignments() {
  let rows = assignments;
  if (activeTab === "active") rows = rows.filter(isActive);
  if (activeTab === "completed") rows = rows.filter((a) => !isActive(a));

  const term = searchTerm.trim().toLowerCase();
  if (!term) return rows;
  return rows.filter((a) => {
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
  document.getElementById("subtitle").textContent =
    `${assignments.length} assignments · ${activeCount} active · ${assignments.length - activeCount} completed`;

  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="6" class="mnt-state">No ${activeTab === "all" ? "" : activeTab + " "}assignments match.</td></tr>`;
    currentPage = MNT.paginate(body, { id: "assignments", page: currentPage, onPageChange: changePage });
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
          <td class="mnt-actions-cell">${canWriteAssignments ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-assignment" data-id="${a.AssignmentId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll(".edit-assignment").forEach((button) => {
    button.addEventListener("click", () => {
      const assignment = assignments.find((a) => a.AssignmentId === Number(button.dataset.id));
      if (assignment) editAssignment(assignment);
    });
  });
  currentPage = MNT.paginate(body, { id: "assignments", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function editAssignment(assignment) {
  const started = new Date(assignment.StartDatetime.replace(" ", "T")) <= new Date();
  const lockedHint = started ? "Started assignments keep their original vehicle, driver, and start time." : "";
  const vehicleOptions = assignableVehicles();
  const currentVehicle = lookups.vehicles.byId[assignment.VehicleId];
  if (currentVehicle && !vehicleOptions.some((vehicle) => vehicle.VehicleId === currentVehicle.VehicleId)) {
    vehicleOptions.unshift(currentVehicle);
  }
  MNT.openEditor({
    title: "Edit assignment",
    subtitle: started ? "Only the return time can be corrected after an assignment starts." : "Reschedule this booking.",
    resource: "vehicle-assignments",
    id: assignment.AssignmentId,
    record: assignment,
    fields: [
      { name: "VehicleId", label: "Vehicle", type: "select", valueType: "number", required: true, disabled: started, hint: lockedHint,
        options: vehicleOptions.map((v) => ({ value: v.VehicleId, label: `${v.RegistrationNumber} · ${v.Status}` })) },
      { name: "DriverId", label: "Driver", type: "select", valueType: "number", required: true, disabled: started,
        options: lookups.drivers.rows.map((d) => ({ value: d.DriverId, label: `${d.FullName} · ${d.DriverCode}` })) },
      { name: "StartDatetime", label: "Start", type: "datetime-local", required: true, disabled: started },
      { name: "EndDatetime", label: "End", type: "datetime-local", required: true },
    ],
    onSaved(updated) {
      Object.assign(assignment, updated);
      render();
    },
  });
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
  const vehicleInput = document.getElementById("assignment-vehicle");
  const driverInput = document.getElementById("assignment-driver");
  const startInput = document.getElementById("assignment-start");
  const endInput = document.getElementById("assignment-end");
  const banner = document.getElementById("assignment-blocked-banner");
  const createBtn = document.getElementById("create-assignment-btn");

  const vehicles = assignableVehicles();
  const hiddenCount = lookups.vehicles.rows.length - vehicles.length;
  const hiddenNote = hiddenCount > 0
    ? `${hiddenCount} vehicle${hiddenCount === 1 ? "" : "s"} hidden (in maintenance, awaiting inspection or retired)`
    : "";

  // Each picker is an <input list=…> combobox: the browser filters the datalist
  // as you type, so the search is the field. The typed text is the label, so a
  // label→id map turns it back into something postable, and `selectedId` is
  // null whenever the text doesn't name a real row.
  function makePicker({ input, listId, noteId, rows, label, idOf, emptyNote, baseNote }) {
    const list = document.getElementById(listId);
    const note = document.getElementById(noteId);
    const byLabel = new Map(rows.map((r) => [label(r), idOf(r)]));
    list.innerHTML = rows.map((r) => `<option value="${UI.escapeHtml(label(r))}"></option>`).join("");

    const picker = {
      selectedId: null,
      resolve() {
        const text = input.value.trim();
        picker.selectedId = byLabel.get(text) ?? null;
        // Typing part of a label and stopping is common; if exactly one row
        // still matches, take it rather than making the user pick from the list.
        if (picker.selectedId === null && text) {
          const hits = [...byLabel.entries()].filter(([l]) => l.toLowerCase().includes(text.toLowerCase()));
          if (hits.length === 1) picker.selectedId = hits[0][1];
        }
        note.textContent = picker.selectedId === null && text ? emptyNote : baseNote;
        input.setCustomValidity(picker.selectedId === null ? emptyNote : "");
      },
    };
    input.addEventListener("input", () => { picker.resolve(); checkEligibility(); });
    input.addEventListener("change", () => { picker.resolve(); checkEligibility(); });
    // Preselect the first row so an untouched form is still valid.
    if (rows.length) input.value = label(rows[0]);
    picker.resolve();
    return picker;
  }

  const vehiclePicker = makePicker({
    input: vehicleInput, listId: "vehicle-options", noteId: "assignment-vehicle-note",
    rows: vehicles,
    label: (v) => `${v.RegistrationNumber} · ${[v.Manufacturer, v.Model].filter(Boolean).join(" ")} · ${v.Status}`,
    idOf: (v) => v.VehicleId,
    emptyNote: "No vehicle matches that — pick one from the list.", baseNote: hiddenNote,
  });
  const driverPicker = makePicker({
    input: driverInput, listId: "driver-options", noteId: "assignment-driver-note",
    rows: lookups.drivers.rows,
    label: (d) => `${d.FullName} · ${d.DriverCode}`,
    idOf: (d) => d.DriverId,
    emptyNote: "No driver matches that — pick one from the list.", baseNote: "",
  });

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

  // An end date is mandatory, so offer one rather than an empty box. A shift is
  // the common case; the presets cover the rest without date arithmetic in the
  // dispatcher's head.
  function setEndFromStart(hours) {
    const from = startInput.value ? new Date(startInput.value) : nextQuarterHour();
    endInput.value = localDatetimeValue(new Date(from.getTime() + hours * 3_600_000));
  }
  setEndFromStart(8);
  document.querySelectorAll(".asg-durations .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      setEndFromStart(Number(btn.dataset.hours));
      syncEndMin();
      updateSummary();
    });
  });
  // Moving the start carries the booked duration with it, so a dispatcher who
  // reschedules doesn't have to redo the end as well.
  startInput.addEventListener("change", () => {
    const prevStart = startInput.dataset.prev;
    if (prevStart && endInput.value) {
      const held = new Date(endInput.value) - new Date(prevStart);
      if (held > 0) endInput.value = localDatetimeValue(new Date(new Date(startInput.value).getTime() + held));
    }
    startInput.dataset.prev = startInput.value;
    syncEndMin();
    updateSummary();
  });
  startInput.dataset.prev = startInput.value;
  endInput.addEventListener("change", updateSummary);
  syncEndMin();

  // Plain-language read-back of the row about to be written. Catches the
  // wrong-vehicle / wrong-day mistake that a form full of separate controls
  // makes easy to miss.
  function updateSummary() {
    const el = document.getElementById("assignment-summary");
    const vehicle = lookups.vehicles.byId[vehiclePicker.selectedId];
    const driver = lookups.drivers.byId[driverPicker.selectedId];
    if (!vehicle || !driver || !startInput.value || !endInput.value) { el.textContent = ""; return; }
    const ms = new Date(endInput.value) - new Date(startInput.value);
    if (ms <= 0) {
      el.innerHTML = `<strong>Check the dates</strong> — the assignment must end after it starts.`;
      return;
    }
    const hours = ms / 3_600_000;
    const dur = hours < 24
      ? `${(+hours.toFixed(1))} hour${hours === 1 ? "" : "s"}`
      : `${(+(hours / 24).toFixed(1))} day${hours === 24 ? "" : "s"}`;
    const fmt = (v) => MNT.formatDateTime(v.replace("T", " "));
    el.innerHTML =
      `<strong>${UI.escapeHtml(vehicle.RegistrationNumber)}</strong> → ` +
      `<strong>${UI.escapeHtml(driver.FullName)}</strong><br>` +
      `${fmt(startInput.value)} until ${fmt(endInput.value)} <span class="asg-dur">· ${dur}</span>`;
  }

  function checkEligibility() {
    const driverId = driverPicker.selectedId;
    const driver = lookups.drivers.byId[driverId];
    if (vehicles.length === 0) {
      banner.hidden = false;
      banner.innerHTML = `⚠️ <div><strong>No vehicle is available.</strong> Every vehicle is currently in maintenance.</div>`;
      createBtn.disabled = true;
    } else if (vehiclePicker.selectedId === null || driverPicker.selectedId === null) {
      // Free text that names no real row: the field carries a custom validity
      // message, and the button stays out of reach until it resolves.
      banner.hidden = true;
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
      updateSummary();
    } else {
      banner.hidden = true;
      createBtn.disabled = false;
      updateSummary();
    }
  }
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
    if (!end) return fail("Set an end date — every assignment must say when the vehicle comes back.");
    if (end <= start) return fail("The assignment must end after it starts.");

    createBtn.disabled = true;
    try {
      const assignment = await API.post("/api/vehicle-assignments", {
        VehicleId: vehiclePicker.selectedId,
        DriverId: driverPicker.selectedId,
        StartDatetime: toSqlDatetime(start),
        EndDatetime: toSqlDatetime(end),
      });
      assignments.push(assignment);
      // Re-arm the form for the next booking rather than blanking a required
      // field: push the start to the next slot and re-apply the same duration.
      const held = new Date(endInput.value) - new Date(startInput.value);
      startInput.value = localDatetimeValue(nextQuarterHour());
      startInput.dataset.prev = startInput.value;
      endInput.value = localDatetimeValue(new Date(new Date(startInput.value).getTime() + held));
      syncEndMin();
      updateSummary();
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
