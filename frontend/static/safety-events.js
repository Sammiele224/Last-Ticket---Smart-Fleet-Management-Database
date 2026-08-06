// Safety Events — Safety section (COS20031.pdf mockup). See drivers.js for
// why this reuses the mnt-* styles/MNT helpers built for the Maintenance
// pages. Row-level visibility (Depot Manager sees only their depot, Driver
// sees only their own events) is enforced server-side by POLICY scoping in
// backend/app/api.py — this page just renders whatever /api/safety-events
// returns.
let events = [];
let lookups = null;
let searchTerm = "";
let eventTypeFilter = "";
let severityFilter = "";
let depotFilter = "";
// Date range, inclusive at both ends. Held as 'YYYY-MM-DD' strings and compared
// as strings: EventTimestamp arrives as an ISO-ish string, so slicing the first
// ten characters gives a date that sorts correctly without constructing a Date
// per row per keystroke — and without a timezone to get wrong.
let fromDate = "";
let toDate = "";
let canWriteEvents = false;
let currentUser = null;
let currentPage = 1;

const SEVERITY_CHIP = {
  Low: "mnt-chip-ok",
  Medium: "mnt-chip-caution",
  High: "mnt-chip-warning",
  Critical: "mnt-chip-bad",
};

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "safety-events" });
  currentUser = API.currentUser();

  try {
    const [eventRows, drivers, vehicles, depots, eventTypes, severities, canWrite] = await Promise.all([
      API.get("/api/safety-events"),
      MNT.indexBy("/api/drivers", "DriverId"),
      MNT.indexBy("/api/vehicles", "VehicleId"),
      MNT.indexBy("/api/depots", "DepotId"),
      MNT.indexBy("/api/event-types", "EventTypeId"),
      MNT.indexBy("/api/severity-levels", "SeverityId"),
      MNT.canWrite("safety-events"),
    ]);
    events = eventRows;
    lookups = { drivers, vehicles, depots, eventTypes, severities };

    populateFilter("filter-event-type", eventTypes.rows, "EventTypeId", "EventTypeName");
    populateFilter("filter-severity", severities.rows, "SeverityId", "SeverityName");
    // A Depot Manager and a Driver are already scoped to one depot server-side,
    // so a depot chooser would offer them a single option or an empty result.
    populateFilter("filter-depot", depots.rows, "DepotId", "DepotName");
    const depotFilterEl = document.getElementById("filter-depot");
    depotFilterEl.hidden = depots.rows.length < 2;

    canWriteEvents = canWrite;
    document.getElementById("new-event-btn").hidden = !canWrite;
    if (canWrite) wireNewEventModal();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="8" class="mnt-state mnt-state-error">Couldn't load safety events: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  wireToolbar();
  render();
}

function populateFilter(selectId, rows, idKey, nameKey) {
  const select = document.getElementById(selectId);
  for (const row of rows) {
    const opt = document.createElement("option");
    opt.value = row[idKey];
    opt.textContent = row[nameKey];
    select.appendChild(opt);
  }
}

// Mark the selects that are actually narrowing the list. Without it a filtered
// view and an unfiltered one look identical, and "where did my rows go" becomes
// a question the page cannot answer.
function syncFilterChrome() {
  for (const id of ["filter-depot", "filter-event-type", "filter-severity"]) {
    const el = document.getElementById(id);
    el.classList.toggle("mnt-active-filter", el.value !== "");
  }
}

// 'YYYY-MM-DD' from whatever EventTimestamp arrives as. The API returns
// '2026-05-10T10:15:00', so the first ten characters are already the local day
// the event was recorded on — no Date object, and no UTC shift to lose a
// midnight event to the wrong side of a boundary.
function eventDay(e) {
  return String(e.EventTimestamp || "").slice(0, 10);
}

function visibleEvents() {
  let rows = events;
  if (eventTypeFilter) rows = rows.filter((e) => String(e.EventTypeId) === eventTypeFilter);
  if (severityFilter) rows = rows.filter((e) => String(e.SeverityId) === severityFilter);
  if (depotFilter) rows = rows.filter((e) => String(e.DepotId) === depotFilter);
  // Inclusive both ends: picking the same day for From and To shows that day.
  if (fromDate) rows = rows.filter((e) => eventDay(e) >= fromDate);
  if (toDate) rows = rows.filter((e) => eventDay(e) <= toDate);
  const term = searchTerm.trim().toLowerCase();
  if (term) {
    rows = rows.filter((e) => {
      const driver = lookups.drivers.byId[e.DriverId];
      const vehicle = lookups.vehicles.byId[e.VehicleId];
      return (
        (driver?.FullName || "").toLowerCase().includes(term) ||
        (vehicle?.RegistrationNumber || "").toLowerCase().includes(term)
      );
    });
  }
  return rows;
}

function render() {
  syncFilterChrome();
  const rows = visibleEvents();
  const cutoff = Date.now() - 7 * 24 * 3_600_000;
  const thisWeek = events.filter((e) => new Date(e.EventTimestamp).getTime() >= cutoff);
  const critical = thisWeek.filter((e) => lookups.severities.byId[e.SeverityId]?.SeverityName === "Critical").length;
  // The week summary describes the whole dataset, so once a filter is on it
  // stops describing what is on screen. Say both rather than quietly one.
  const filtered = rows.length !== events.length;
  document.getElementById("subtitle").textContent =
    `${thisWeek.length} events this week · ${critical} critical`
    + (filtered ? ` · showing ${rows.length} of ${events.length}` : "");

  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="8" class="mnt-state">No safety events match.</td></tr>`;
    currentPage = MNT.paginate(body, { id: "safety-events", page: currentPage, onPageChange: changePage });
    return;
  }
  body.innerHTML = [...rows]
    .sort((a, b) => new Date(b.EventTimestamp) - new Date(a.EventTimestamp))
    .map((e) => {
      const driver = lookups.drivers.byId[e.DriverId];
      const vehicle = lookups.vehicles.byId[e.VehicleId];
      const depot = lookups.depots.byId[e.DepotId];
      const eventType = lookups.eventTypes.byId[e.EventTypeId];
      const severity = lookups.severities.byId[e.SeverityId];
      const chipCls = SEVERITY_CHIP[severity?.SeverityName] || "mnt-chip-neutral";
      return `
        <tr>
          <td>${UI.escapeHtml(driver?.FullName || `#${e.DriverId}`)}</td>
          <td>${UI.escapeHtml(vehicle?.RegistrationNumber || `#${e.VehicleId}`)}</td>
          <td>${UI.escapeHtml(depot?.DepotName || `#${e.DepotId}`)}</td>
          <td>${UI.escapeHtml(eventType?.EventTypeName || `#${e.EventTypeId}`)}</td>
          <td><span class="mnt-chip ${chipCls}">${UI.escapeHtml(severity?.SeverityName || `#${e.SeverityId}`)}</span></td>
          <td>${MNT.formatDateTime(e.EventTimestamp)}</td>
          <td>${Number(e.Odometer).toLocaleString()} km</td>
          <td class="mnt-actions-cell">${canWriteEvents ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-event" data-id="${e.SafetyEventId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll(".edit-event").forEach((button) => {
    button.addEventListener("click", () => {
      const safetyEvent = events.find((e) => e.SafetyEventId === Number(button.dataset.id));
      if (safetyEvent) editEvent(safetyEvent);
    });
  });
  currentPage = MNT.paginate(body, { id: "safety-events", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function editEvent(safetyEvent) {
  const depotLocked = currentUser?.role === "Depot Manager";
  MNT.openEditor({
    title: "Edit safety event",
    subtitle: depotLocked ? "Depot scope is fixed by your role." : `Event #${safetyEvent.SafetyEventId}`,
    resource: "safety-events",
    id: safetyEvent.SafetyEventId,
    record: safetyEvent,
    fields: [
      { name: "DriverId", label: "Driver", type: "select", valueType: "number", required: true,
        options: lookups.drivers.rows.map((d) => ({ value: d.DriverId, label: `${d.FullName} · ${d.DriverCode}` })) },
      { name: "VehicleId", label: "Vehicle", type: "select", valueType: "number", required: true,
        options: lookups.vehicles.rows.map((v) => ({ value: v.VehicleId, label: v.RegistrationNumber })) },
      { name: "DepotId", label: "Depot", type: "select", valueType: "number", required: true, disabled: depotLocked,
        options: lookups.depots.rows.map((d) => ({ value: d.DepotId, label: d.DepotName })) },
      { name: "EventTypeId", label: "Event type", type: "select", valueType: "number", required: true,
        options: lookups.eventTypes.rows.map((t) => ({ value: t.EventTypeId, label: t.EventTypeName })) },
      { name: "SeverityId", label: "Severity", type: "select", valueType: "number", required: true,
        options: lookups.severities.rows.map((s) => ({ value: s.SeverityId, label: s.SeverityName })) },
      { name: "EventTimestamp", label: "Timestamp", type: "datetime-local", required: true },
      { name: "Odometer", label: "Odometer (km)", type: "number", min: 0, nullable: true },
    ],
    onSaved(updated) {
      Object.assign(safetyEvent, updated);
      render();
    },
  });
}

function wireToolbar() {
  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    currentPage = 1;
    render();
  });
  document.getElementById("filter-event-type").addEventListener("change", (e) => {
    eventTypeFilter = e.target.value;
    currentPage = 1;
    render();
  });
  document.getElementById("filter-severity").addEventListener("change", (e) => {
    severityFilter = e.target.value;
    currentPage = 1;
    render();
  });
  document.getElementById("filter-depot").addEventListener("change", (e) => {
    depotFilter = e.target.value;
    currentPage = 1;
    render();
  });

  const from = document.getElementById("filter-from");
  const to = document.getElementById("filter-to");
  // Each end bounds the other, so the range cannot be inverted into a silently
  // empty result the user has no way to explain.
  from.addEventListener("change", () => {
    fromDate = from.value;
    to.min = fromDate || "";
    currentPage = 1;
    render();
  });
  to.addEventListener("change", () => {
    toDate = to.value;
    from.max = toDate || "";
    currentPage = 1;
    render();
  });

  document.getElementById("filter-clear").addEventListener("click", () => {
    eventTypeFilter = severityFilter = depotFilter = fromDate = toDate = searchTerm = "";
    for (const id of ["filter-event-type", "filter-severity", "filter-depot",
                      "filter-from", "filter-to", "search"]) {
      document.getElementById(id).value = "";
    }
    from.max = "";
    to.min = "";
    currentPage = 1;
    render();
  });
}

function wireNewEventModal() {
  const modal = document.getElementById("new-event-modal");
  const driverSelect = document.getElementById("event-driver");
  const vehicleSelect = document.getElementById("event-vehicle");
  const typeSelect = document.getElementById("event-type");
  const severitySelect = document.getElementById("event-severity");

  driverSelect.innerHTML = lookups.drivers.rows
    .map((d) => `<option value="${d.DriverId}">${UI.escapeHtml(d.FullName)} — ${UI.escapeHtml(d.DriverCode)}</option>`)
    .join("");
  vehicleSelect.innerHTML = lookups.vehicles.rows
    .map((v) => `<option value="${v.VehicleId}">${UI.escapeHtml(v.RegistrationNumber)}</option>`)
    .join("");
  typeSelect.innerHTML = lookups.eventTypes.rows
    .map((t) => `<option value="${t.EventTypeId}">${UI.escapeHtml(t.EventTypeName)}</option>`)
    .join("");
  severitySelect.innerHTML = lookups.severities.rows
    .map((s) => `<option value="${s.SeverityId}">${UI.escapeHtml(s.SeverityName)}</option>`)
    .join("");

  document.getElementById("new-event-btn").addEventListener("click", () => {
    document.getElementById("new-event-form").reset();
    const now = new Date();
    document.getElementById("event-date").value = now.toISOString().slice(0, 10);
    document.getElementById("event-time").value = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    document.getElementById("new-event-error").hidden = true;
    MNT.openModal(modal);
  });
  document.getElementById("new-event-cancel").addEventListener("click", () => MNT.closeModal(modal));

  document.getElementById("new-event-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("new-event-error");
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const driver = lookups.drivers.byId[Number(driverSelect.value)];
      const date = document.getElementById("event-date").value;
      const time = document.getElementById("event-time").value;
      const event = await API.post("/api/safety-events", {
        DriverId: Number(driverSelect.value),
        VehicleId: Number(vehicleSelect.value),
        DepotId: driver.DepotId,
        EventTypeId: Number(typeSelect.value),
        SeverityId: Number(severitySelect.value),
        EventTimestamp: `${date} ${time}:00`,
        Odometer: Number(document.getElementById("event-odometer").value),
      });
      events.push(event);
      MNT.closeModal(modal);
      MNT.toast("Safety event logged.");
      render();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

load();
