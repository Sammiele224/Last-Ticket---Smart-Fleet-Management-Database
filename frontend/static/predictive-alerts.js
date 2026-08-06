// Predictive Alerts — page 12. See COS20031.pdf p.4 for the mockup.
//
// PredictiveAlert.ActionTaken is a free-text VARCHAR(20) with no CHECK
// constraint. The seed only ever wrote 'Acknowledged' / 'Job Created', but
// the mockup needs three states (Unactioned / Acknowledged / Resolved) and
// an Escalate action the seed vocabulary doesn't have. This page writes
// 'Acknowledged' | 'Escalated' | 'Job Created' and buckets them into the
// three tabs with bucket() below — no schema change needed, just an agreed
// vocabulary (see FRONTEND_DESIGN.md §8.2, open decision #4).

const ALERT_ICON = {
  "Engine Overheat": "🌡️",
  "Low Battery": "🔋",
  "Brake Wear": "🛑",
  "Tyre Pressure": "🛞",
  "Oil Pressure": "🛢️",
};

function bucket(actionTaken) {
  const v = (actionTaken || "").toLowerCase();
  if (v === "acknowledged" || v === "escalated") return "acknowledged";
  if (v === "job created" || v === "resolved") return "resolved";
  return "unactioned";
}

let alerts = [];
let lookups = null;
let perms = { alerts: false, jobs: false, activities: false };
let activeTab = "unactioned";
let searchTerm = "";
let currentUser = null;
let workshopFilterDepotId = null; // set when signed in as a Workshop Manager
let currentPage = 1;

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "predictive-alerts" });

  currentUser = API.currentUser();

  try {
    const [alertRows, lk, canAlerts, canJobs, canActivities] = await Promise.all([
      API.get("/api/predictive-alerts"),
      MNT.loadLookups(),
      MNT.canWrite("predictive-alerts"),
      MNT.canWrite("maintenance-jobs"),
      MNT.canWrite("maintenance-activities"),
    ]);
    alerts = alertRows;
    lookups = lk;
    perms = { alerts: canAlerts, jobs: canJobs, activities: canActivities };
  } catch (err) {
    document.getElementById("list").innerHTML = `<div class="mnt-state mnt-state-error">Couldn't load alerts: ${UI.escapeHtml(err.message)}</div>`;
    return;
  }

  if (currentUser?.role === "Workshop Manager") {
    const ws = lookups.workshops.byId[MNT.currentWorkshopId()];
    workshopFilterDepotId = ws ? ws.DepotId : null;
  }

  wireToolbar();
  wireModals();
  render();
}

function visibleAlerts() {
  let rows = alerts;
  if (workshopFilterDepotId != null) {
    rows = rows.filter((a) => lookups.vehicles.byId[a.VehicleId]?.DepotId === workshopFilterDepotId);
  }
  return rows;
}

function render() {
  const rows = visibleAlerts();
  const term = searchTerm.trim().toLowerCase();

  const filtered = rows.filter((a) => {
    if (bucket(a.ActionTaken) !== activeTab) return false;
    if (!term) return true;
    const vehicle = lookups.vehicles.byId[a.VehicleId]?.RegistrationNumber || "";
    const type = lookups.alertTypes.byId[a.AlertTypeId]?.AlertTypeName || "";
    return `${vehicle} ${type}`.toLowerCase().includes(term);
  });

  const ws = workshopFilterDepotId != null && currentUser
    ? lookups.workshops.byId[MNT.currentWorkshopId()]?.WorkshopName
    : null;
  const unactionedCount = rows.filter((a) => bucket(a.ActionTaken) === "unactioned").length;
  document.getElementById("subtitle").textContent = `${ws || "All workshops"} · ${unactionedCount} unactioned`;

  const list = document.getElementById("list");
  if (filtered.length === 0) {
    list.innerHTML = `<div class="mnt-state">No ${activeTab} alerts${term ? " match your search" : ""}.</div>`;
    currentPage = MNT.paginate(list, { id: "predictive-alerts", page: currentPage, onPageChange: changePage });
    return;
  }
  list.innerHTML = "";
  filtered.forEach((a) => list.appendChild(renderRow(a)));
  currentPage = MNT.paginate(list, { id: "predictive-alerts", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function renderRow(alert) {
  const vehicle = lookups.vehicles.byId[alert.VehicleId];
  const type = lookups.alertTypes.byId[alert.AlertTypeId];
  const icon = ALERT_ICON[type?.AlertTypeName] || "⚠️";

  const row = document.createElement("div");
  row.className = "mnt-row";
  row.dataset.alertId = alert.AlertId;
  row.innerHTML = `
    <div class="mnt-row-icon">${icon}</div>
    <div class="mnt-row-body">
      <div class="mnt-row-title">${UI.escapeHtml(type?.AlertTypeName || `Alert type #${alert.AlertTypeId}`)}</div>
      <div class="mnt-row-meta">${UI.escapeHtml(vehicle?.RegistrationNumber || `Vehicle #${alert.VehicleId}`)} · generated ${MNT.formatDateTime(alert.GeneratedAt)}</div>
    </div>
    <div class="mnt-row-actions"></div>`;
  renderRowActions(row, alert);
  return row;
}

function renderRowActions(row, alert) {
  const actions = row.querySelector(".mnt-row-actions");
  const b = bucket(alert.ActionTaken);
  const pieces = [];
  if (b === "resolved") {
    pieces.push(`<span class="mnt-row-done">✓ Job created</span>`);
  } else if (b === "acknowledged") {
    pieces.push(`<span class="mnt-row-done">✓ Acknowledged</span>`);
  } else if (perms.alerts) {
    pieces.push(`<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm" data-action="acknowledge">Acknowledge</button>`);
    pieces.push(`<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm" data-action="escalate">Escalate</button>`);
  }
  if (perms.jobs && b !== "resolved") {
    pieces.push(`<button type="button" class="mnt-btn mnt-btn-dark mnt-btn-sm" data-action="schedule">Schedule Inspection</button>`);
  }
  if (perms.alerts) {
    pieces.push(`<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm" data-action="edit">Edit</button>`);
  }
  actions.innerHTML = pieces.join("");

  actions.querySelector('[data-action="acknowledge"]')?.addEventListener("click", () => acknowledge(alert, row));
  actions.querySelector('[data-action="escalate"]')?.addEventListener("click", () => openEscalate(alert));
  actions.querySelector('[data-action="schedule"]')?.addEventListener("click", () => openSchedule(alert));
  actions.querySelector('[data-action="edit"]')?.addEventListener("click", () => editAlert(alert));
}

// Vehicles a Workshop Manager may raise an alert against. Everyone else who can
// write alerts sees the whole fleet — the API scopes reads, not this list, so
// offering a vehicle the user cannot act on would be a trap rather than a choice.
function alertVehicleOptions() {
  const rows = workshopFilterDepotId != null
    ? lookups.vehicles.rows.filter((v) => v.DepotId === workshopFilterDepotId)
    : lookups.vehicles.rows;
  return rows.map((v) => ({ value: v.VehicleId, label: v.RegistrationNumber }));
}

// Create. Same field list as the editor below, minus the status: a new alert is
// by definition unactioned, so asking would only invite it to be wrong.
function createAlert() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 16);

  MNT.openEditor({
    title: "New predictive alert",
    subtitle: "Raised manually — diagnostics normally do this automatically",
    resource: "predictive-alerts",
    // no id -> POST /api/predictive-alerts
    fields: [
      { name: "VehicleId", label: "Vehicle", type: "select", valueType: "number", required: true,
        options: alertVehicleOptions() },
      { name: "AlertTypeId", label: "Alert type", type: "select", valueType: "number", required: true,
        options: lookups.alertTypes.rows.map((t) => ({ value: t.AlertTypeId, label: t.AlertTypeName })) },
      { name: "GeneratedAt", label: "Generated at", type: "datetime-local", required: true,
        value: local, hint: "When the fault was observed, not when it is being entered." },
      // Sent, not asked for. The column's database DEFAULT is 'Acknowledged',
      // which would file a brand-new alert as already dealt with. bucket() would
      // read an unknown value as unactioned anyway, but storing the word keeps
      // the column readable in Workbench rather than relying on the frontend's
      // interpretation of a blank.
      { name: "ActionTaken", value: "Unactioned", hidden: true, submit: true },
    ],
    onSaved(created) {
      alerts.push(created);
      activeTab = "unactioned";
      document.querySelectorAll("#tabs .mnt-pill").forEach((b) =>
        b.classList.toggle("active", b.dataset.tab === "unactioned"));
      currentPage = 1;
      render();
    },
  });
}

function editAlert(alert) {
  MNT.openEditor({
    title: "Edit predictive alert",
    subtitle: `Alert #${alert.AlertId}`,
    resource: "predictive-alerts",
    id: alert.AlertId,
    record: alert,
    fields: [
      { name: "VehicleId", label: "Vehicle", type: "select", valueType: "number", required: true,
        options: lookups.vehicles.rows.map((v) => ({ value: v.VehicleId, label: v.RegistrationNumber })) },
      { name: "AlertTypeId", label: "Alert type", type: "select", valueType: "number", required: true,
        options: lookups.alertTypes.rows.map((t) => ({ value: t.AlertTypeId, label: t.AlertTypeName })) },
      { name: "GeneratedAt", label: "Generated at", type: "datetime-local", required: true },
      { name: "ActionTaken", label: "Status", type: "select", required: true,
        options: ["Unactioned", "Acknowledged", "Escalated", "Job Created", "Resolved"].map((value) => ({ value, label: value })) },
    ],
    onSaved(updated) {
      Object.assign(alert, updated);
      render();
    },
  });
}

// --- Acknowledge: instant, no modal, no page change (per the mockup) -----
async function acknowledge(alert, row) {
  const actions = row.querySelector(".mnt-row-actions");
  actions.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    await API.put(`/api/predictive-alerts/${alert.AlertId}`, { ActionTaken: "Acknowledged" });
    alert.ActionTaken = "Acknowledged";
    renderRowActions(row, alert);
    MNT.toast("Alert acknowledged");
  } catch (err) {
    actions.querySelectorAll("button").forEach((b) => (b.disabled = false));
    MNT.toast(`Couldn't acknowledge: ${err.message}`);
  }
}

// --- Escalate: confirmation modal -----------------------------------------
let escalateTarget = null;

function openEscalate(alert) {
  escalateTarget = alert;
  document.getElementById("escalate-error").hidden = true;
  MNT.openModal(document.getElementById("escalate-modal"));
}

function wireModals() {
  const escModal = document.getElementById("escalate-modal");
  document.getElementById("escalate-cancel").addEventListener("click", () => MNT.closeModal(escModal));
  document.getElementById("escalate-confirm").addEventListener("click", async () => {
    if (!escalateTarget) return;
    const errEl = document.getElementById("escalate-error");
    try {
      await API.put(`/api/predictive-alerts/${escalateTarget.AlertId}`, { ActionTaken: "Escalated" });
      escalateTarget.ActionTaken = "Escalated";
      MNT.closeModal(escModal);
      MNT.toast("Alert escalated — depot supervisor notified");
      render();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  const schedModal = document.getElementById("schedule-modal");
  document.getElementById("schedule-cancel").addEventListener("click", () => MNT.closeModal(schedModal));
  document.getElementById("schedule-form").addEventListener("submit", submitSchedule);
}

// --- Schedule Inspection: creates a MaintenanceJob (+ an Inspection
// activity carrying the "notes for mechanic", since MaintenanceJob has no
// notes column of its own) -------------------------------------------------
let scheduleTarget = null;

function openSchedule(alert) {
  scheduleTarget = alert;
  const vehicle = lookups.vehicles.byId[alert.VehicleId];
  const type = lookups.alertTypes.byId[alert.AlertTypeId];
  document.getElementById("schedule-subtitle").textContent =
    `${type?.AlertTypeName || "Alert"} · ${vehicle?.RegistrationNumber || `Vehicle #${alert.VehicleId}`}`;

  const select = document.getElementById("schedule-workshop");
  const workshopRows = lookups.workshops.rows;
  select.innerHTML = workshopRows
    .map((w) => `<option value="${w.WorkshopId}">${UI.escapeHtml(w.WorkshopName)}</option>`)
    .join("");

  const myWorkshopId = MNT.currentWorkshopId();
  if (currentUser?.role === "Workshop Manager" && myWorkshopId) {
    select.value = String(myWorkshopId);
    select.disabled = true;
  } else {
    select.disabled = false;
    // Default to the vehicle's own depot workshop when one exists.
    const match = workshopRows.find((w) => w.DepotId === vehicle?.DepotId);
    if (match) select.value = String(match.WorkshopId);
  }

  const now = new Date();
  document.getElementById("schedule-date").value = now.toISOString().slice(0, 10);
  document.getElementById("schedule-time").value = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  document.getElementById("schedule-notes").value = "";
  document.getElementById("schedule-error").hidden = true;

  MNT.openModal(document.getElementById("schedule-modal"));
}

async function submitSchedule(e) {
  e.preventDefault();
  if (!scheduleTarget) return;
  const errEl = document.getElementById("schedule-error");
  const submitBtn = e.target.querySelector('button[type="submit"]');
  submitBtn.disabled = true;

  try {
    const workshopId = Number(document.getElementById("schedule-workshop").value);
    const date = document.getElementById("schedule-date").value;
    const time = document.getElementById("schedule-time").value;
    const notes = document.getElementById("schedule-notes").value.trim();

    const job = await API.post("/api/maintenance-jobs", {
      VehicleId: scheduleTarget.VehicleId,
      WorkshopId: workshopId,
      AlertId: scheduleTarget.AlertId,
      OpenedDate: `${date} ${time}:00`,
    });

    if (perms.activities) {
      const inspectionType = lookups.activityTypes.rows.find((t) => t.ActivityTypeName === "Inspection") || lookups.activityTypes.rows[0];
      if (inspectionType) {
        try {
          await API.post("/api/maintenance-activities", {
            JobId: job.JobId,
            ActivityTypeId: inspectionType.ActivityTypeId,
            DiagnosticResult: notes || null,
            RepeatFault: false,
            WarrantyClaim: false,
          });
        } catch (err) {
          console.warn("Job created, but the Inspection activity failed:", err);
        }
      }
    }

    await API.put(`/api/predictive-alerts/${scheduleTarget.AlertId}`, { ActionTaken: "Job Created" });
    scheduleTarget.ActionTaken = "Job Created";

    MNT.closeModal(document.getElementById("schedule-modal"));
    MNT.toast("Inspection scheduled — job created");
    render();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  } finally {
    submitBtn.disabled = false;
  }
}

function wireToolbar() {
  const newBtn = document.getElementById("new-alert");
  newBtn.hidden = !perms.alerts;
  newBtn.addEventListener("click", createAlert);

  document.querySelectorAll("#tabs .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tabs .mnt-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      currentPage = 1;
      render();
    });
  });
  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    currentPage = 1;
    render();
  });
}

load();
