// Job Detail — page 14 ("shared with Dev 1" in the original split, but no
// design was blocked on his pages, so it's built here). See COS20031.pdf
// p.4 for the mockup.
//
// Known permission gap discovered while building this: MechanicCertification
// (GET /api/mechanic-certifications) is readable only by Admin, Auditor and
// Mechanic in backend/app/api.py's POLICY — NOT Workshop Manager, who is the
// primary user of this page. The certification-coverage warning below
// degrades gracefully (just doesn't render) when that fetch 403s, but a
// Workshop Manager will never see it. Fixing that is a backend policy change
// (add WORKSHOP_MGR to MechanicCertification's read set) — out of scope for
// a frontend-only change; flagging it for whoever owns backend/app/api.py.
// UPDATE: deliberately NOT fixed — Workshop Manager's role/permissions are to
// stay exactly as originally defined. mechanics.html now has an "Add
// certification" screen, but it only appears for Admin (the only role with
// write access to this resource); see COVERAGE_AUDIT.md.
const OVERDUE_HOURS = 72;
const LOW_COVERAGE_THRESHOLD = 2;

let job = null;
let lookups = null;
let activities = [];
let assignments = [];
let perms = { jobs: false, activities: false, assignments: false };

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "maintenance-jobs" });

  const id = new URLSearchParams(location.search).get("id");
  if (!id) {
    document.getElementById("detail-header").innerHTML = `<div class="mnt-state mnt-state-error">No job selected.</div>`;
    return;
  }

  try {
    const [jobRow, lk, canJobs, canActivities, canAssignments] = await Promise.all([
      API.get(`/api/maintenance-jobs/${id}`),
      MNT.loadLookups(),
      MNT.canWrite("maintenance-jobs"),
      MNT.canWrite("maintenance-activities"),
      MNT.canWrite("activity-assignments"),
    ]);
    job = jobRow;
    lookups = lk;
    perms = { jobs: canJobs, activities: canActivities, assignments: canAssignments };
  } catch (err) {
    document.getElementById("detail-header").innerHTML = `<div class="mnt-state mnt-state-error">Couldn't load this job: ${UI.escapeHtml(err.message)}</div>`;
    return;
  }

  try {
    const [allActivities, allAssignments] = await Promise.all([
      API.get("/api/maintenance-activities"),
      API.get("/api/activity-assignments"),
    ]);
    activities = allActivities.filter((a) => a.JobId === job.JobId);
    const activityIds = new Set(activities.map((a) => a.ActivityId));
    assignments = allAssignments.filter((a) => activityIds.has(a.ActivityId));
  } catch (err) {
    console.warn("Activities unavailable:", err.message);
  }

  renderHeader();
  await renderStats();
  renderCertBanner();
  renderActivities();
  wireCloseJob();
  wireAddActivity();
}

function statusOf() {
  if (job.ClosedDate) return { label: "Closed", cls: "mnt-chip-neutral" };
  const hrs = MNT.hoursSince(job.OpenedDate);
  return hrs > OVERDUE_HOURS
    ? { label: "Overdue", cls: "mnt-chip-bad" }
    : { label: "In Progress", cls: "mnt-chip-warning" };
}

function renderHeader() {
  const vehicle = lookups.vehicles.byId[job.VehicleId];
  const workshop = lookups.workshops.byId[job.WorkshopId];
  const status = statusOf();

  document.getElementById("detail-header").innerHTML = `
    <div class="mnt-page-header" style="margin-bottom:0;">
      <div>
        <h1 style="margin:0;">${UI.escapeHtml(vehicle?.RegistrationNumber || `Vehicle #${job.VehicleId}`)}</h1>
        <p class="mnt-subtitle">${UI.escapeHtml(workshop?.WorkshopName || `Workshop #${job.WorkshopId}`)} · opened ${MNT.formatDate(job.OpenedDate)}</p>
      </div>
      <div style="display:flex;align-items:center;gap:0.75rem;">
        <span class="mnt-chip ${status.cls}">${status.label}</span>
        <button type="button" class="mnt-btn mnt-btn-danger" id="close-job-btn" ${job.ClosedDate || !perms.jobs ? "hidden" : ""}>Close Job</button>
      </div>
    </div>`;
}

async function renderStats() {
  document.getElementById("stats").hidden = false;
  document.getElementById("stat-downtime").textContent = job.ClosedDate
    ? `${Number(job.DowntimeHours ?? 0).toFixed(0)} hrs`
    : `${Math.floor(MNT.hoursSince(job.OpenedDate))} hrs`;
  document.getElementById("stat-cost").textContent = MNT.formatMoney(job.TotalCost);

  const alertEl = document.getElementById("stat-alert");
  if (!job.AlertId) {
    alertEl.textContent = "None";
    return;
  }
  try {
    const alert = await API.get(`/api/predictive-alerts/${job.AlertId}`);
    const typeName = lookups.alertTypes.byId[alert.AlertTypeId]?.AlertTypeName || `Alert #${alert.AlertId}`;
    alertEl.innerHTML = `<a href="predictive-alerts.html">${UI.escapeHtml(typeName)}</a>`;
  } catch {
    alertEl.textContent = `Alert #${job.AlertId}`;
  }
}

function certWarnings() {
  if (!lookups.mechanicCerts.ok || !lookups.activityCertReqs.ok) return [];
  const today = new Date();
  const warnings = [];
  const typeIds = [...new Set(activities.map((a) => a.ActivityTypeId))];

  for (const typeId of typeIds) {
    const reqs = lookups.activityCertReqs.rows.filter((r) => r.ActivityTypeId === typeId);
    if (!reqs.length) continue;
    const requiredCertIds = new Set(reqs.map((r) => r.CertificationId));
    const eligible = new Set(
      lookups.mechanicCerts.rows
        .filter((mc) => requiredCertIds.has(mc.CertificationId) && (!mc.ExpiryDate || new Date(mc.ExpiryDate) >= today))
        .map((mc) => mc.MechanicId)
    );
    if (eligible.size <= LOW_COVERAGE_THRESHOLD) {
      const typeName = lookups.activityTypes.byId[typeId]?.ActivityTypeName || `Activity type #${typeId}`;
      const certNames = [...requiredCertIds].map((id) => lookups.certifications.byId[id]?.CertificationName).filter(Boolean).join(", ");
      const n = eligible.size;
      warnings.push(`Only ${n} mechanic${n === 1 ? "" : "s"} hold${n === 1 ? "s" : ""} the required certification — ${typeName} requires ${UI.escapeHtml(certNames)}.`);
    }
  }
  return warnings;
}

function renderCertBanner() {
  const warnings = certWarnings();
  const banner = document.getElementById("cert-banner");
  if (!warnings.length) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.innerHTML = `⚠️ <div>${warnings.join("<br/>")}</div>`;
}

function mechanicNames(activityId) {
  return assignments
    .filter((a) => a.ActivityId === activityId)
    .map((a) => {
      const m = lookups.mechanics.byId[a.MechanicId];
      return `${m ? UI.escapeHtml(m.FullName) : `Mechanic #${a.MechanicId}`} (${Number(a.LabourHours).toFixed(1)} hrs)`;
    });
}

function renderActivities() {
  document.getElementById("activities-card").hidden = false;
  document.getElementById("add-activity-btn").hidden = !perms.activities;

  const list = document.getElementById("activities-list");
  if (activities.length === 0) {
    list.innerHTML = `<div class="mnt-state">No activities logged yet.</div>`;
    return;
  }
  list.innerHTML = activities
    .map((a) => {
      const typeName = lookups.activityTypes.byId[a.ActivityTypeId]?.ActivityTypeName || `Activity #${a.ActivityId}`;
      const names = mechanicNames(a.ActivityId);
      const diagChip = a.DiagnosticResult
        ? `<span class="mnt-chip mnt-chip-ok">Diagnosed</span>`
        : `<span class="mnt-chip mnt-chip-caution">Pending</span>`;
      const flags = [
        a.RepeatFault ? `<span class="mnt-chip mnt-chip-warning">Repeat fault</span>` : "",
        a.WarrantyClaim ? `<span class="mnt-chip mnt-chip-neutral">Warranty</span>` : "",
      ].join("");
      return `
        <div class="mnt-activity">
          <div class="mnt-activity-top">
            <div>
              <div class="mnt-activity-title">${UI.escapeHtml(typeName)}</div>
              <div class="mnt-activity-meta">${names.length ? names.join(", ") : "Unassigned"}</div>
              ${a.DiagnosticResult ? `<div class="mnt-activity-meta">${UI.escapeHtml(a.DiagnosticResult)}</div>` : ""}
            </div>
            ${diagChip}
          </div>
          ${flags ? `<div class="mnt-activity-flags">${flags}</div>` : ""}
        </div>`;
    })
    .join("");
}

// --- Add activity ----------------------------------------------------------
function wireAddActivity() {
  if (!perms.activities) return;
  const modal = document.getElementById("activity-modal");
  const typeSelect = document.getElementById("activity-type");
  typeSelect.innerHTML = lookups.activityTypes.rows
    .map((t) => `<option value="${t.ActivityTypeId}">${UI.escapeHtml(t.ActivityTypeName)}</option>`)
    .join("");

  const workshopMechanics = lookups.mechanics.rows.filter((m) => m.WorkshopId === job.WorkshopId);
  const mechanicPool = workshopMechanics.length ? workshopMechanics : lookups.mechanics.rows;

  // The backend refuses an ActivityAssignment whose mechanic lacks a valid
  // certification for the activity type (rules.validate_activity_assignment).
  // Mirror that here so the picker only ever offers people who can be saved —
  // an uncertified name in the list is a trap, not a choice.
  function certifiedFor(activityTypeId) {
    if (!lookups.mechanicCerts.ok || !lookups.activityCertReqs.ok) return mechanicPool;
    const required = lookups.activityCertReqs.rows
      .filter((r) => r.ActivityTypeId === Number(activityTypeId))
      .map((r) => r.CertificationId);
    if (!required.length) return mechanicPool;
    const today = new Date();
    return mechanicPool.filter((m) =>
      required.every((certId) =>
        lookups.mechanicCerts.rows.some(
          (mc) => mc.MechanicId === m.MechanicId && mc.CertificationId === certId &&
                  (!mc.ExpiryDate || new Date(mc.ExpiryDate) >= today)
        )
      )
    );
  }

  function mechanicOptionsFor(activityTypeId) {
    const eligible = certifiedFor(activityTypeId);
    if (!eligible.length) return "";
    return eligible
      .map((m) => `<option value="${m.MechanicId}">${UI.escapeHtml(m.FullName)}</option>`)
      .join("");
  }

  // Changing the activity type changes who is qualified, so every existing row
  // is redrawn — keeping each row's current pick when it survives the filter.
  function refreshMechanicRows() {
    const options = mechanicOptionsFor(typeSelect.value);
    const eligible = certifiedFor(typeSelect.value).length;
    document.querySelectorAll("#mechanic-rows .mech-select").forEach((sel) => {
      const picked = sel.value;
      sel.innerHTML = options;
      if ([...sel.options].some((o) => o.value === picked)) sel.value = picked;
    });
    const note = document.getElementById("activity-mechanic-note");
    note.textContent = eligible
      ? ""
      : "No mechanic in this workshop holds the certification this activity requires.";
    document.querySelector('#activity-form button[type="submit"]').disabled = !eligible;
  }
  typeSelect.addEventListener("change", refreshMechanicRows);

  function addMechanicRow() {
    const row = document.createElement("div");
    row.className = "mnt-field-row";
    row.style.alignItems = "center";
    row.innerHTML = `
      <select class="mech-select">${mechanicOptionsFor(typeSelect.value)}</select>
      <input type="number" class="mech-hours" min="0.25" step="0.25" placeholder="hrs" style="max-width:6rem;" />
      <button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm mech-remove">×</button>`;
    row.querySelector(".mech-remove").addEventListener("click", () => {
      if (document.querySelectorAll("#mechanic-rows .mnt-field-row").length > 1) row.remove();
    });
    document.getElementById("mechanic-rows").appendChild(row);
  }

  document.getElementById("add-activity-btn").addEventListener("click", () => {
    document.getElementById("activity-form").reset();
    document.getElementById("mechanic-rows").innerHTML = "";
    addMechanicRow();
    refreshMechanicRows();
    document.getElementById("activity-error").hidden = true;
    MNT.openModal(modal);
  });
  document.getElementById("add-mechanic-row").addEventListener("click", addMechanicRow);
  document.getElementById("activity-cancel").addEventListener("click", () => MNT.closeModal(modal));

  document.getElementById("activity-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("activity-error");
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const newActivity = await API.post("/api/maintenance-activities", {
        JobId: job.JobId,
        ActivityTypeId: Number(typeSelect.value),
        DiagnosticResult: document.getElementById("activity-result").value.trim() || null,
        RepeatFault: document.getElementById("activity-repeat").checked,
        WarrantyClaim: document.getElementById("activity-warranty").checked,
      });
      activities.push(newActivity);

      if (perms.assignments) {
        const rows = Array.from(document.querySelectorAll("#mechanic-rows .mnt-field-row"));
        for (const row of rows) {
          const mechanicId = Number(row.querySelector(".mech-select").value);
          const hours = Number(row.querySelector(".mech-hours").value);
          if (!mechanicId || !hours) continue;
          const assignment = await API.post("/api/activity-assignments", {
            ActivityId: newActivity.ActivityId,
            MechanicId: mechanicId,
            LabourHours: hours,
          });
          assignments.push(assignment);
        }
      }

      MNT.closeModal(modal);
      MNT.toast("Activity added");
      renderCertBanner();
      renderActivities();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

// --- Close job ---------------------------------------------------------
function wireCloseJob() {
  if (!perms.jobs || job.ClosedDate) return;
  const modal = document.getElementById("close-job-modal");

  document.getElementById("close-job-btn")?.addEventListener("click", () => {
    document.getElementById("close-downtime").value = Math.floor(MNT.hoursSince(job.OpenedDate));
    document.getElementById("close-cost").value = job.TotalCost ?? "";
    document.getElementById("close-job-error").hidden = true;
    MNT.openModal(modal);
  });
  document.getElementById("close-job-cancel").addEventListener("click", () => MNT.closeModal(modal));

  document.getElementById("close-job-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("close-job-error");
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const downtime = document.getElementById("close-downtime").value;
      const cost = document.getElementById("close-cost").value;
      const updated = await API.put(`/api/maintenance-jobs/${job.JobId}`, {
        ClosedDate: MNT.nowLocalSql(),
        DowntimeHours: downtime === "" ? null : Number(downtime),
        TotalCost: cost === "" ? null : Number(cost),
      });
      job = updated;

      if (job.AlertId) {
        try {
          await API.put(`/api/predictive-alerts/${job.AlertId}`, { ActionTaken: "Resolved" });
        } catch (err) {
          console.warn("Job closed, but resolving the linked alert failed:", err.message);
        }
      }

      MNT.closeModal(modal);
      MNT.toast("Job closed");
      renderHeader();
      await renderStats();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

load();
