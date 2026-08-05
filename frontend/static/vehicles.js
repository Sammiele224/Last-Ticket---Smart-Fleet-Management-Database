// Vehicles — Fleet section (COS20031.pdf mockup). See drivers.js for why
// this reuses the mnt-* styles/MNT helpers built for the Maintenance pages.

let vehicles = [];
let lookups = null;
let currentUser = null;
let depotFilterId = null;
let activeTab = "all";
let searchTerm = "";
let canWriteVehicles = false;
let currentPage = 1;

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "vehicles" });

  currentUser = API.currentUser();
  if (currentUser?.role === "Depot Manager") {
    depotFilterId = currentUser?.scope?.depot_id ?? null;
  }

  try {
    const [vehicleRows, depots, categories, canWrite] = await Promise.all([
      API.get("/api/vehicles"),
      MNT.indexBy("/api/depots", "DepotId"),
      MNT.indexBy("/api/vehicle-categories", "CategoryId"),
      MNT.canWrite("vehicles"),
    ]);
    vehicles = vehicleRows;
    lookups = { depots, categories };

    canWriteVehicles = canWrite;
    document.getElementById("new-vehicle-btn").hidden = !canWrite;
    if (canWrite) wireNewVehicleModal();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="8" class="mnt-state mnt-state-error">Couldn't load vehicles: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  wireToolbar();
  wireDetailModal();
  render();
}

const STATUS_CHIP = {
  Available: "mnt-chip-ok",
  "In Use": "mnt-chip-warning",
  Maintenance: "mnt-chip-bad",
  "Awaiting Inspection": "mnt-chip-caution",
  Retired: "mnt-chip-neutral",
};

// Mirrors the VehicleServiceStatus view (db/init/05_service_schedule.sql):
// a service is due on whichever comes first, distance or time. Computed here
// rather than fetched because both inputs are already on the page.
const SERVICE_SOON_DAYS = 30;
const SERVICE_SOON_KM = 2000;

function serviceStateOf(v) {
  if (v.Status === "Retired") return { label: "–", cls: "mnt-chip-neutral", rank: 3 };
  const cat = lookups.categories.byId[v.CategoryId];
  if (!cat || !v.LastServiceDate) return { label: "Unknown", cls: "mnt-chip-neutral", rank: 2 };
  const due = new Date(v.LastServiceDate);
  due.setDate(due.getDate() + Number(cat.ServiceIntervalDays || 365));
  const days = Math.floor((due - new Date()) / 86_400_000);
  const km = Number(v.LastServiceOdometer || 0) + Number(cat.ServiceIntervalKm || 20000) - Number(v.Odometer);
  if (days < 0 || km <= 0) return { label: "Overdue", cls: "mnt-chip-bad", rank: 0 };
  if (days < SERVICE_SOON_DAYS || km <= SERVICE_SOON_KM) {
    return { label: `Due in ${days}d`, cls: "mnt-chip-caution", rank: 1 };
  }
  return { label: "OK", cls: "mnt-chip-ok", rank: 2 };
}

function visibleVehicles() {
  let rows = depotFilterId != null ? vehicles.filter((v) => v.DepotId === depotFilterId) : vehicles;
  if (activeTab === "service-due") rows = rows.filter((v) => serviceStateOf(v).label === "Overdue");
  else if (activeTab !== "all") rows = rows.filter((v) => v.Status === activeTab);
  const term = searchTerm.trim().toLowerCase();
  if (term) {
    rows = rows.filter(
      (v) =>
        v.RegistrationNumber.toLowerCase().includes(term) ||
        (v.Manufacturer || "").toLowerCase().includes(term) ||
        (v.Model || "").toLowerCase().includes(term)
    );
  }
  return rows;
}

function render() {
  const rows = visibleVehicles();
  const scoped = depotFilterId != null ? vehicles.filter((v) => v.DepotId === depotFilterId) : vehicles;
  const inUse = scoped.filter((v) => v.Status === "In Use").length;
  const depotName = depotFilterId != null ? lookups.depots.byId[depotFilterId]?.DepotName : null;
  const overdue = scoped.filter((v) => serviceStateOf(v).label === "Overdue").length;
  document.getElementById("subtitle").textContent = `${depotName || "All depots"} · ${scoped.length} vehicles · ${inUse} in use · ${overdue} service overdue`;

  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="8" class="mnt-state">No vehicles match.</td></tr>`;
    currentPage = MNT.paginate(body, { id: "vehicles", page: currentPage, onPageChange: changePage });
    return;
  }
  body.innerHTML = rows
    .map((v) => {
      const category = lookups.categories.byId[v.CategoryId];
      const depot = lookups.depots.byId[v.DepotId];
      const chipCls = STATUS_CHIP[v.Status] || "mnt-chip-neutral";
      const svc = serviceStateOf(v);
      return `
        <tr class="mnt-clickable" data-vehicle-id="${v.VehicleId}">
          <td>${UI.escapeHtml(v.RegistrationNumber)}</td>
          <td>${UI.escapeHtml(category?.CategoryName || `#${v.CategoryId}`)}</td>
          <td>${UI.escapeHtml([v.Manufacturer, v.Model].filter(Boolean).join(" ") || "–")}</td>
          <td>${Number(v.Odometer).toLocaleString()} km</td>
          <td><span class="mnt-chip ${chipCls}">${UI.escapeHtml(v.Status)}</span></td>
          <td><span class="mnt-chip ${svc.cls}">${UI.escapeHtml(svc.label)}</span></td>
          <td>${UI.escapeHtml(depot?.DepotName || `#${v.DepotId}`)}</td>
          <td class="mnt-actions-cell">${canWriteVehicles ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-vehicle" data-id="${v.VehicleId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll("tr[data-vehicle-id]").forEach((tr) => {
    tr.addEventListener("click", () => openVehicleDetail(Number(tr.dataset.vehicleId)));
  });
  body.querySelectorAll(".edit-vehicle").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const vehicle = vehicles.find((v) => v.VehicleId === Number(button.dataset.id));
      if (vehicle) editVehicle(vehicle);
    });
  });
  currentPage = MNT.paginate(body, { id: "vehicles", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function editVehicle(vehicle) {
  const depotLocked = currentUser?.role === "Depot Manager";
  MNT.openEditor({
    title: `Edit ${vehicle.RegistrationNumber}`,
    subtitle: depotLocked ? "Depot scope is fixed by your role." : "Update the vehicle record.",
    resource: "vehicles",
    id: vehicle.VehicleId,
    record: vehicle,
    fields: [
      { name: "RegistrationNumber", label: "Registration number", required: true },
      { name: "VIN", label: "VIN", required: true },
      { name: "CategoryId", label: "Category", type: "select", valueType: "number", required: true,
        options: lookups.categories.rows.map((c) => ({ value: c.CategoryId, label: c.CategoryName })) },
      { name: "Manufacturer", label: "Manufacturer", nullable: true },
      { name: "Model", label: "Model", nullable: true },
      { name: "ManufactureYear", label: "Manufacture year", type: "number", min: 1900, max: 2100, nullable: true },
      { name: "Odometer", label: "Odometer (km)", type: "number", min: 0, required: true },
      { name: "Status", label: "Status", type: "select", required: true,
        options: ["Available", "In Use", "Maintenance", "Awaiting Inspection", "Retired"].map((value) => ({ value, label: value })) },
      { name: "DepotId", label: "Depot", type: "select", valueType: "number", required: true, disabled: depotLocked,
        hint: depotLocked ? "Depot Managers cannot move records outside their assigned depot." : "",
        options: lookups.depots.rows.map((d) => ({ value: d.DepotId, label: d.DepotName })) },
    ],
    onSaved(updated) {
      Object.assign(vehicle, updated);
      render();
      if (!document.getElementById("vehicle-detail-modal").hidden) openVehicleDetail(vehicle.VehicleId);
    },
  });
}

function wireToolbar() {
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

function wireNewVehicleModal() {
  const modal = document.getElementById("new-vehicle-modal");
  const categorySelect = document.getElementById("vehicle-category");
  const depotSelect = document.getElementById("vehicle-depot");
  categorySelect.innerHTML = lookups.categories.rows
    .map((c) => `<option value="${c.CategoryId}">${UI.escapeHtml(c.CategoryName)}</option>`)
    .join("");
  depotSelect.innerHTML = lookups.depots.rows
    .map((d) => `<option value="${d.DepotId}">${UI.escapeHtml(d.DepotName)}</option>`)
    .join("");

  document.getElementById("new-vehicle-btn").addEventListener("click", () => {
    document.getElementById("new-vehicle-form").reset();
    if (currentUser?.role === "Depot Manager" && depotFilterId != null) {
      depotSelect.value = String(depotFilterId);
      depotSelect.disabled = true;
    } else {
      depotSelect.disabled = false;
    }
    document.getElementById("new-vehicle-error").hidden = true;
    MNT.openModal(modal);
  });
  document.getElementById("new-vehicle-cancel").addEventListener("click", () => MNT.closeModal(modal));

  document.getElementById("new-vehicle-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("new-vehicle-error");
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const year = document.getElementById("vehicle-year").value;
      const vehicle = await API.post("/api/vehicles", {
        RegistrationNumber: document.getElementById("vehicle-registration").value,
        VIN: document.getElementById("vehicle-vin").value,
        CategoryId: Number(categorySelect.value),
        Manufacturer: document.getElementById("vehicle-manufacturer").value || null,
        Model: document.getElementById("vehicle-model").value || null,
        ManufactureYear: year ? Number(year) : null,
        Odometer: Number(document.getElementById("vehicle-odometer").value || 0),
        Status: document.getElementById("vehicle-status").value,
        DepotId: Number(depotSelect.value),
      });
      vehicles.push(vehicle);
      MNT.closeModal(modal);
      MNT.toast(`${vehicle.RegistrationNumber} added.`);
      render();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

function openVehicleDetail(vehicleId) {
  const vehicle = vehicles.find((v) => v.VehicleId === vehicleId);
  if (!vehicle) return;
  const category = lookups.categories.byId[vehicle.CategoryId];
  const depot = lookups.depots.byId[vehicle.DepotId];
  const svc = serviceStateOf(vehicle);

  document.getElementById("detail-registration").textContent = vehicle.RegistrationNumber;
  document.getElementById("detail-sub").textContent = `${category?.CategoryName || `Category #${vehicle.CategoryId}`} · ${depot?.DepotName || `Depot #${vehicle.DepotId}`}`;
  document.getElementById("detail-fields").innerHTML = `
    <div class="mnt-activity"><div class="mnt-activity-top"><span>VIN</span><span>${UI.escapeHtml(vehicle.VIN)}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Manufacturer / Model</span><span>${UI.escapeHtml([vehicle.Manufacturer, vehicle.Model].filter(Boolean).join(" ") || "–")}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Manufacture year</span><span>${vehicle.ManufactureYear ?? "–"}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Odometer</span><span>${Number(vehicle.Odometer).toLocaleString()} km</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Status</span><span><span class="mnt-chip ${STATUS_CHIP[vehicle.Status] || "mnt-chip-neutral"}">${UI.escapeHtml(vehicle.Status)}</span></span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Last serviced</span><span>${vehicle.LastServiceDate ? `${MNT.formatDate(vehicle.LastServiceDate)} at ${Number(vehicle.LastServiceOdometer || 0).toLocaleString()} km` : "–"}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Service</span><span><span class="mnt-chip ${svc.cls}">${UI.escapeHtml(svc.label)}</span></span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>In fleet since</span><span>${MNT.formatDate(vehicle.CreatedAt)}</span></div></div>`;

  // Retiring is a status change, never a delete: the vehicle's jobs, incidents
  // and assignments are history that has to stay readable.
  const retireBtn = document.getElementById("vehicle-retire-btn");
  retireBtn.hidden = !canWriteVehicles || vehicle.Status === "Retired";
  retireBtn.onclick = async () => {
    if (!confirm(`Retire ${vehicle.RegistrationNumber}? It stays in the records but can no longer be assigned.`)) return;
    retireBtn.disabled = true;
    try {
      const updated = await API.put(`/api/vehicles/${vehicle.VehicleId}`, { Status: "Retired" });
      Object.assign(vehicle, updated);
      MNT.closeModal(document.getElementById("vehicle-detail-modal"));
      MNT.toast(`${vehicle.RegistrationNumber} retired.`);
      render();
    } catch (err) {
      alert(err.message);
    } finally {
      retireBtn.disabled = false;
    }
  };

  const editBtn = document.getElementById("vehicle-edit-btn");
  editBtn.hidden = !canWriteVehicles;
  editBtn.onclick = () => editVehicle(vehicle);

  MNT.openModal(document.getElementById("vehicle-detail-modal"));
}

function wireDetailModal() {
  document.getElementById("vehicle-detail-close").addEventListener("click", () => {
    MNT.closeModal(document.getElementById("vehicle-detail-modal"));
  });
}

load();
