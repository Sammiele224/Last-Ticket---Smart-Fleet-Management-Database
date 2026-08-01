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

const SEVERITY_CHIP = {
  Low: "mnt-chip-ok",
  Medium: "mnt-chip-caution",
  High: "mnt-chip-warning",
  Critical: "mnt-chip-bad",
};

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "safety-events" });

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

    document.getElementById("new-event-btn").hidden = !canWrite;
    if (canWrite) wireNewEventModal();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="7" class="mnt-state mnt-state-error">Couldn't load safety events: ${UI.escapeHtml(err.message)}</td></tr>`;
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

function visibleEvents() {
  let rows = events;
  if (eventTypeFilter) rows = rows.filter((e) => String(e.EventTypeId) === eventTypeFilter);
  if (severityFilter) rows = rows.filter((e) => String(e.SeverityId) === severityFilter);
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
  const rows = visibleEvents();
  const cutoff = Date.now() - 7 * 24 * 3_600_000;
  const thisWeek = events.filter((e) => new Date(e.EventTimestamp).getTime() >= cutoff);
  const critical = thisWeek.filter((e) => lookups.severities.byId[e.SeverityId]?.SeverityName === "Critical").length;
  document.getElementById("subtitle").textContent = `${thisWeek.length} events this week · ${critical} critical`;

  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="7" class="mnt-state">No safety events match.</td></tr>`;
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
        </tr>`;
    })
    .join("");
}

function wireToolbar() {
  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    render();
  });
  document.getElementById("filter-event-type").addEventListener("change", (e) => {
    eventTypeFilter = e.target.value;
    render();
  });
  document.getElementById("filter-severity").addEventListener("change", (e) => {
    severityFilter = e.target.value;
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
