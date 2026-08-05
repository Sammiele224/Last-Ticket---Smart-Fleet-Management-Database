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
// same note in job-detail.js). It degrades to "–" for that role.
const RECENT_DAYS = 7;

let currentUser = null;
let workshopFilterId = null;
let searchTerm = "";
let activeTab = "all"; // all | active | inactive | busy
let mechanics = [];
let lookups = null;
let jobs = [];
let assignmentsByMechanic = new Map(); // MechanicId -> [{ activity, job, LabourHours }]

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "mechanics" });

  currentUser = API.currentUser();
  if (currentUser?.role === "Workshop Manager") workshopFilterId = MNT.currentWorkshopId();

  try {
    const [mechRows, lk, jobRows, activityRows, assignmentRows] = await Promise.all([
      API.get("/api/mechanics"),
      MNT.loadLookups(),
      API.get("/api/maintenance-jobs"),
      API.get("/api/maintenance-activities"),
      API.get("/api/activity-assignments"),
    ]);
    mechanics = mechRows;
    lookups = lk;
    jobs = jobRows;

    const jobById = new Map(jobs.map((j) => [j.JobId, j]));
    const activityById = new Map(activityRows.map((a) => [a.ActivityId, a]));
    assignmentsByMechanic = new Map();
    for (const asg of assignmentRows) {
      const activity = activityById.get(asg.ActivityId);
      const job = activity ? jobById.get(activity.JobId) : null;
      if (!job) continue;
      if (!assignmentsByMechanic.has(asg.MechanicId)) assignmentsByMechanic.set(asg.MechanicId, []);
      assignmentsByMechanic.get(asg.MechanicId).push({ activity, job, LabourHours: Number(asg.LabourHours) });
    }
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="4" class="mnt-state mnt-state-error">Couldn't load mechanics: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    render();
  });
  document.querySelectorAll("#tabs .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tabs .mnt-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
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
      return `<span class="mnt-chip ${expired ? "mnt-chip-bad" : "mnt-chip-neutral"}">${UI.escapeHtml(name)}</span>`;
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
    body.innerHTML = `<tr><td colspan="4" class="mnt-state">No mechanics match.</td></tr>`;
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
        </tr>`;
    })
    .join("");
}

load();
