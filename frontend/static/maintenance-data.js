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

  // --- Shared resource editor -------------------------------------------
  // Every data page asks /api/resources whether its resource is writable, then
  // uses this one modal for the actual PUT. The backend remains authoritative:
  // it re-checks the role and row scope, so hiding a button is convenience and
  // never the security boundary.
  function editorModal() {
    let backdrop = document.getElementById("mnt-resource-editor");
    if (backdrop) return backdrop;
    backdrop = document.createElement("div");
    backdrop.id = "mnt-resource-editor";
    backdrop.className = "mnt-modal-backdrop";
    backdrop.hidden = true;
    backdrop.innerHTML = `
      <div class="mnt-modal" role="dialog" aria-modal="true" aria-labelledby="mnt-resource-editor-title">
        <h3 id="mnt-resource-editor-title">Edit record</h3>
        <p class="mnt-modal-subtitle" id="mnt-resource-editor-subtitle"></p>
        <form id="mnt-resource-editor-form">
          <div id="mnt-resource-editor-fields"></div>
          <div class="mnt-modal-error" id="mnt-resource-editor-error" hidden></div>
          <div class="mnt-modal-actions">
            <button type="button" class="mnt-btn mnt-btn-outline" id="mnt-resource-editor-cancel">Cancel</button>
            <button type="submit" class="mnt-btn mnt-btn-dark" id="mnt-resource-editor-save">Save changes</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(backdrop);
    backdrop.querySelector("#mnt-resource-editor-cancel").addEventListener("click", () => closeModal(backdrop));
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) closeModal(backdrop);
    });
    return backdrop;
  }

  function datetimeLocalValue(value) {
    if (!value) return "";
    return String(value).replace(" ", "T").slice(0, 16);
  }

  function fieldControl(field, index, record) {
    const id = `mnt-resource-editor-field-${index}`;
    const raw = field.value !== undefined ? field.value : record[field.name];
    const required = field.required ? " required" : "";
    const disabled = field.disabled ? " disabled" : "";
    const min = field.min !== undefined ? ` min="${UI.escapeHtml(field.min)}"` : "";
    const max = field.max !== undefined ? ` max="${UI.escapeHtml(field.max)}"` : "";
    const step = field.step !== undefined ? ` step="${UI.escapeHtml(field.step)}"` : "";

    let control;
    if (field.type === "select") {
      const options = (field.options || []).map((option) => {
        const value = option.value ?? option.id;
        const label = option.label ?? option.name ?? value;
        const selected = String(value) === String(raw ?? "") ? " selected" : "";
        return `<option value="${UI.escapeHtml(value)}"${selected}>${UI.escapeHtml(label)}</option>`;
      }).join("");
      control = `<select id="${id}"${required}${disabled}>${options}</select>`;
    } else if (field.type === "textarea") {
      control = `<textarea id="${id}"${required}${disabled}>${UI.escapeHtml(raw ?? "")}</textarea>`;
    } else if (field.type === "checkbox") {
      control = `<label class="mnt-editor-check"><input id="${id}" type="checkbox"${raw ? " checked" : ""}${disabled} /> <span>${UI.escapeHtml(field.checkboxLabel || field.label)}</span></label>`;
    } else {
      const type = field.type || "text";
      const value = type === "datetime-local" ? datetimeLocalValue(raw) : (raw ?? "");
      control = `<input id="${id}" type="${UI.escapeHtml(type)}" value="${UI.escapeHtml(value)}"${required}${disabled}${min}${max}${step} />`;
    }

    return `
      <div class="mnt-field" data-editor-field="${index}">
        ${field.type === "checkbox" ? "" : `<label for="${id}">${UI.escapeHtml(field.label)}</label>`}
        ${control}
        ${field.hint ? `<p class="mnt-field-hint">${UI.escapeHtml(field.hint)}</p>` : ""}
      </div>`;
  }

  function editorValue(field, index) {
    const input = document.getElementById(`mnt-resource-editor-field-${index}`);
    if (field.type === "checkbox") return input.checked;
    let value = input.value;
    if (field.type === "number") value = value === "" ? null : Number(value);
    else if (field.type === "select" && field.valueType === "number") value = value === "" ? null : Number(value);
    else if (field.type === "datetime-local") value = value ? `${value.replace("T", " ")}:00` : null;
    else if (value === "" && field.nullable) value = null;
    return field.transform ? field.transform(value) : value;
  }

  // Edits a row, or creates one when `id` is omitted — the only difference is
  // POST /api/<resource> instead of PUT /api/<resource>/<id>. Kept as one
  // function because a create form and an edit form ask for the same fields;
  // having two would mean maintaining the field list twice per page.
  // `record` defaults to {} so a create form falls back to each field's own
  // `value`, which is where its default belongs.
  function openEditor({ title, subtitle = "", resource, id, record = {}, fields,
                        onSaved, saveLabel }) {
    const isCreate = id === undefined || id === null;
    const backdrop = editorModal();
    const editableFields = fields.filter((field) => !field.hidden);
    // A value the form sends but never shows. Needed when a column's database
    // DEFAULT is wrong for this particular form — PredictiveAlert.ActionTaken
    // defaults to 'Acknowledged', which would file a newly raised alert as
    // already dealt with. Rendering it disabled would not do: a disabled field
    // is deliberately not submitted.
    const constantFields = fields.filter((field) => field.hidden && field.submit === true);
    backdrop.querySelector("#mnt-resource-editor-title").textContent = title;
    const subtitleEl = backdrop.querySelector("#mnt-resource-editor-subtitle");
    subtitleEl.textContent = subtitle;
    subtitleEl.hidden = !subtitle;
    backdrop.querySelector("#mnt-resource-editor-fields").innerHTML = editableFields
      .map((field, index) => fieldControl(field, index, record))
      .join("");
    const errorEl = backdrop.querySelector("#mnt-resource-editor-error");
    errorEl.hidden = true;
    // The modal is built once and reused, so the button label has to be set on
    // every open rather than in the markup.
    backdrop.querySelector("#mnt-resource-editor-save").textContent =
      saveLabel || (isCreate ? "Create" : "Save changes");

    const form = backdrop.querySelector("#mnt-resource-editor-form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const save = backdrop.querySelector("#mnt-resource-editor-save");
      save.disabled = true;
      errorEl.hidden = true;
      try {
        const payload = {};
        constantFields.forEach((field) => { payload[field.name] = field.value; });
        editableFields.forEach((field, index) => {
          if (!field.disabled && field.submit !== false) payload[field.name] = editorValue(field, index);
        });
        const updated = isCreate
          ? await API.post(`/api/${resource}`, payload)
          : await API.put(`/api/${resource}/${id}`, payload);
        if (onSaved) await onSaved(updated);
        closeModal(backdrop);
        toast(isCreate ? "Created" : "Changes saved");
      } catch (err) {
        errorEl.textContent = err.message;
        errorEl.hidden = false;
      } finally {
        save.disabled = false;
      }
    };
    openModal(backdrop);
    const first = backdrop.querySelector("input:not([disabled]), select:not([disabled]), textarea:not([disabled])");
    first?.focus();
  }

  // --- Shared client-side pagination -----------------------------------
  // Entity pages already load their role-scoped rows for local search and
  // filtering. Keep that behavior, but expose at most 100 rendered entities
  // at a time and reuse one control layout everywhere.
  const PAGE_SIZE = 100;

  function paginate(container, { id, page = 1, onPageChange, pageSize = PAGE_SIZE } = {}) {
    const element = typeof container === "string" ? document.getElementById(container) : container;
    if (!element) return 1;
    const items = [...element.children];
    const total = items.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, Number(page) || 1), pageCount);
    const startIndex = (safePage - 1) * pageSize;
    const endIndex = Math.min(startIndex + pageSize, total);

    items.forEach((item, index) => {
      item.hidden = index < startIndex || index >= endIndex;
    });

    const paginationId = `mnt-pagination-${id || element.id}`;
    let controls = document.getElementById(paginationId);
    if (!controls) {
      controls = document.createElement("nav");
      controls.id = paginationId;
      controls.className = "mnt-pagination";
      controls.setAttribute("aria-label", "Pagination");
      const anchor = element.closest(".mnt-table-wrap") || element;
      anchor.insertAdjacentElement("afterend", controls);
    }

    controls.hidden = total <= pageSize;
    if (controls.hidden) {
      controls.innerHTML = "";
      return safePage;
    }

    const pageButtons = Array.from({ length: pageCount }, (_, index) => index + 1)
      .map((pageNumber) => `<button type="button" class="mnt-page-btn${pageNumber === safePage ? " active" : ""}" data-page="${pageNumber}" ${pageNumber === safePage ? 'aria-current="page"' : ""}>${pageNumber}</button>`)
      .join("");
    controls.innerHTML = `
      <span class="mnt-pagination-info">Showing ${startIndex + 1}–${endIndex} of ${total}</span>
      <div class="mnt-pagination-buttons">
        <button type="button" class="mnt-page-btn" data-page="${safePage - 1}" ${safePage === 1 ? "disabled" : ""}>Previous</button>
        ${pageButtons}
        <button type="button" class="mnt-page-btn" data-page="${safePage + 1}" ${safePage === pageCount ? "disabled" : ""}>Next</button>
      </div>`;
    controls.querySelectorAll("button[data-page]:not([disabled])").forEach((button) => {
      button.addEventListener("click", () => {
        const nextPage = Number(button.dataset.page);
        if (nextPage !== safePage && onPageChange) onPageChange(nextPage);
      });
    });
    return safePage;
  }

  return {
    permissions, canWrite, loadLookups, indexBy, currentWorkshopId,
    formatMoney, formatDateTime, formatDate, hoursSince, nowLocalSql,
    toast, openModal, closeModal, openEditor, paginate, PAGE_SIZE,
  };
})();

window.MNT = MNT;
