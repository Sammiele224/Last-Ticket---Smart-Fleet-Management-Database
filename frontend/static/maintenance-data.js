// maintenance-data.js — plumbing shared by the 4 Maintenance pages
// (predictive-alerts, maintenance-jobs, job-detail, mechanics):
//   - small lookup tables joined client-side (the generic REST API returns
//     raw foreign-key ids, not names — see FRONTEND_DESIGN.md §8.4)
//   - a live permission check via GET /api/resources (never hardcode which
//     roles can write — ask the backend, same pattern as site-header.js)
//   - formatting + toast/modal helpers used by all four pages
//
// Load AFTER api.js and ui.js, BEFORE the page's own script:
//   <script src="api.js"></script>
//   <script src="ui.js"></script>
//   <script src="maintenance-data.js"></script>
//   <script src="predictive-alerts.js"></script>

const MNT = (() => {
  let _permissions = null; // cached: { [resourceSlug]: {can_read, can_write, ...} }

  async function permissions() {
    if (_permissions) return _permissions;
    try {
      const rows = await API.get("/api/resources");
      _permissions = Object.fromEntries(rows.map((r) => [r.resource, r]));
    } catch {
      _permissions = {};
    }
    return _permissions;
  }

  async function canWrite(resourceSlug) {
    const perms = await permissions();
    return !!perms[resourceSlug]?.can_write;
  }

  // Fetch a list endpoint and index it by primary key. Resolves to an empty
  // map (not a rejected promise) on a permission error — some of these
  // tables are not readable by every role that uses these pages (e.g.
  // Workshop Manager cannot read /api/mechanic-certifications). Pages should
  // treat an empty map as "unavailable", not "empty data", when deciding
  // whether to show a feature that depends on it.
  async function indexBy(path, key) {
    try {
      const rows = await API.get(path);
      return { ok: true, byId: Object.fromEntries(rows.map((r) => [r[key], r])), rows };
    } catch (err) {
      console.warn(`MNT.indexBy: ${path} unavailable (${err.message})`);
      return { ok: false, byId: {}, rows: [] };
    }
  }

  // Fetch every lookup table the Maintenance pages join against, in
  // parallel. Individual failures degrade gracefully (see indexBy above) —
  // check the `.ok` flag before relying on a feature backed by that table.
  async function loadLookups() {
    const [vehicles, workshops, alertTypes, activityTypes, certifications, mechanics, mechanicCerts, activityCertReqs] =
      await Promise.all([
        indexBy("/api/vehicles", "VehicleId"),
        indexBy("/api/workshops", "WorkshopId"),
        indexBy("/api/alert-types", "AlertTypeId"),
        indexBy("/api/activity-types", "ActivityTypeId"),
        indexBy("/api/certifications", "CertificationId"),
        indexBy("/api/mechanics", "MechanicId"),
        indexBy("/api/mechanic-certifications", "MechanicCertId"),
        indexBy("/api/activity-certification-requirements", "RequirementId"),
      ]);
    return { vehicles, workshops, alertTypes, activityTypes, certifications, mechanics, mechanicCerts, activityCertReqs };
  }

  function currentWorkshopId() {
    return API.currentUser()?.scope?.workshop_id ?? null;
  }

  // --- Formatting -----------------------------------------------------
  function formatMoney(v) {
    if (v === null || v === undefined || v === "") return "–";
    return `${Math.round(Number(v)).toLocaleString("vi-VN")}₫`;
  }

  function formatDateTime(iso) {
    if (!iso) return "–";
    const d = new Date(iso.replace(" ", "T"));
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatDate(iso) {
    if (!iso) return "–";
    return formatDateTime(iso).split(" ")[0];
  }

  function hoursSince(iso) {
    if (!iso) return 0;
    const d = new Date(iso.replace(" ", "T"));
    return (Date.now() - d.getTime()) / 3_600_000;
  }

  // "now" as "YYYY-MM-DD HH:MM:SS" in the browser's LOCAL time — matches how
  // the create-job/schedule-inspection forms build OpenedDate from separate
  // date+time inputs. Use this (not Date#toISOString, which is UTC) for any
  // "now" write to a DATETIME column, or a same-second close can end up
  // before the open in a different timezone and trip
  // CHK_MaintenanceJob_ClosedDate.
  function nowLocalSql() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  // --- Toast (instant-action confirmation) -----------------------------
  function toast(message) {
    let el = document.getElementById("mnt-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "mnt-toast";
      el.className = "mnt-toast";
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => el.classList.remove("show"), 2500);
  }

  // --- Modal ------------------------------------------------------------
  function openModal(backdropEl) {
    backdropEl.hidden = false;
  }
  function closeModal(backdropEl) {
    backdropEl.hidden = true;
    const err = backdropEl.querySelector(".mnt-modal-error");
    if (err) err.hidden = true;
  }

  return {
    permissions, canWrite, loadLookups, indexBy, currentWorkshopId,
    formatMoney, formatDateTime, formatDate, hoursSince, nowLocalSql,
    toast, openModal, closeModal,
  };
})();

window.MNT = MNT;
