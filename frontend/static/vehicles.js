// Vehicles — Fleet section (COS20031.pdf mockup). See drivers.js for why
// this reuses the mnt-* styles/MNT helpers built for the Maintenance pages.

let vehicles = [];
let lookups = null;
let currentUser = null;
let depotFilterId = null;
let activeTab = "all";
let searchTerm = "";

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

    document.getElementById("new-vehicle-btn").hidden = !canWrite;
    if (canWrite) wireNewVehicleModal();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="6" class="mnt-state mnt-state-error">Couldn't load vehicles: ${UI.escapeHtml(err.message)}</td></tr>`;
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
};

function visibleVehicles() {
  let rows = depotFilterId != null ? vehicles.filter((v) => v.DepotId === depotFilterId) : vehicles;
  if (activeTab !== "all") rows = rows.filter((v) => v.Status === activeTab);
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
  document.getElementById("subtitle").textContent = `${depotName || "All depots"} · ${scoped.length} vehicles · ${inUse} in use`;

  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="6" class="mnt-state">No vehicles match.</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map((v) => {
      const category = lookups.categories.byId[v.CategoryId];
      const depot = lookups.depots.byId[v.DepotId];
      const chipCls = STATUS_CHIP[v.Status] || "mnt-chip-neutral";
      return `
        <tr class="mnt-clickable" data-vehicle-id="${v.VehicleId}">
          <td>${UI.escapeHtml(v.RegistrationNumber)}</td>
          <td>${UI.escapeHtml(category?.CategoryName || `#${v.CategoryId}`)}</td>
          <td>${UI.escapeHtml([v.Manufacturer, v.Model].filter(Boolean).join(" ") || "–")}</td>
          <td>${Number(v.Odometer).toLocaleString()} km</td>
          <td><span class="mnt-chip ${chipCls}">${UI.escapeHtml(v.Status)}</span></td>
          <td>${UI.escapeHtml(depot?.DepotName || `#${v.DepotId}`)}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll("tr[data-vehicle-id]").forEach((tr) => {
    tr.addEventListener("click", () => openVehicleDetail(Number(tr.dataset.vehicleId)));
  });
}

function wireToolbar() {
  document.querySelectorAll("#tabs .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tabs .mnt-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      render();
    });
  });
  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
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

  document.getElementById("detail-registration").textContent = vehicle.RegistrationNumber;
  document.getElementById("detail-sub").textContent = `${category?.CategoryName || `Category #${vehicle.CategoryId}`} · ${depot?.DepotName || `Depot #${vehicle.DepotId}`}`;
  document.getElementById("detail-fields").innerHTML = `
    <div class="mnt-activity"><div class="mnt-activity-top"><span>VIN</span><span>${UI.escapeHtml(vehicle.VIN)}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Manufacturer / Model</span><span>${UI.escapeHtml([vehicle.Manufacturer, vehicle.Model].filter(Boolean).join(" ") || "–")}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Manufacture year</span><span>${vehicle.ManufactureYear ?? "–"}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Odometer</span><span>${Number(vehicle.Odometer).toLocaleString()} km</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Status</span><span><span class="mnt-chip ${STATUS_CHIP[vehicle.Status] || "mnt-chip-neutral"}">${UI.escapeHtml(vehicle.Status)}</span></span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>In fleet since</span><span>${MNT.formatDate(vehicle.CreatedAt)}</span></div></div>`;

  MNT.openModal(document.getElementById("vehicle-detail-modal"));
}

function wireDetailModal() {
  document.getElementById("vehicle-detail-close").addEventListener("click", () => {
    MNT.closeModal(document.getElementById("vehicle-detail-modal"));
  });
}

load();
