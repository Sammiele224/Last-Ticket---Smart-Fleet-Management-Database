// Certificates & Training — Safety section (COS20031.pdf mockup). See
// drivers.js for why this reuses the mnt-* styles/MNT helpers built for the
// Maintenance pages.
//
// Status has THREE states, not two: Valid / Expiring soon (within 30 days) /
// Expired. A naive `daysLeft <= 30` check (with no lower bound) would lump
// anything already expired into "Expiring soon" — this checks the sign of
// daysLeft first.
let certifications = [];
let trainingSessions = [];
let lookups = null;
let searchTerm = "";

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "certifications" });

  try {
    const [certData, trainingData, drivers, certTypes, canWrite] = await Promise.all([
      API.get("/api/driver-certifications"),
      API.get("/api/training-sessions"),
      MNT.indexBy("/api/drivers", "DriverId"),
      MNT.indexBy("/api/certifications", "CertificationId"),
      MNT.canWrite("driver-certifications"),
    ]);
    certifications = certData;
    trainingSessions = trainingData;
    lookups = { drivers, certTypes };

    document.getElementById("new-cert-btn").hidden = !canWrite;
    if (canWrite) wireNewCertModal();
  } catch (err) {
    document.getElementById("certRows").innerHTML = `<tr><td colspan="5" class="mnt-state mnt-state-error">Couldn't load certifications: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    renderCertifications();
  });
  renderCertifications();
  renderTraining();
}

function statusOf(expiryDate) {
  if (!expiryDate) return { label: "Valid", cls: "mnt-chip-ok" };
  const daysLeft = Math.floor((new Date(expiryDate) - new Date()) / 86_400_000);
  if (daysLeft < 0) return { label: "Expired", cls: "mnt-chip-bad" };
  if (daysLeft <= 30) return { label: "Expiring soon", cls: "mnt-chip-warning" };
  return { label: "Valid", cls: "mnt-chip-ok" };
}

function visibleCertifications() {
  const term = searchTerm.trim().toLowerCase();
  if (!term) return certifications;
  return certifications.filter((c) => (lookups.drivers.byId[c.DriverId]?.FullName || "").toLowerCase().includes(term));
}

function renderCertifications() {
  const rows = visibleCertifications();
  const body = document.getElementById("certRows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="5" class="mnt-state">No certifications match.</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map((c) => {
      const driver = lookups.drivers.byId[c.DriverId];
      const cert = lookups.certTypes.byId[c.CertificationId];
      const status = statusOf(c.ExpiryDate);
      return `
        <tr>
          <td>${UI.escapeHtml(driver?.FullName || `Driver #${c.DriverId}`)}</td>
          <td>${UI.escapeHtml(cert?.CertificationName || `Certification #${c.CertificationId}`)}</td>
          <td>${MNT.formatDate(c.IssueDate)}</td>
          <td>${c.ExpiryDate ? MNT.formatDate(c.ExpiryDate) : "–"}</td>
          <td><span class="mnt-chip ${status.cls}">${status.label}</span></td>
        </tr>`;
    })
    .join("");
}

function renderTraining() {
  const el = document.getElementById("trainingRows");
  if (trainingSessions.length === 0) {
    el.innerHTML = `<div class="mnt-state">No training sessions on file.</div>`;
    return;
  }
  el.innerHTML = trainingSessions
    .map((t) => {
      const driver = lookups.drivers.byId[t.DriverId];
      const chipCls = t.SessionStatus === "Completed" ? "mnt-chip-ok" : t.SessionStatus === "Scheduled" ? "mnt-chip-caution" : "mnt-chip-neutral";
      return `
        <div class="mnt-activity">
          <div class="mnt-activity-top">
            <span class="mnt-activity-title">${UI.escapeHtml(driver?.FullName || `Driver #${t.DriverId}`)} · ${UI.escapeHtml(t.SessionType)}</span>
            <span class="mnt-chip ${chipCls}">${UI.escapeHtml(t.SessionStatus)}</span>
          </div>
          <div class="mnt-activity-meta">${UI.escapeHtml(t.Reason || "")} · scheduled ${MNT.formatDate(t.ScheduledDate)}${t.CompletedDate ? ` · completed ${MNT.formatDate(t.CompletedDate)}` : ""}</div>
        </div>`;
    })
    .join("");
}

function wireNewCertModal() {
  const modal = document.getElementById("new-cert-modal");
  const driverSelect = document.getElementById("cert-driver");
  const certSelect = document.getElementById("cert-certification");
  driverSelect.innerHTML = lookups.drivers.rows
    .map((d) => `<option value="${d.DriverId}">${UI.escapeHtml(d.FullName)} — ${UI.escapeHtml(d.DriverCode)}</option>`)
    .join("");
  certSelect.innerHTML = lookups.certTypes.rows
    .map((c) => `<option value="${c.CertificationId}">${UI.escapeHtml(c.CertificationName)}</option>`)
    .join("");

  document.getElementById("new-cert-btn").addEventListener("click", () => {
    document.getElementById("new-cert-form").reset();
    document.getElementById("cert-issue-date").value = new Date().toISOString().slice(0, 10);
    document.getElementById("new-cert-error").hidden = true;
    MNT.openModal(modal);
  });
  document.getElementById("new-cert-cancel").addEventListener("click", () => MNT.closeModal(modal));

  document.getElementById("new-cert-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("new-cert-error");
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const cert = await API.post("/api/driver-certifications", {
        DriverId: Number(driverSelect.value),
        CertificationId: Number(certSelect.value),
        IssueDate: document.getElementById("cert-issue-date").value,
        ExpiryDate: document.getElementById("cert-expiry-date").value || null,
      });
      certifications.push(cert);
      MNT.closeModal(modal);
      MNT.toast("Certification added.");
      renderCertifications();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

load();
