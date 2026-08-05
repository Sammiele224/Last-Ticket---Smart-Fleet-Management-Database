// Mechanics & Workshop Load — page 16 (optional, but the mockup exists so
// it's built). See COS20031.pdf p.4.
//
// "Hours this week" has no clean source: ActivityAssignment (which holds
// LabourHours) has no date/timestamp of its own — only the parent
// MaintenanceJob has OpenedDate/ClosedDate. This page approximates "this
// week" as: hours on assignments whose job opened in the last 7 days, OR
// whose job is still open (i.e. current work-in-progress). That's a stated
// approximation, not a precise "hours worked this calendar week" — there's
// no schema column to compute the real thing from.
//
// Certifications column depends on GET /api/mechanic-certifications, which
// backend/app/api.py's POLICY does not grant to Workshop Manager (see the
// same note in job-detail.js). It degrades to "–" for that role — deliberate:
// Workshop Manager's role/permissions are to stay exactly as originally
// defined, so this is not "fixed" by widening that policy.
//
// "+ Add certification" is the fix for the gap COVERAGE_AUDIT.md flagged:
// validate_activity_assignment() has blocked uncertified mechanics from
// activities since MechanicCertification was wired up, but no screen could
// grant one — the only way to satisfy the rule was a direct API call. This
// modal is that screen, built on the same pattern as certifications.js's
// driver version. It only appears for Admin (the only role with write access
// to mechanic-certifications) — MNT.canWrite() gates it live off
// /api/resources, so nothing here is hardcoded to a role.
const RECENT_DAYS = 7;

let currentUser = null;
let workshopFilterId = null;
let searchTerm = "";
let activeTab = "all"; // all | active | inactive | busy
let mechanics = [];
let lookups = null;
let jobs = [];
let assignmentsByMechanic = new Map(); // MechanicId -> [{ activity, job, LabourHours }]
let canWriteMechanics = false;
let canWriteMechanicCerts = false;
let currentPage = 1;

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "mechanics" });

  currentUser = API.currentUser();
  if (currentUser?.role === "Workshop Manager") workshopFilterId = MNT.currentWorkshopId();

  try {
    // MaintenanceJob/MaintenanceActivity are Admin/Auditor/Workshop-Manager-only
    // (see POLICY in backend/app/api.py) — a Mechanic legitimately cannot read
    // either, only their own ActivityAssignment rows. Fetching them with a bare
    // API.get() inside this Promise.all used to 403 the WHOLE page for that
    // role: the catch below would bail out before the tab/search listeners a
    // few lines down ever got attached, so every filter pill looked dead on
    // click — indistinguishable from a JS bug. MNT.indexBy degrades a 403 to
    // {ok:false}, same pattern as the mechanicCerts lookup, so the rest of the
    // page (and its controls) still renders; loadFor() below shows 0 for load
    // columns it can't compute without the join (an honest "no data joined",
    // not a false "definitely zero" — see loadFor()'s own note).
    const [mechRows, lk, jobsIdx, activitiesIdx, canWriteCerts, canWriteMechs] = await Promise.all([
      API.get("/api/mechanics"),
      MNT.loadLookups(),
      MNT.indexBy("/api/maintenance-jobs", "JobId"),
      MNT.indexBy("/api/maintenance-activities", "ActivityId"),
      MNT.canWrite("mechanic-certifications"),
      MNT.canWrite("mechanics"),
    ]);
    mechanics = mechRows;
    lookups = lk;
    jobs = jobsIdx.rows;
    canWriteMechanics = canWriteMechs;
    canWriteMechanicCerts = canWriteCerts;

    assignmentsByMechanic = new Map();
    if (jobsIdx.ok && activitiesIdx.ok) {
      // Only attempt this once the joins it depends on are actually readable —
      // an assignment row with no matching job/activity is unusable here
      // anyway, and a Mechanic who can reach this far can still read their own
      // ActivityAssignment rows (scoped), so this fetch is expected to succeed.
      const { ok: assignmentsOk, rows: assignmentRows } = await MNT.indexBy("/api/activity-assignments", "AssignmentId");
      if (assignmentsOk) {
        const jobById = jobsIdx.byId;
        const activityById = activitiesIdx.byId;
        for (const asg of assignmentRows) {
          const activity = activityById[asg.ActivityId];
          const job = activity ? jobById[activity.JobId] : null;
          if (!job) continue;
          if (!assignmentsByMechanic.has(asg.MechanicId)) assignmentsByMechanic.set(asg.MechanicId, []);
          assignmentsByMechanic.get(asg.MechanicId).push({ activity, job, LabourHours: Number(asg.LabourHours) });
        }
      }
    }

    document.getElementById("new-cert-btn").hidden = !canWriteCerts;
    if (canWriteCerts) wireNewCertModal();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="5" class="mnt-state mnt-state-error">Couldn't load mechanics: ${UI.escapeHtml(err.message)}</td></tr>`;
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

function certChips(mechanicId) {
  if (!lookups.mechanicCerts.ok) return `<span class="mnt-chip mnt-chip-neutral">–</span>`;
  const rows = lookups.mechanicCerts.rows.filter((c) => c.MechanicId === mechanicId);
  if (!rows.length) return `<span class="mnt-chip mnt-chip-neutral">None</span>`;
  const today = new Date();
  return rows
    .map((c) => {
      const name = lookups.certifications.byId[c.CertificationId]?.CertificationName || `#${c.CertificationId}`;
      const expired = c.ExpiryDate && new Date(c.ExpiryDate) < today;
      return `<span class="mnt-chip ${expired ? "mnt-chip-bad" : "mnt-chip-neutral"}">${UI.escapeHtml(name)}${canWriteMechanicCerts ? ` <button type="button" class="mnt-chip-edit edit-mechanic-certification" data-id="${c.MechanicCertId}" aria-label="Edit ${UI.escapeHtml(name)}">Edit</button>` : ""}</span>`;
    })
    .join(" ");
}

function loadFor(mechanicId) {
  const rows = assignmentsByMechanic.get(mechanicId) || [];
  const openActivities = rows.filter((r) => !r.job.ClosedDate).length;
  const cutoff = Date.now() - RECENT_DAYS * 24 * 3_600_000;
  const hoursThisWeek = rows
    .filter((r) => !r.job.ClosedDate || new Date(r.job.OpenedDate.replace(" ", "T")).getTime() >= cutoff)
    .reduce((sum, r) => sum + r.LabourHours, 0);
  return { openActivities, hoursThisWeek };
}

function visibleMechanics() {
  let rows = mechanics;
  if (workshopFilterId != null) rows = rows.filter((m) => m.WorkshopId === workshopFilterId);
  if (activeTab === "active") rows = rows.filter((m) => m.EmploymentStatus === "Active");
  if (activeTab === "inactive") rows = rows.filter((m) => m.EmploymentStatus !== "Active");
  // "Has open work" is the one a workshop manager actually reaches for: who is
  // already on a job that has not been closed.
  if (activeTab === "busy") rows = rows.filter((m) => loadFor(m.MechanicId).openActivities > 0);
  const term = searchTerm.trim().toLowerCase();
  if (term) rows = rows.filter((m) => m.FullName.toLowerCase().includes(term));
  return rows;
}

function render() {
  const rows = visibleMechanics();
  const wsName = workshopFilterId != null ? lookups.workshops.byId[workshopFilterId]?.WorkshopName : null;
  const total = workshopFilterId != null ? mechanics.filter((m) => m.WorkshopId === workshopFilterId).length : mechanics.length;
  document.getElementById("subtitle").textContent = `${wsName || "All workshops"} · ${total} mechanics`;

  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="5" class="mnt-state">No mechanics match.</td></tr>`;
    currentPage = MNT.paginate(body, { id: "mechanics", page: currentPage, onPageChange: changePage });
    return;
  }
  body.innerHTML = rows
    .map((m) => {
      const load = loadFor(m.MechanicId);
      return `
        <tr>
          <td>${UI.escapeHtml(m.FullName)}</td>
          <td>${certChips(m.MechanicId)}</td>
          <td>${load.openActivities}</td>
          <td>${load.hoursThisWeek.toFixed(1)} hrs</td>
          <td class="mnt-actions-cell">${canWriteMechanics ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-mechanic" data-id="${m.MechanicId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll(".edit-mechanic").forEach((button) => {
    button.addEventListener("click", () => {
      const mechanic = mechanics.find((m) => m.MechanicId === Number(button.dataset.id));
      if (mechanic) editMechanic(mechanic);
    });
  });
  body.querySelectorAll(".edit-mechanic-certification").forEach((button) => {
    button.addEventListener("click", () => {
      const certification = lookups.mechanicCerts.rows.find((c) => c.MechanicCertId === Number(button.dataset.id));
      if (certification) editMechanicCertification(certification);
    });
  });
  currentPage = MNT.paginate(body, { id: "mechanics", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function editMechanic(mechanic) {
  const workshopLocked = currentUser?.role === "Workshop Manager";
  MNT.openEditor({
    title: `Edit ${mechanic.FullName}`,
    subtitle: workshopLocked ? "Workshop scope is fixed by your role." : `Mechanic ${mechanic.MechanicCode}`,
    resource: "mechanics",
    id: mechanic.MechanicId,
    record: mechanic,
    fields: [
      { name: "FullName", label: "Full name", required: true },
      { name: "MechanicCode", label: "Mechanic code", required: true },
      { name: "EmploymentStatus", label: "Employment status", type: "select", required: true,
        options: ["Active", "Inactive"].map((value) => ({ value, label: value })) },
      { name: "WorkshopId", label: "Workshop", type: "select", valueType: "number", required: true, disabled: workshopLocked,
        hint: workshopLocked ? "Workshop Managers cannot move mechanics outside their workshop." : "",
        options: lookups.workshops.rows.map((w) => ({ value: w.WorkshopId, label: w.WorkshopName })) },
    ],
    onSaved(updated) {
      Object.assign(mechanic, updated);
      render();
    },
  });
}

function editMechanicCertification(certification) {
  MNT.openEditor({
    title: "Edit mechanic certification",
    resource: "mechanic-certifications",
    id: certification.MechanicCertId,
    record: certification,
    fields: [
      { name: "MechanicId", label: "Mechanic", type: "select", valueType: "number", required: true,
        options: mechanics.map((m) => ({ value: m.MechanicId, label: `${m.FullName} · ${m.MechanicCode}` })) },
      { name: "CertificationId", label: "Certification", type: "select", valueType: "number", required: true,
        options: lookups.certifications.rows.map((c) => ({ value: c.CertificationId, label: c.CertificationName })) },
      { name: "IssueDate", label: "Issue date", type: "date", required: true },
      { name: "ExpiryDate", label: "Expiry date", type: "date", nullable: true },
    ],
    onSaved(updated) {
      Object.assign(certification, updated);
      render();
    },
  });
}

// The mechanic list is the whole roster (or the workshop manager's own
// workshop — see workshopFilterId), so the modal's <select> gets a filter
// box above it, same as the driver picker on certifications.js. Returns a
// redraw function the open handler calls, because form.reset() empties the
// search box but leaves the options as they were.
function wireMechanicPicker(submitBtn) {
  const search = document.getElementById("cert-mechanic-search");
  const select = document.getElementById("cert-mechanic");
  const hint = document.getElementById("cert-mechanic-hint");
  const pool = workshopFilterId != null ? mechanics.filter((m) => m.WorkshopId === workshopFilterId) : mechanics;

  function redraw() {
    const term = search.value.trim().toLowerCase();
    const matches = pool.filter(
      (m) => !term || `${m.FullName} ${m.MechanicCode}`.toLowerCase().includes(term)
    );
    // Re-apply the current pick if it survived the filter, so narrowing the
    // list and clearing it again doesn't quietly switch who gets the cert.
    const picked = select.value;
    select.innerHTML = matches
      .map((m) => `<option value="${m.MechanicId}">${UI.escapeHtml(m.FullName)} — ${UI.escapeHtml(m.MechanicCode)}</option>`)
      .join("");
    if (matches.some((m) => String(m.MechanicId) === picked)) select.value = picked;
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
  const mechanicSelect = document.getElementById("cert-mechanic");
  const certSelect = document.getElementById("cert-certification");
  const submitBtn = document.querySelector('#new-cert-form button[type="submit"]');
  const redrawMechanics = wireMechanicPicker(submitBtn);
  certSelect.innerHTML = lookups.certifications.rows
    .map((c) => `<option value="${c.CertificationId}">${UI.escapeHtml(c.CertificationName)}</option>`)
    .join("");

  document.getElementById("new-cert-btn").addEventListener("click", () => {
    document.getElementById("new-cert-form").reset();
    redrawMechanics();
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
      const cert = await API.post("/api/mechanic-certifications", {
        MechanicId: Number(mechanicSelect.value),
        CertificationId: Number(certSelect.value),
        IssueDate: document.getElementById("cert-issue-date").value,
        ExpiryDate: document.getElementById("cert-expiry-date").value || null,
      });
      // Keep the in-memory lookup in sync so certChips()/the picker on
      // job-detail.js's next load reflect the grant without a full reload.
      lookups.mechanicCerts.rows.push(cert);
      MNT.closeModal(modal);
      MNT.toast("Certification added.");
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
