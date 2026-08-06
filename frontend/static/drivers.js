// Drivers — Fleet section (COS20031.pdf mockup). Reuses the mnt-* styles and
// MNT helpers built for the Maintenance pages — that infra (toast, modal
// open/close, indexBy, canWrite) is generic page plumbing, not
// maintenance-specific, so there's no reason to fork it for Fleet pages.
//
// "Blocked" isn't a schema value — the real column is Driver.OperationalStatus
// ('Eligible' | 'Suspended'). We treat a driver as blocked for assignment
// when OperationalStatus is 'Suspended' OR their latest DriverSafetyScore is
// <= 50, mirroring the business rule described in the COS20031.pdf mockup.
const BLOCK_SCORE_THRESHOLD = 50;

let drivers = [];
let lookups = null;
let scoresByDriver = new Map(); // DriverId -> latest DriverSafetyScore row
let currentUser = null;
let depotFilterId = null;
let activeTab = "all";
let searchTerm = "";
let canWriteDrivers = false;
let currentPage = 1;

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "drivers" });

  currentUser = API.currentUser();
  if (currentUser?.role === "Depot Manager" || currentUser?.role === "Driver") {
    depotFilterId = currentUser?.scope?.depot_id ?? null;
  }

  try {
    const [driverRows, depots, certifications, driverCerts, scores, assignments, vehicles, canWrite] = await Promise.all([
      API.get("/api/drivers"),
      MNT.indexBy("/api/depots", "DepotId"),
      MNT.indexBy("/api/certifications", "CertificationId"),
      MNT.indexBy("/api/driver-certifications", "DriverCertId"),
      MNT.indexBy("/api/driver-safety-scores", "ScoreId"),
      MNT.indexBy("/api/vehicle-assignments", "AssignmentId"),
      MNT.indexBy("/api/vehicles", "VehicleId"),
      MNT.canWrite("drivers"),
    ]);
    drivers = driverRows;
    lookups = { depots, certifications, driverCerts, assignments, vehicles };

    scoresByDriver = new Map();
    for (const s of scores.rows) {
      const prev = scoresByDriver.get(s.DriverId);
      if (!prev || s.ScoreYear > prev.ScoreYear || (s.ScoreYear === prev.ScoreYear && s.ScoreMonth > prev.ScoreMonth)) {
        scoresByDriver.set(s.DriverId, s);
      }
    }

    canWriteDrivers = canWrite;
    document.getElementById("new-driver-btn").hidden = !canWrite;
    if (canWrite) wireNewDriverModal();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="6" class="mnt-state mnt-state-error">Couldn't load drivers: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  wireToolbar();
  wireDetailModal();
  render();
}

function isBlocked(driver) {
  const score = scoresByDriver.get(driver.DriverId);
  return driver.OperationalStatus === "Suspended" || (score && Number(score.Score) <= BLOCK_SCORE_THRESHOLD);
}

function visibleDrivers() {
  let rows = depotFilterId != null ? drivers.filter((d) => d.DepotId === depotFilterId) : drivers;
  if (activeTab === "eligible") rows = rows.filter((d) => d.OperationalStatus !== "Suspended");
  if (activeTab === "suspended") rows = rows.filter((d) => d.OperationalStatus === "Suspended");
  const term = searchTerm.trim().toLowerCase();
  if (term) {
    rows = rows.filter(
      (d) => d.FullName.toLowerCase().includes(term) || d.DriverCode.toLowerCase().includes(term)
    );
  }
  return rows;
}

function render() {
  const rows = visibleDrivers();
  const scoped = depotFilterId != null ? drivers.filter((d) => d.DepotId === depotFilterId) : drivers;
  const suspended = scoped.filter((d) => d.OperationalStatus === "Suspended").length;
  const depotName = depotFilterId != null ? lookups.depots.byId[depotFilterId]?.DepotName : null;
  document.getElementById("subtitle").textContent = `${depotName || "All depots"} · ${scoped.length} drivers · ${suspended} suspended`;

  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="6" class="mnt-state">No drivers match.</td></tr>`;
    currentPage = MNT.paginate(body, { id: "drivers", page: currentPage, onPageChange: changePage });
    return;
  }
  body.innerHTML = rows
    .map((d) => {
      const depot = lookups.depots.byId[d.DepotId];
      const score = scoresByDriver.get(d.DriverId);
      const blocked = isBlocked(d);
      return `
        <tr class="mnt-clickable" data-driver-id="${d.DriverId}">
          <td>${UI.escapeHtml(d.DriverCode)}</td>
          <td>${UI.escapeHtml(d.FullName)}</td>
          <td>${UI.escapeHtml(depot?.DepotName || `#${d.DepotId}`)}</td>
          <td><span class="mnt-chip ${blocked ? "mnt-chip-bad" : "mnt-chip-ok"}">${UI.escapeHtml(d.OperationalStatus)}</span></td>
          <td>${score ? Math.round(Number(score.Score)) : "–"}</td>
          <td class="mnt-actions-cell">${canWriteDrivers ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-driver" data-id="${d.DriverId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll("tr[data-driver-id]").forEach((tr) => {
    tr.addEventListener("click", () => openDriverDetail(Number(tr.dataset.driverId)));
  });
  body.querySelectorAll(".edit-driver").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const driver = drivers.find((d) => d.DriverId === Number(button.dataset.id));
      if (driver) editDriver(driver);
    });
  });
  currentPage = MNT.paginate(body, { id: "drivers", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function editDriver(driver) {
  const depotLocked = currentUser?.role === "Depot Manager";
  MNT.openEditor({
    title: `Edit ${driver.FullName}`,
    subtitle: depotLocked ? "Depot scope is fixed by your role." : `Driver ${driver.DriverCode}`,
    resource: "drivers",
    id: driver.DriverId,
    record: driver,
    fields: [
      { name: "FullName", label: "Full name", required: true },
      { name: "DriverCode", label: "Driver code", required: true },
      { name: "PhoneNumber", label: "Phone", nullable: true },
      { name: "Email", label: "Email", type: "email", nullable: true },
      { name: "EmergencyContactName", label: "Emergency contact", nullable: true },
      { name: "EmergencyContactPhone", label: "Emergency phone", nullable: true },
      { name: "EmploymentStatus", label: "Employment status", type: "select", required: true,
        options: ["Active", "Inactive"].map((value) => ({ value, label: value })) },
      { name: "OperationalStatus", label: "Operational status", type: "select", required: true,
        options: ["Eligible", "Suspended"].map((value) => ({ value, label: value })) },
      { name: "DepotId", label: "Depot", type: "select", valueType: "number", required: true, disabled: depotLocked,
        hint: depotLocked ? "Depot Managers cannot move drivers outside their assigned depot." : "",
        options: lookups.depots.rows.map((d) => ({ value: d.DepotId, label: d.DepotName })) },
    ],
    onSaved(updated) {
      Object.assign(driver, updated);
      render();
      if (!document.getElementById("driver-detail-modal").hidden) openDriverDetail(driver.DriverId);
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

function wireNewDriverModal() {
  const modal = document.getElementById("new-driver-modal");
  const depotSelect = document.getElementById("driver-depot");
  depotSelect.innerHTML = lookups.depots.rows
    .map((d) => `<option value="${d.DepotId}">${UI.escapeHtml(d.DepotName)}</option>`)
    .join("");

  document.getElementById("new-driver-btn").addEventListener("click", () => {
    document.getElementById("new-driver-form").reset();
    if (currentUser?.role === "Depot Manager" && depotFilterId != null) {
      depotSelect.value = String(depotFilterId);
      depotSelect.disabled = true;
    } else {
      depotSelect.disabled = false;
    }
    document.getElementById("new-driver-error").hidden = true;
    MNT.openModal(modal);
  });
  document.getElementById("new-driver-cancel").addEventListener("click", () => MNT.closeModal(modal));

  document.getElementById("new-driver-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("new-driver-error");
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const driver = await API.post("/api/drivers", {
        FullName: document.getElementById("driver-name").value,
        DriverCode: document.getElementById("driver-code").value,
        PhoneNumber: document.getElementById("driver-phone").value || null,
        Email: document.getElementById("driver-email").value || null,
        EmergencyContactName: document.getElementById("driver-emergency-name").value || null,
        EmergencyContactPhone: document.getElementById("driver-emergency-phone").value || null,
        OperationalStatus: document.getElementById("driver-operational-status").value,
        DepotId: Number(depotSelect.value),
      });
      drivers.push(driver);
      MNT.closeModal(modal);
      MNT.toast(`${driver.FullName} added.`);
      render();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

function certRow(driverCert) {
  const cert = lookups.certifications.byId[driverCert.CertificationId];
  const name = cert?.CertificationName || `Certification #${driverCert.CertificationId}`;
  const today = new Date();
  let chip = { label: "Valid", cls: "mnt-chip-ok" };
  if (driverCert.ExpiryDate) {
    const expiry = new Date(driverCert.ExpiryDate);
    const daysLeft = Math.floor((expiry - today) / 86_400_000);
    if (daysLeft < 0) chip = { label: "Expired", cls: "mnt-chip-bad" };
    else if (daysLeft <= 30) chip = { label: `Expires in ${daysLeft}d`, cls: "mnt-chip-warning" };
  }
  return `
    <div class="mnt-row">
      <div class="mnt-row-icon">🎓</div>
      <div class="mnt-row-body">
        <div class="mnt-row-title">${UI.escapeHtml(name)}</div>
        <div class="mnt-row-meta">${driverCert.ExpiryDate ? `Expires ${MNT.formatDate(driverCert.ExpiryDate)}` : "No expiry"}</div>
      </div>
      <div class="mnt-row-actions"><span class="mnt-chip ${chip.cls}">${chip.label}</span></div>
    </div>`;
}

function currentAssignment(driverId) {
  const now = Date.now();
  return lookups.assignments.rows
    .filter((a) => a.DriverId === driverId && (!a.EndDatetime || new Date(a.EndDatetime).getTime() > now))
    .sort((a, b) => new Date(b.StartDatetime) - new Date(a.StartDatetime))[0] || null;
}

function openDriverDetail(driverId) {
  const driver = drivers.find((d) => d.DriverId === driverId);
  if (!driver) return;
  const depot = lookups.depots.byId[driver.DepotId];
  const score = scoresByDriver.get(driverId);
  const blocked = isBlocked(driver);

  document.getElementById("detail-name").textContent = driver.FullName;
  document.getElementById("detail-sub").textContent = `${driver.DriverCode} · ${depot?.DepotName || `Depot #${driver.DepotId}`}`;
  document.getElementById("detail-score").textContent = score ? Math.round(Number(score.Score)) : "–";
  document.getElementById("detail-employment").textContent = driver.EmploymentStatus;

  const banner = document.getElementById("detail-blocked-banner");
  if (blocked) {
    banner.hidden = false;
    banner.innerHTML = `🔒 <div><strong>Blocked from new assignments.</strong> ${
      driver.OperationalStatus === "Suspended"
        ? "Operational status is Suspended."
        : `Safety score ${Math.round(Number(score.Score))} is at or below ${BLOCK_SCORE_THRESHOLD}.`
    }</div>`;
  } else {
    banner.hidden = true;
  }

  document.getElementById("detail-profile").innerHTML = `
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Phone</span><span>${UI.escapeHtml(driver.PhoneNumber || "–")}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Email</span><span>${UI.escapeHtml(driver.Email || "–")}</span></div></div>
    <div class="mnt-activity"><div class="mnt-activity-top"><span>Emergency contact</span><span>${UI.escapeHtml(driver.EmergencyContactName || "–")}${driver.EmergencyContactPhone ? ` · ${UI.escapeHtml(driver.EmergencyContactPhone)}` : ""}</span></div></div>`;

  const certs = lookups.driverCerts.rows.filter((c) => c.DriverId === driverId);
  document.getElementById("detail-certifications").innerHTML = certs.length
    ? certs.map(certRow).join("")
    : `<div class="mnt-state">No certifications on file.</div>`;

  const assignment = currentAssignment(driverId);
  const assignEl = document.getElementById("detail-assignment");
  if (assignment) {
    const vehicle = lookups.vehicles.byId[assignment.VehicleId];
    assignEl.innerHTML = `
      <div class="mnt-activity"><div class="mnt-activity-top"><span>Vehicle</span><span>${UI.escapeHtml(vehicle?.RegistrationNumber || `#${assignment.VehicleId}`)}</span></div></div>
      <div class="mnt-activity"><div class="mnt-activity-top"><span>Since</span><span>${MNT.formatDateTime(assignment.StartDatetime)}</span></div></div>
      <div class="mnt-activity"><div class="mnt-activity-top"><span>Until</span><span>${assignment.EndDatetime ? MNT.formatDateTime(assignment.EndDatetime) : "Ongoing"}</span></div></div>`;
  } else {
    assignEl.innerHTML = `<div class="mnt-state">No active assignment.</div>`;
  }

  const editBtn = document.getElementById("driver-edit-btn");
  editBtn.hidden = !canWriteDrivers;
  editBtn.onclick = () => editDriver(driver);

  wireDeactivate(driver);
  wireDelete(driver);

  MNT.openModal(document.getElementById("driver-detail-modal"));
}

// Deactivating is the ordinary way a driver leaves: EmploymentStatus is what
// validate_vehicle_assignment reads, so an Inactive driver stops being
// assignable while every event, score and assignment they appear in stays
// exactly where it was.
function wireDeactivate(driver) {
  const btn = document.getElementById("driver-deactivate-btn");
  const inactive = driver.EmploymentStatus !== "Active";
  btn.hidden = !canWriteDrivers;
  btn.textContent = inactive ? "Reactivate" : "Deactivate";
  btn.onclick = async () => {
    const next = inactive ? "Active" : "Inactive";
    if (!inactive && !confirm(`Deactivate ${driver.FullName}? They keep all their records but can no longer be assigned a vehicle.`)) return;
    btn.disabled = true;
    try {
      const updated = await API.put(`/api/drivers/${driver.DriverId}`, { EmploymentStatus: next });
      Object.assign(driver, updated);
      MNT.toast(`${driver.FullName} ${next === "Active" ? "reactivated" : "deactivated"}.`);
      render();
      openDriverDetail(driver.DriverId);
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
    }
  };
}

// Delete asks the API what it would cost before offering it. The confirmation
// names the rows that would go and the login that would be closed, because
// "are you sure?" about an unknown blast radius is not consent — and when the
// driver has history the button explains why deactivating is the real answer.
function wireDelete(driver) {
  const btn = document.getElementById("driver-delete-btn");
  btn.hidden = !canWriteDrivers;
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      const impact = await API.get(`/api/drivers/${driver.DriverId}/deletion-impact`);
      if (!impact.can_delete) {
        alert(`${driver.FullName} cannot be deleted.\n\n${impact.reason}`);
        return;
      }
      const losses = (impact.will_delete || [])
        .map((x) => `• ${x.count} ${x.what}${x.count === 1 ? "" : "s"}`)
        .join("\n");
      const user = impact.linked_user ? `\n\nThe linked login "${impact.linked_user}" will be closed.` : "";
      const body = losses ? `\n\nThis also removes:\n${losses}` : "";
      if (!confirm(`Delete ${driver.FullName} (${driver.DriverCode}) permanently?${body}${user}\n\nThis cannot be undone.`)) return;

      await API.del(`/api/drivers/${driver.DriverId}`);
      drivers = drivers.filter((d) => d.DriverId !== driver.DriverId);
      MNT.closeModal(document.getElementById("driver-detail-modal"));
      MNT.toast(`${driver.FullName} deleted.`);
      render();
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
    }
  };
}

function wireDetailModal() {
  document.getElementById("driver-detail-close").addEventListener("click", () => {
    MNT.closeModal(document.getElementById("driver-detail-modal"));
  });
}

load();
