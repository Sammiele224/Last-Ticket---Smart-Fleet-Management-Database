// Users & Reference — page 18 (Admin only). Users tab follows COS20031.pdf
// p.5; Depots/Workshops/Reference-data have no mockup and are built to the
// same mnt-* structure/colors — see DASHBOARD_ADMIN_NOTES.md for the list of
// places this deviates from the mockup and why (User has no FullName column,
// "Send invite" has no email system behind it, SafetyEventPenaltyRule has no
// EventTypeId despite what the mockup's example row implies).

// --- Static config -----------------------------------------------------
const SIMPLE_TABLES = [
  { slug: "vehicle-categories", label: "Vehicle Categories", idField: "CategoryId", nameField: "CategoryName" },
  { slug: "event-types", label: "Event Types", idField: "EventTypeId", nameField: "EventTypeName" },
  { slug: "severity-levels", label: "Severity Levels", idField: "SeverityId", nameField: "SeverityName" },
  { slug: "alert-types", label: "Alert Types", idField: "AlertTypeId", nameField: "AlertTypeName" },
  { slug: "activity-types", label: "Activity Types", idField: "ActivityTypeId", nameField: "ActivityTypeName" },
  { slug: "certifications", label: "Certifications", idField: "CertificationId", nameField: "CertificationName", descField: "Description" },
];
const REQUIREMENT_TABLES = [
  { slug: "vehicle-category-requirements", label: "Vehicle Category Requirements", aSlug: "vehicle-categories", aIdField: "CategoryId", aNameField: "CategoryName", aLabel: "Vehicle Category" },
  { slug: "activity-certification-requirements", label: "Activity ↔ Certification Requirements", aSlug: "activity-types", aIdField: "ActivityTypeId", aNameField: "ActivityTypeName", aLabel: "Activity Type" },
];
const REF_OPTIONS = [
  ...SIMPLE_TABLES.map((t) => ({ key: t.slug, label: t.label, kind: "simple", cfg: t })),
  { key: "safety-event-penalty-rules", label: "Penalty Rules", kind: "penalty" },
  ...REQUIREMENT_TABLES.map((t) => ({ key: t.slug, label: t.label, kind: "requirement", cfg: t })),
];

// --- State ---------------------------------------------------------------
let activeTopTab = "users";
let activeRefKey = REF_OPTIONS[0].key;
let searchTerm = "";
let perms = {};
let currentPage = 1;

let users = [], roles = [], depots = [], workshops = [], drivers = [], mechanics = [];
let refCache = {}; // slug -> rows (re-fetched on tab switch)

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "users" });

  try {
    const [userRows, roleRows, depotRows, workshopRows, driverRows, mechanicRows, permRows] = await Promise.all([
      API.get("/api/users"),
      API.get("/api/roles"),
      API.get("/api/depots"),
      API.get("/api/workshops"),
      API.get("/api/drivers"),
      API.get("/api/mechanics"),
      API.get("/api/resources"),
    ]);
    users = userRows; roles = roleRows; depots = depotRows; workshops = workshopRows; drivers = driverRows; mechanics = mechanicRows;
    perms = Object.fromEntries(permRows.map((r) => [r.resource, r]));
  } catch (err) {
    document.getElementById("table-body").innerHTML = `<tr><td class="mnt-state mnt-state-error">Couldn't load this page: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  wireTopTabs();
  wireUserModal();
  wireDepotModal();
  wireWorkshopModal();
  wireSimpleModal();
  wirePenaltyModal();
  wireRequirementModal();

  document.getElementById("ref-select").innerHTML = REF_OPTIONS.map((o) => `<option value="${o.key}">${o.label}</option>`).join("");
  document.getElementById("ref-select").addEventListener("change", (e) => {
    activeRefKey = e.target.value;
    currentPage = 1;
    renderReference();
  });
  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    currentPage = 1;
    renderUsers();
  });

  switchTopTab("users");
}

function canWrite(slug) { return !!perms[slug]?.can_write; }

function wireTopTabs() {
  document.querySelectorAll("#top-tabs .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => switchTopTab(btn.dataset.tab));
  });
}

function switchTopTab(tab) {
  activeTopTab = tab;
  currentPage = 1;
  document.querySelectorAll("#top-tabs .mnt-pill").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.getElementById("ref-toolbar").hidden = tab !== "reference";
  document.getElementById("search-wrap").hidden = tab !== "users";

  const addBtn = document.getElementById("add-btn");
  if (tab === "users") {
    addBtn.hidden = !canWrite("users");
    addBtn.textContent = "+ Add user";
    addBtn.onclick = () => openUserModal(null);
    renderUsers();
  } else if (tab === "depots") {
    addBtn.hidden = !canWrite("depots");
    addBtn.textContent = "+ Add depot";
    addBtn.onclick = () => openDepotModal();
    renderDepots();
  } else if (tab === "workshops") {
    addBtn.hidden = !canWrite("workshops");
    addBtn.textContent = "+ Add workshop";
    addBtn.onclick = () => openWorkshopModal();
    renderWorkshops();
  } else {
    addBtn.hidden = true; // reference-data "add" lives inline per-table, see renderReference
    renderReference();
  }
}

// =========================================================================
// USERS
// =========================================================================
function scopeLabel(u) {
  if (u.DepotId) return depots.find((d) => d.DepotId === u.DepotId)?.DepotName || `Depot #${u.DepotId}`;
  if (u.WorkshopId) return workshops.find((w) => w.WorkshopId === u.WorkshopId)?.WorkshopName || `Workshop #${u.WorkshopId}`;
  if (u.DriverId) return drivers.find((d) => d.DriverId === u.DriverId)?.FullName || `Driver #${u.DriverId}`;
  if (u.MechanicId) return mechanics.find((m) => m.MechanicId === u.MechanicId)?.FullName || `Mechanic #${u.MechanicId}`;
  return "–";
}

function renderUsers() {
  document.getElementById("table-head").innerHTML = `<tr><th>Name</th><th>Role</th><th>Scope</th><th>Status</th><th></th></tr>`;
  const term = searchTerm.trim().toLowerCase();
  const rows = users.filter((u) => !term || u.Username.toLowerCase().includes(term) || u.Email.toLowerCase().includes(term));

  const body = document.getElementById("table-body");
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="5" class="mnt-state">No users match.</td></tr>`;
    paginateAdminTable();
    return;
  }
  body.innerHTML = rows
    .map((u) => {
      const role = roles.find((r) => r.RoleId === u.RoleId)?.RoleName || `#${u.RoleId}`;
      return `
        <tr>
          <td>${UI.escapeHtml(u.Username)}</td>
          <td>${UI.escapeHtml(role)}</td>
          <td>${UI.escapeHtml(scopeLabel(u))}</td>
          <td><span class="mnt-chip ${u.IsActive ? "mnt-chip-ok" : "mnt-chip-neutral"}">${u.IsActive ? "Active" : "Inactive"}</span></td>
          <td class="mnt-actions-cell">${canWrite("users") ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-user" data-id="${u.UserId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll(".edit-user").forEach((a) =>
    a.addEventListener("click", () => {
      openUserModal(users.find((u) => u.UserId === Number(a.dataset.id)));
    })
  );
  paginateAdminTable();
}

function changeAdminPage(page) {
  currentPage = page;
  if (activeTopTab === "users") renderUsers();
  else if (activeTopTab === "depots") renderDepots();
  else if (activeTopTab === "workshops") renderWorkshops();
  else renderReference();
}

function paginateAdminTable() {
  currentPage = MNT.paginate("table-body", {
    id: "admin-entities",
    page: currentPage,
    onPageChange: changeAdminPage,
  });
}

let editingUser = null;

function scopeFieldFor(roleName) {
  // Which FK column a role's scope lives on, and what to pick it from.
  if (roleName === "Depot Manager") return { field: "DepotId", label: "Depot", options: depots, idKey: "DepotId", nameKey: "DepotName" };
  if (roleName === "Workshop Manager") return { field: "WorkshopId", label: "Workshop", options: workshops, idKey: "WorkshopId", nameKey: "WorkshopName" };
  if (roleName === "Driver") return { field: "DriverId", label: "Driver", options: drivers, idKey: "DriverId", nameKey: "FullName" };
  if (roleName === "Mechanic") return { field: "MechanicId", label: "Mechanic", options: mechanics, idKey: "MechanicId", nameKey: "FullName" };
  return null;
}

function refreshScopeField() {
  const roleName = roles.find((r) => r.RoleId === Number(document.getElementById("user-role").value))?.RoleName;
  const scope = scopeFieldFor(roleName);
  const wrap = document.getElementById("user-scope-wrap");
  const select = document.getElementById("user-scope");
  if (!scope) {
    wrap.hidden = true;
    select.innerHTML = "";
    return;
  }
  wrap.hidden = false;
  document.getElementById("user-scope-label").textContent = scope.label;
  select.innerHTML = scope.options.map((o) => `<option value="${o[scope.idKey]}">${UI.escapeHtml(o[scope.nameKey])}</option>`).join("");
}

function openUserModal(user) {
  editingUser = user;
  document.getElementById("user-modal-title").textContent = user ? "Edit user" : "Add user";
  document.getElementById("user-username").value = user?.Username || "";
  document.getElementById("user-username").disabled = !!user; // Username is UNIQUE; keep it simple, don't allow renaming
  document.getElementById("user-email").value = user?.Email || "";
  document.getElementById("user-role").innerHTML = roles.map((r) => `<option value="${r.RoleId}">${UI.escapeHtml(r.RoleName)}</option>`).join("");
  document.getElementById("user-role").value = String(user?.RoleId ?? roles[0]?.RoleId ?? "");
  refreshScopeField();
  if (user) {
    const scope = scopeFieldFor(roles.find((r) => r.RoleId === user.RoleId)?.RoleName);
    if (scope) document.getElementById("user-scope").value = String(user[scope.field] ?? "");
  }
  document.getElementById("user-password-wrap").hidden = !!user; // only set a password when creating
  document.getElementById("user-password-note").hidden = !!user;
  document.getElementById("user-password").value = "";
  document.getElementById("user-status-wrap").hidden = !user;
  document.getElementById("user-status").value = String(user?.IsActive ?? true);
  document.getElementById("user-danger-zone").hidden = !user;
  document.getElementById("user-error").hidden = true;
  MNT.openModal(document.getElementById("user-modal"));
}

function wireUserModal() {
  document.getElementById("user-role").addEventListener("change", refreshScopeField);
  document.getElementById("user-password-gen").addEventListener("click", () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    document.getElementById("user-password").value = Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  });
  document.getElementById("user-cancel").addEventListener("click", () => MNT.closeModal(document.getElementById("user-modal")));
  document.getElementById("user-deactivate-btn").addEventListener("click", async () => {
    if (!editingUser) return;
    try {
      await API.put(`/api/users/${editingUser.UserId}`, { IsActive: false });
      await reloadUsers();
      MNT.closeModal(document.getElementById("user-modal"));
      MNT.toast("User deactivated");
      renderUsers();
    } catch (err) {
      const el = document.getElementById("user-error");
      el.textContent = err.message;
      el.hidden = false;
    }
  });

  document.getElementById("user-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("user-error");
    const btn = document.getElementById("user-save-btn");
    btn.disabled = true;
    try {
      const roleId = Number(document.getElementById("user-role").value);
      const roleName = roles.find((r) => r.RoleId === roleId)?.RoleName;
      const scope = scopeFieldFor(roleName);
      const payload = {
        Email: document.getElementById("user-email").value.trim(),
        RoleId: roleId,
        DriverId: scope?.field === "DriverId" ? Number(document.getElementById("user-scope").value) : null,
        MechanicId: scope?.field === "MechanicId" ? Number(document.getElementById("user-scope").value) : null,
        DepotId: scope?.field === "DepotId" ? Number(document.getElementById("user-scope").value) : null,
        WorkshopId: scope?.field === "WorkshopId" ? Number(document.getElementById("user-scope").value) : null,
      };

      if (editingUser) {
        payload.IsActive = document.getElementById("user-status").value === "true";
        await API.put(`/api/users/${editingUser.UserId}`, payload);
      } else {
        payload.Username = document.getElementById("user-username").value.trim();
        payload.Password = document.getElementById("user-password").value;
        if (!payload.Password) throw new Error("Set a temporary password.");
        await API.post("/api/users", payload);
      }
      await reloadUsers();
      MNT.closeModal(document.getElementById("user-modal"));
      MNT.toast(editingUser ? "User updated" : "User created");
      renderUsers();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
}

async function reloadUsers() {
  users = await API.get("/api/users");
}

// =========================================================================
// DEPOTS
// =========================================================================
function renderDepots() {
  const canW = canWrite("depots");
  document.getElementById("table-head").innerHTML = `<tr><th>Depot</th><th>City</th><th>Actions</th></tr>`;
  const body = document.getElementById("table-body");
  if (!depots.length) { body.innerHTML = `<tr><td colspan="3" class="mnt-state">No depots.</td></tr>`; paginateAdminTable(); return; }
  body.innerHTML = depots.map((d) => `<tr><td>${UI.escapeHtml(d.DepotName)}</td><td>${UI.escapeHtml(d.City)}</td><td class="mnt-actions-cell">${canW ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-depot" data-id="${d.DepotId}">Edit</button>` : ""}</td></tr>`).join("");
  body.querySelectorAll(".edit-depot").forEach((button) => button.addEventListener("click", () => {
    const depot = depots.find((d) => d.DepotId === Number(button.dataset.id));
    MNT.openEditor({
      title: "Edit depot", resource: "depots", id: depot.DepotId, record: depot,
      fields: [
        { name: "DepotName", label: "Depot name", required: true },
        { name: "City", label: "City", required: true },
      ],
      onSaved(updated) { Object.assign(depot, updated); renderDepots(); },
    });
  }));
  paginateAdminTable();
}

function openDepotModal() {
  document.getElementById("depot-name").value = "";
  document.getElementById("depot-city").value = "";
  document.getElementById("depot-error").hidden = true;
  MNT.openModal(document.getElementById("depot-modal"));
}

function wireDepotModal() {
  document.getElementById("depot-cancel").addEventListener("click", () => MNT.closeModal(document.getElementById("depot-modal")));
  document.getElementById("depot-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("depot-error");
    try {
      await API.post("/api/depots", {
        DepotName: document.getElementById("depot-name").value.trim(),
        City: document.getElementById("depot-city").value.trim(),
      });
      depots = await API.get("/api/depots");
      MNT.closeModal(document.getElementById("depot-modal"));
      MNT.toast("Depot added");
      renderDepots();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

// =========================================================================
// WORKSHOPS
// =========================================================================
function renderWorkshops() {
  const canW = canWrite("workshops");
  document.getElementById("table-head").innerHTML = `<tr><th>Workshop</th><th>Depot</th><th>Actions</th></tr>`;
  const body = document.getElementById("table-body");
  if (!workshops.length) { body.innerHTML = `<tr><td colspan="3" class="mnt-state">No workshops.</td></tr>`; paginateAdminTable(); return; }
  body.innerHTML = workshops
    .map((w) => `<tr><td>${UI.escapeHtml(w.WorkshopName)}</td><td>${UI.escapeHtml(depots.find((d) => d.DepotId === w.DepotId)?.DepotName || `#${w.DepotId}`)}</td><td class="mnt-actions-cell">${canW ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-workshop" data-id="${w.WorkshopId}">Edit</button>` : ""}</td></tr>`)
    .join("");
  body.querySelectorAll(".edit-workshop").forEach((button) => button.addEventListener("click", () => {
    const workshop = workshops.find((w) => w.WorkshopId === Number(button.dataset.id));
    MNT.openEditor({
      title: "Edit workshop", resource: "workshops", id: workshop.WorkshopId, record: workshop,
      fields: [
        { name: "WorkshopName", label: "Workshop name", required: true },
        { name: "DepotId", label: "Depot", type: "select", valueType: "number", required: true,
          options: depots.map((d) => ({ value: d.DepotId, label: d.DepotName })) },
      ],
      onSaved(updated) { Object.assign(workshop, updated); renderWorkshops(); },
    });
  }));
  paginateAdminTable();
}

function openWorkshopModal() {
  document.getElementById("workshop-name").value = "";
  document.getElementById("workshop-depot").innerHTML = depots.map((d) => `<option value="${d.DepotId}">${UI.escapeHtml(d.DepotName)}</option>`).join("");
  document.getElementById("workshop-error").hidden = true;
  MNT.openModal(document.getElementById("workshop-modal"));
}

function wireWorkshopModal() {
  document.getElementById("workshop-cancel").addEventListener("click", () => MNT.closeModal(document.getElementById("workshop-modal")));
  document.getElementById("workshop-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("workshop-error");
    try {
      await API.post("/api/workshops", {
        WorkshopName: document.getElementById("workshop-name").value.trim(),
        DepotId: Number(document.getElementById("workshop-depot").value),
      });
      workshops = await API.get("/api/workshops");
      MNT.closeModal(document.getElementById("workshop-modal"));
      MNT.toast("Workshop added");
      renderWorkshops();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

// =========================================================================
// REFERENCE DATA
// =========================================================================
async function renderReference() {
  document.getElementById("ref-select").value = activeRefKey;
  const opt = REF_OPTIONS.find((o) => o.key === activeRefKey);
  const addBtn = document.getElementById("add-btn");

  if (opt.kind === "simple") {
    if (!refCache[opt.key]) refCache[opt.key] = await API.get(`/api/${opt.key}`);
    const rows = refCache[opt.key];
    const cfg = opt.cfg;
    const canW = canWrite(opt.key);
    document.getElementById("table-head").innerHTML = cfg.descField ? `<tr><th>Name</th><th>Description</th><th></th></tr>` : `<tr><th>Name</th><th></th></tr>`;
    document.getElementById("table-body").innerHTML = rows.length
      ? rows.map((r) => `
          <tr>
            <td>${UI.escapeHtml(r[cfg.nameField])}</td>
            ${cfg.descField ? `<td>${UI.escapeHtml(r[cfg.descField] || "–")}</td>` : ""}
            <td class="mnt-actions-cell">${canW ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-simple" data-id="${r[cfg.idField]}">Edit</button> <a href="#" class="del-simple" data-id="${r[cfg.idField]}">Delete</a>` : ""}</td>
          </tr>`).join("")
      : `<tr><td colspan="${cfg.descField ? 3 : 2}" class="mnt-state">No rows yet.</td></tr>`;
    document.querySelectorAll(".del-simple").forEach((a) =>
      a.addEventListener("click", async (e) => {
        e.preventDefault();
        if (!confirm("Delete this row? This can fail if other records reference it.")) return;
        try {
          await API.del(`/api/${opt.key}/${a.dataset.id}`);
          refCache[opt.key] = await API.get(`/api/${opt.key}`);
          renderReference();
        } catch (err) { alert(err.message); }
      })
    );
    document.querySelectorAll(".edit-simple").forEach((button) =>
      button.addEventListener("click", () => {
        const row = rows.find((r) => r[cfg.idField] === Number(button.dataset.id));
        MNT.openEditor({
          title: `Edit ${cfg.label.replace(/s$/, "")}`,
          resource: cfg.slug,
          id: row[cfg.idField],
          record: row,
          fields: [
            { name: cfg.nameField, label: "Name", required: true },
            ...(cfg.descField ? [{ name: cfg.descField, label: "Description", type: "textarea", nullable: true }] : []),
          ],
          onSaved(updated) { Object.assign(row, updated); renderReference(); },
        });
      })
    );
    addBtn.hidden = !canW;
    addBtn.textContent = "+ Add";
    addBtn.onclick = () => openSimpleModal(cfg);
  }

  else if (opt.kind === "penalty") {
    if (!refCache.severities) refCache.severities = await API.get("/api/severity-levels");
    if (!refCache["safety-event-penalty-rules"]) refCache["safety-event-penalty-rules"] = await API.get("/api/safety-event-penalty-rules");
    const rows = refCache["safety-event-penalty-rules"];
    const canW = canWrite("safety-event-penalty-rules");
    document.getElementById("table-head").innerHTML = `<tr><th>Severity</th><th>Points</th><th>+Points</th><th>Condition</th><th>Effective</th><th></th></tr>`;
    document.getElementById("table-body").innerHTML = rows.length
      ? rows.map((r) => {
          const sev = refCache.severities.find((s) => s.SeverityId === r.SeverityId)?.SeverityName || `#${r.SeverityId}`;
          return `
            <tr>
              <td>${UI.escapeHtml(sev)}</td>
              <td>-${Number(r.PointsDeducted)}</td>
              <td>${r.AdditionalDeductionPoints != null ? `-${Number(r.AdditionalDeductionPoints)}` : "–"}</td>
              <td>${UI.escapeHtml(r.ConditionDescription || "–")}</td>
              <td>${MNT.formatDate(r.EffectiveFrom)}${r.EffectiveTo ? ` → ${MNT.formatDate(r.EffectiveTo)}` : ""}</td>
              <td class="mnt-actions-cell">${canW ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-penalty" data-id="${r.RuleId}">Edit</button>` : ""}</td>
            </tr>`;
        }).join("")
      : `<tr><td colspan="6" class="mnt-state">No penalty rules yet.</td></tr>`;
    document.querySelectorAll(".edit-penalty").forEach((a) =>
      a.addEventListener("click", () => { openPenaltyModal(rows.find((r) => r.RuleId === Number(a.dataset.id))); })
    );
    addBtn.hidden = !canW;
    addBtn.textContent = "+ Add rule";
    addBtn.onclick = () => openPenaltyModal(null);
  }

  else if (opt.kind === "requirement") {
    const cfg = opt.cfg;
    if (!refCache[cfg.aSlug]) refCache[cfg.aSlug] = await API.get(`/api/${cfg.aSlug}`);
    if (!refCache.certifications) refCache.certifications = await API.get("/api/certifications");
    if (!refCache[cfg.slug]) refCache[cfg.slug] = await API.get(`/api/${cfg.slug}`);
    const rows = refCache[cfg.slug];
    const canW = canWrite(cfg.slug);
    document.getElementById("table-head").innerHTML = `<tr><th>${cfg.aLabel}</th><th>Certification</th><th></th></tr>`;
    document.getElementById("table-body").innerHTML = rows.length
      ? rows.map((r) => {
          const aName = refCache[cfg.aSlug].find((x) => x[cfg.aIdField] === r[cfg.aIdField])?.[cfg.aNameField] || `#${r[cfg.aIdField]}`;
          const certName = refCache.certifications.find((c) => c.CertificationId === r.CertificationId)?.CertificationName || `#${r.CertificationId}`;
          return `<tr><td>${UI.escapeHtml(aName)}</td><td>${UI.escapeHtml(certName)}</td><td class="mnt-actions-cell">${canW ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-req" data-id="${r.RequirementId}">Edit</button> <a href="#" class="del-req" data-id="${r.RequirementId}">Delete</a>` : ""}</td></tr>`;
        }).join("")
      : `<tr><td colspan="3" class="mnt-state">No requirements yet.</td></tr>`;
    document.querySelectorAll(".del-req").forEach((a) =>
      a.addEventListener("click", async (e) => {
        e.preventDefault();
        if (!confirm("Delete this requirement?")) return;
        try {
          await API.del(`/api/${cfg.slug}/${a.dataset.id}`);
          refCache[cfg.slug] = await API.get(`/api/${cfg.slug}`);
          renderReference();
        } catch (err) { alert(err.message); }
      })
    );
    document.querySelectorAll(".edit-req").forEach((button) =>
      button.addEventListener("click", () => {
        const row = rows.find((r) => r.RequirementId === Number(button.dataset.id));
        MNT.openEditor({
          title: `Edit ${cfg.label.replace(/s$/, "")}`,
          resource: cfg.slug,
          id: row.RequirementId,
          record: row,
          fields: [
            { name: cfg.aIdField, label: cfg.aLabel, type: "select", valueType: "number", required: true,
              options: refCache[cfg.aSlug].map((r) => ({ value: r[cfg.aIdField], label: r[cfg.aNameField] })) },
            { name: "CertificationId", label: "Certification", type: "select", valueType: "number", required: true,
              options: refCache.certifications.map((c) => ({ value: c.CertificationId, label: c.CertificationName })) },
          ],
          onSaved(updated) { Object.assign(row, updated); renderReference(); },
        });
      })
    );
    addBtn.hidden = !canW;
    addBtn.textContent = "+ Add requirement";
    addBtn.onclick = () => openRequirementModal(cfg);
  }

  paginateAdminTable();
}

// --- Simple lookup add modal ---
let simpleCfg = null;
function openSimpleModal(cfg) {
  simpleCfg = cfg;
  document.getElementById("simple-modal-title").textContent = `Add ${cfg.label.replace(/s$/, "")}`;
  document.getElementById("simple-name").value = "";
  document.getElementById("simple-desc").value = "";
  document.getElementById("simple-desc-wrap").hidden = !cfg.descField;
  document.getElementById("simple-error").hidden = true;
  MNT.openModal(document.getElementById("simple-modal"));
}
function wireSimpleModal() {
  document.getElementById("simple-cancel").addEventListener("click", () => MNT.closeModal(document.getElementById("simple-modal")));
  document.getElementById("simple-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("simple-error");
    try {
      const payload = { [simpleCfg.nameField]: document.getElementById("simple-name").value.trim() };
      if (simpleCfg.descField) payload[simpleCfg.descField] = document.getElementById("simple-desc").value.trim() || null;
      await API.post(`/api/${simpleCfg.slug}`, payload);
      refCache[simpleCfg.slug] = await API.get(`/api/${simpleCfg.slug}`);
      MNT.closeModal(document.getElementById("simple-modal"));
      MNT.toast("Added");
      renderReference();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

// --- Penalty rule modal ---
let editingPenalty = null;
async function openPenaltyModal(rule) {
  editingPenalty = rule;
  document.getElementById("penalty-modal-title").textContent = rule ? "Edit penalty rule" : "Add penalty rule";
  if (!refCache.severities) refCache.severities = await API.get("/api/severity-levels");
  document.getElementById("penalty-severity").innerHTML = refCache.severities.map((s) => `<option value="${s.SeverityId}">${UI.escapeHtml(s.SeverityName)}</option>`).join("");
  document.getElementById("penalty-severity").value = String(rule?.SeverityId ?? refCache.severities[0]?.SeverityId ?? "");
  document.getElementById("penalty-points").value = rule?.PointsDeducted ?? "";
  document.getElementById("penalty-additional").value = rule?.AdditionalDeductionPoints ?? "";
  document.getElementById("penalty-condition").value = rule?.ConditionDescription ?? "";
  document.getElementById("penalty-from").value = rule?.EffectiveFrom ?? new Date().toISOString().slice(0, 10);
  document.getElementById("penalty-to").value = rule?.EffectiveTo ?? "";
  document.getElementById("penalty-error").hidden = true;
  MNT.openModal(document.getElementById("penalty-modal"));
}
function wirePenaltyModal() {
  document.getElementById("penalty-cancel").addEventListener("click", () => MNT.closeModal(document.getElementById("penalty-modal")));
  document.getElementById("penalty-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("penalty-error");
    try {
      const payload = {
        SeverityId: Number(document.getElementById("penalty-severity").value),
        PointsDeducted: Number(document.getElementById("penalty-points").value),
        AdditionalDeductionPoints: document.getElementById("penalty-additional").value === "" ? null : Number(document.getElementById("penalty-additional").value),
        ConditionDescription: document.getElementById("penalty-condition").value.trim() || null,
        EffectiveFrom: document.getElementById("penalty-from").value,
        EffectiveTo: document.getElementById("penalty-to").value || null,
      };
      if (editingPenalty) await API.put(`/api/safety-event-penalty-rules/${editingPenalty.RuleId}`, payload);
      else await API.post("/api/safety-event-penalty-rules", payload);
      refCache["safety-event-penalty-rules"] = await API.get("/api/safety-event-penalty-rules");
      MNT.closeModal(document.getElementById("penalty-modal"));
      MNT.toast("Penalty rule saved");
      renderReference();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

// --- Requirement modal ---
let requirementCfg = null;
async function openRequirementModal(cfg) {
  requirementCfg = cfg;
  document.getElementById("requirement-modal-title").textContent = `Add ${cfg.label.replace(/s$/, "")}`;
  document.getElementById("requirement-a-label").textContent = cfg.aLabel;
  if (!refCache[cfg.aSlug]) refCache[cfg.aSlug] = await API.get(`/api/${cfg.aSlug}`);
  if (!refCache.certifications) refCache.certifications = await API.get("/api/certifications");
  document.getElementById("requirement-a").innerHTML = refCache[cfg.aSlug].map((r) => `<option value="${r[cfg.aIdField]}">${UI.escapeHtml(r[cfg.aNameField])}</option>`).join("");
  document.getElementById("requirement-b").innerHTML = refCache.certifications.map((c) => `<option value="${c.CertificationId}">${UI.escapeHtml(c.CertificationName)}</option>`).join("");
  document.getElementById("requirement-error").hidden = true;
  MNT.openModal(document.getElementById("requirement-modal"));
}
function wireRequirementModal() {
  document.getElementById("requirement-cancel").addEventListener("click", () => MNT.closeModal(document.getElementById("requirement-modal")));
  document.getElementById("requirement-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("requirement-error");
    try {
      const payload = {
        [requirementCfg.aIdField]: Number(document.getElementById("requirement-a").value),
        CertificationId: Number(document.getElementById("requirement-b").value),
      };
      await API.post(`/api/${requirementCfg.slug}`, payload);
      refCache[requirementCfg.slug] = await API.get(`/api/${requirementCfg.slug}`);
      MNT.closeModal(document.getElementById("requirement-modal"));
      MNT.toast("Requirement added");
      renderReference();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

load();
