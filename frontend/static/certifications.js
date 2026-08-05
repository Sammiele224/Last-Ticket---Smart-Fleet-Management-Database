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
let activeTab = "all"; // all | valid | expiring | expired
let canWriteCertifications = false;
let canWriteTraining = false;
let certificationPage = 1;
let trainingPage = 1;

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "certifications" });

  try {
    const [certData, trainingData, drivers, certTypes, canWrite, canWriteTrainingSessions] = await Promise.all([
      API.get("/api/driver-certifications"),
      API.get("/api/training-sessions"),
      MNT.indexBy("/api/drivers", "DriverId"),
      MNT.indexBy("/api/certifications", "CertificationId"),
      MNT.canWrite("driver-certifications"),
      MNT.canWrite("training-sessions"),
    ]);
    certifications = certData;
    trainingSessions = trainingData;
    lookups = { drivers, certTypes };

    canWriteCertifications = canWrite;
    canWriteTraining = canWriteTrainingSessions;
    document.getElementById("new-cert-btn").hidden = !canWrite;
    if (canWrite) wireNewCertModal();
  } catch (err) {
    document.getElementById("certRows").innerHTML = `<tr><td colspan="6" class="mnt-state mnt-state-error">Couldn't load certifications: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    certificationPage = 1;
    renderCertifications();
  });
  document.querySelectorAll("#tabs .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tabs .mnt-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      certificationPage = 1;
      renderCertifications();
    });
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

// Tabs reuse statusOf() rather than re-deriving the thresholds, so a change to
// the "expiring soon" window moves the chips and the filter together.
function visibleCertifications() {
  let rows = certifications;
  if (activeTab !== "all") {
    const wanted = { valid: "Valid", expiring: "Expiring soon", expired: "Expired" }[activeTab];
    rows = rows.filter((c) => statusOf(c.ExpiryDate).label === wanted);
  }
  const term = searchTerm.trim().toLowerCase();
  if (!term) return rows;
  return rows.filter((c) => (lookups.drivers.byId[c.DriverId]?.FullName || "").toLowerCase().includes(term));
}

function renderCertifications() {
  const rows = visibleCertifications();
  const tally = certifications.reduce((acc, c) => {
    acc[statusOf(c.ExpiryDate).label] = (acc[statusOf(c.ExpiryDate).label] || 0) + 1;
    return acc;
  }, {});
  document.getElementById("subtitle").textContent =
    `${certifications.length} certifications · ${tally["Valid"] || 0} valid · ${tally["Expiring soon"] || 0} expiring soon · ${tally["Expired"] || 0} expired`;
  const body = document.getElementById("certRows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="6" class="mnt-state">No certifications match.</td></tr>`;
    certificationPage = MNT.paginate(body, { id: "driver-certifications", page: certificationPage, onPageChange: changeCertificationPage });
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
          <td class="mnt-actions-cell">${canWriteCertifications ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-certification" data-id="${c.DriverCertId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll(".edit-certification").forEach((button) => {
    button.addEventListener("click", () => {
      const certification = certifications.find((c) => c.DriverCertId === Number(button.dataset.id));
      if (certification) editCertification(certification);
    });
  });
  certificationPage = MNT.paginate(body, { id: "driver-certifications", page: certificationPage, onPageChange: changeCertificationPage });
}

function changeCertificationPage(page) {
  certificationPage = page;
  renderCertifications();
}

function editCertification(certification) {
  MNT.openEditor({
    title: "Edit driver certification",
    resource: "driver-certifications",
    id: certification.DriverCertId,
    record: certification,
    fields: [
      { name: "DriverId", label: "Driver", type: "select", valueType: "number", required: true,
        options: lookups.drivers.rows.map((d) => ({ value: d.DriverId, label: `${d.FullName} · ${d.DriverCode}` })) },
      { name: "CertificationId", label: "Certification", type: "select", valueType: "number", required: true,
        options: lookups.certTypes.rows.map((c) => ({ value: c.CertificationId, label: c.CertificationName })) },
      { name: "IssueDate", label: "Issue date", type: "date", required: true },
      { name: "ExpiryDate", label: "Expiry date", type: "date", nullable: true },
    ],
    onSaved(updated) {
      Object.assign(certification, updated);
      renderCertifications();
    },
  });
}

function renderTraining() {
  const el = document.getElementById("trainingRows");
  if (trainingSessions.length === 0) {
    el.innerHTML = `<div class="mnt-state">No training sessions on file.</div>`;
    trainingPage = MNT.paginate(el, { id: "training-sessions", page: trainingPage, onPageChange: changeTrainingPage });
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
            <div class="mnt-row-actions">
              <span class="mnt-chip ${chipCls}">${UI.escapeHtml(t.SessionStatus)}</span>
              ${canWriteTraining ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-training" data-id="${t.SessionId}">Edit</button>` : ""}
            </div>
          </div>
          <div class="mnt-activity-meta">${UI.escapeHtml(t.Reason || "")} · scheduled ${MNT.formatDate(t.ScheduledDate)}${t.CompletedDate ? ` · completed ${MNT.formatDate(t.CompletedDate)}` : ""}</div>
        </div>`;
    })
    .join("");
  el.querySelectorAll(".edit-training").forEach((button) => {
    button.addEventListener("click", () => {
      const session = trainingSessions.find((t) => t.SessionId === Number(button.dataset.id));
      if (session) editTraining(session);
    });
  });
  trainingPage = MNT.paginate(el, { id: "training-sessions", page: trainingPage, onPageChange: changeTrainingPage });
}

function changeTrainingPage(page) {
  trainingPage = page;
  renderTraining();
}

function editTraining(session) {
  MNT.openEditor({
    title: "Edit training session",
    resource: "training-sessions",
    id: session.SessionId,
    record: session,
    fields: [
      { name: "DriverId", label: "Driver", type: "select", valueType: "number", required: true,
        options: lookups.drivers.rows.map((d) => ({ value: d.DriverId, label: `${d.FullName} · ${d.DriverCode}` })) },
      { name: "SessionType", label: "Session type", required: true },
      { name: "Reason", label: "Reason", type: "textarea", nullable: true },
      { name: "ScheduledDate", label: "Scheduled date", type: "date", nullable: true },
      { name: "CompletedDate", label: "Completed date", type: "date", nullable: true },
      { name: "SessionStatus", label: "Status", type: "select", required: true,
        options: ["Scheduled", "Completed", "Cancelled"].map((value) => ({ value, label: value })) },
    ],
    onSaved(updated) {
      Object.assign(session, updated);
      renderTraining();
    },
  });
}

// The driver list is the whole roster, so the modal's <select> gets a filter
// box above it. Returns a redraw function the open handler calls, because
// form.reset() empties the search box but leaves the options as they were.
function wireDriverPicker(submitBtn) {
  const search = document.getElementById("cert-driver-search");
  const select = document.getElementById("cert-driver");
  const hint = document.getElementById("cert-driver-hint");

  function redraw() {
    const term = search.value.trim().toLowerCase();
    const matches = lookups.drivers.rows.filter(
      (d) => !term || `${d.FullName} ${d.DriverCode}`.toLowerCase().includes(term)
    );
    // Re-apply the current pick if it survived the filter, so narrowing the
    // list and clearing it again doesn't quietly switch who gets the cert.
    const picked = select.value;
    select.innerHTML = matches
      .map((d) => `<option value="${d.DriverId}">${UI.escapeHtml(d.FullName)} — ${UI.escapeHtml(d.DriverCode)}</option>`)
      .join("");
    if (matches.some((d) => String(d.DriverId) === picked)) select.value = picked;
    hint.hidden = matches.length > 0;
    // An empty <select> has no value, and `required` on it is not enough:
    // browsers cannot focus an option-less select to show the message.
    submitBtn.disabled = matches.length === 0;
  }

  search.addEventListener("input", redraw);
  // Enter in the search box means "done filtering", not "save" — without this
  // the form submits and the first match silently gets the certification.
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      select.focus();
    }
  });
  return redraw;
}

function wireNewCertModal() {
  const modal = document.getElementById("new-cert-modal");
  const driverSelect = document.getElementById("cert-driver");
  const certSelect = document.getElementById("cert-certification");
  const submitBtn = document.querySelector('#new-cert-form button[type="submit"]');
  const redrawDrivers = wireDriverPicker(submitBtn);
  certSelect.innerHTML = lookups.certTypes.rows
    .map((c) => `<option value="${c.CertificationId}">${UI.escapeHtml(c.CertificationName)}</option>`)
    .join("");

  document.getElementById("new-cert-btn").addEventListener("click", () => {
    document.getElementById("new-cert-form").reset();
    redrawDrivers();
    document.getElementById("cert-issue-date").value = new Date().toISOString().slice(0, 10);
    document.getElementById("new-cert-error").hidden = true;
    MNT.openModal(modal);
  });
  document.getElementById("new-cert-cancel").addEventListener("click", () => MNT.closeModal(modal));

  document.getElementById("new-cert-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("new-cert-error");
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
