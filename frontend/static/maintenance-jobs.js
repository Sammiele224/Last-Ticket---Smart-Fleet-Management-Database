// Maintenance Jobs (list) — page 13. See COS20031.pdf p.4 for the mockup.
//
// MaintenanceJob has no Status column — "open" is ClosedDate IS NULL, per
// FRONTEND_DESIGN.md §9.4 note #1. "Overdue" isn't a schema value either:
// this page treats an open job as Overdue once it's been open more than
// OVERDUE_HOURS. That threshold is a frontend judgment call, not a stored
// business rule — change OVERDUE_HOURS below if the team agrees on a
// different number.
const OVERDUE_HOURS = 72;

let jobs = [];
let lookups = null;
let activeTab = "open";
let searchTerm = "";
let currentUser = null;
let workshopFilterId = null;
let canWriteJobs = false;
let currentPage = 1;

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "maintenance-jobs" });

  currentUser = API.currentUser();

  try {
    const [jobRows, lk, canWrite] = await Promise.all([
      API.get("/api/maintenance-jobs"),
      MNT.loadLookups(),
      MNT.canWrite("maintenance-jobs"),
    ]);
    jobs = jobRows;
    lookups = lk;
    canWriteJobs = canWrite;
    document.getElementById("new-job-btn").hidden = !canWrite;
    if (canWrite) wireNewJobModal();
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="6" class="mnt-state mnt-state-error">Couldn't load jobs: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  if (currentUser?.role === "Workshop Manager") {
    workshopFilterId = MNT.currentWorkshopId();
  }

  wireToolbar();
  render();
}

function statusOf(job) {
  if (job.ClosedDate) return { label: "Closed", cls: "mnt-chip-neutral" };
  const hrs = MNT.hoursSince(job.OpenedDate);
  return hrs > OVERDUE_HOURS
    ? { label: "Overdue", cls: "mnt-chip-bad" }
    : { label: "In Progress", cls: "mnt-chip-warning" };
}

function downtimeOf(job) {
  if (job.DowntimeHours != null) return `${Number(job.DowntimeHours).toFixed(0)} hrs`;
  if (!job.ClosedDate) return `${Math.floor(MNT.hoursSince(job.OpenedDate))} hrs`;
  return "–";
}

// MaintenanceJob.Priority (db/init/06_job_priority.sql). Rows written before
// that migration default to 'Normal', so treat a missing value as Normal
// rather than letting it fall out of every filter.
const PRIORITY_CHIP = { Urgent: "mnt-chip-bad", High: "mnt-chip-warning", Normal: "mnt-chip-neutral", Low: "mnt-chip-neutral" };
const PRIORITY_RANK = { Urgent: 0, High: 1, Normal: 2, Low: 3 };

function priorityOf(job) {
  return job.Priority || "Normal";
}

function isUrgent(job) {
  const p = priorityOf(job);
  return p === "Urgent" || p === "High";
}

function visibleJobs() {
  return workshopFilterId != null ? jobs.filter((j) => j.WorkshopId === workshopFilterId) : jobs;
}

function render() {
  const rows = visibleJobs();
  const term = searchTerm.trim().toLowerCase();

  const filtered = rows.filter((j) => {
    const isOpen = !j.ClosedDate;
    if (activeTab === "open" && !isOpen) return false;
    if (activeTab === "closed" && isOpen) return false;
    // "Urgent" is about the vehicle's need, "Overdue" about elapsed time — a
    // brake failure raised an hour ago is the first and not the second. Both
    // tabs list only open jobs, because neither question is about finished work.
    if (activeTab === "urgent" && !(isOpen && isUrgent(j))) return false;
    if (!term) return true;
    const reg = lookups.vehicles.byId[j.VehicleId]?.RegistrationNumber || "";
    return reg.toLowerCase().includes(term);
  });

  if (activeTab === "urgent") filtered.sort((a, b) => PRIORITY_RANK[a.Priority] - PRIORITY_RANK[b.Priority]);

  const openCount = rows.filter((j) => !j.ClosedDate).length;
  const overdueCount = rows.filter((j) => !j.ClosedDate && MNT.hoursSince(j.OpenedDate) > OVERDUE_HOURS).length;
  const urgentCount = rows.filter((j) => !j.ClosedDate && isUrgent(j)).length;
  const wsName = workshopFilterId != null ? lookups.workshops.byId[workshopFilterId]?.WorkshopName : null;
  document.getElementById("subtitle").textContent =
    `${wsName || "All workshops"} · ${openCount} open · ${urgentCount} urgent/high · ${overdueCount} overdue`;

  const body = document.getElementById("rows");
  if (filtered.length === 0) {
    body.innerHTML = `<tr><td colspan="7" class="mnt-state">No ${activeTab} jobs${term ? " match your search" : ""}.</td></tr>`;
    currentPage = MNT.paginate(body, { id: "maintenance-jobs", page: currentPage, onPageChange: changePage });
    return;
  }
  body.innerHTML = filtered
    .map((j) => {
      const vehicle = lookups.vehicles.byId[j.VehicleId];
      const status = statusOf(j);
      return `
        <tr class="mnt-clickable" data-job-id="${j.JobId}">
          <td>${UI.escapeHtml(vehicle?.RegistrationNumber || `#${j.VehicleId}`)}</td>
          <td><span class="mnt-chip ${PRIORITY_CHIP[priorityOf(j)]}">${UI.escapeHtml(priorityOf(j))}</span></td>
          <td>${MNT.formatDate(j.OpenedDate)}</td>
          <td>${downtimeOf(j)}</td>
          <td>${MNT.formatMoney(j.TotalCost)}</td>
          <td><span class="mnt-chip ${status.cls}">${status.label}</span></td>
          <td class="mnt-actions-cell">${canWriteJobs ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-job" data-id="${j.JobId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll("tr[data-job-id]").forEach((tr) => {
    tr.addEventListener("click", () => {
      window.location.href = `job-detail.html?id=${tr.dataset.jobId}`;
    });
  });
  body.querySelectorAll(".edit-job").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const selected = jobs.find((j) => j.JobId === Number(button.dataset.id));
      if (selected) editJob(selected);
    });
  });
  currentPage = MNT.paginate(body, { id: "maintenance-jobs", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function editJob(selected) {
  const workshopLocked = currentUser?.role === "Workshop Manager";
  MNT.openEditor({
    title: "Edit maintenance job",
    subtitle: workshopLocked ? "Workshop scope is fixed by your role." : `Job #${selected.JobId}`,
    resource: "maintenance-jobs",
    id: selected.JobId,
    record: selected,
    fields: [
      { name: "VehicleId", label: "Vehicle", type: "select", valueType: "number", required: true,
        options: lookups.vehicles.rows.map((v) => ({ value: v.VehicleId, label: v.RegistrationNumber })) },
      { name: "WorkshopId", label: "Workshop", type: "select", valueType: "number", required: true, disabled: workshopLocked,
        options: lookups.workshops.rows.map((w) => ({ value: w.WorkshopId, label: w.WorkshopName })) },
      { name: "Priority", label: "Priority", type: "select", required: true,
        hint: "How badly the vehicle needs this work — separate from how long the job has been open.",
        options: ["Urgent", "High", "Normal", "Low"].map((value) => ({ value, label: value })) },
      { name: "OpenedDate", label: "Opened", type: "datetime-local", required: true },
      { name: "ClosedDate", label: "Closed", type: "datetime-local", nullable: true },
      // See the note in job-detail.js: derived on close, never typed.
      { name: "DowntimeHours", label: "Downtime (hours)", type: "number", disabled: true,
        hint: "Derived from Opened and Closed when the job is closed." },
      { name: "TotalCost", label: "Total cost (₫)", type: "number", min: 0, step: 1000, nullable: true },
    ],
    onSaved(updated) {
      Object.assign(selected, updated);
      render();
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

function wireNewJobModal() {
  const modal = document.getElementById("new-job-modal");
  const vehicleSelect = document.getElementById("job-vehicle");
  const workshopSelect = document.getElementById("job-workshop");

  vehicleSelect.innerHTML = lookups.vehicles.rows
    .map((v) => `<option value="${v.VehicleId}">${UI.escapeHtml(v.RegistrationNumber)}</option>`)
    .join("");
  workshopSelect.innerHTML = lookups.workshops.rows
    .map((w) => `<option value="${w.WorkshopId}">${UI.escapeHtml(w.WorkshopName)}</option>`)
    .join("");

  document.getElementById("new-job-btn").addEventListener("click", () => {
    const myWorkshopId = MNT.currentWorkshopId();
    if (currentUser?.role === "Workshop Manager" && myWorkshopId) {
      workshopSelect.value = String(myWorkshopId);
      workshopSelect.disabled = true;
    } else {
      workshopSelect.disabled = false;
    }
    const now = new Date();
    document.getElementById("job-date").value = now.toISOString().slice(0, 10);
    document.getElementById("job-time").value = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    document.getElementById("new-job-error").hidden = true;
    MNT.openModal(modal);
  });
  document.getElementById("new-job-cancel").addEventListener("click", () => MNT.closeModal(modal));

  document.getElementById("new-job-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("new-job-error");
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const date = document.getElementById("job-date").value;
      const time = document.getElementById("job-time").value;
      const job = await API.post("/api/maintenance-jobs", {
        VehicleId: Number(vehicleSelect.value),
        WorkshopId: Number(workshopSelect.value),
        OpenedDate: `${date} ${time}:00`,
      });
      MNT.closeModal(modal);
      window.location.href = `job-detail.html?id=${job.JobId}`;
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  });
}

load();
