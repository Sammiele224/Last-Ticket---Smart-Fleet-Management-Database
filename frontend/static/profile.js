// Self-service profile. Dedicated /api/me endpoints whitelist personal fields;
// generic RBAC still protects role, scope, status, codes and certifications.
let me = null;

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "profile" });
  wireForms();

  try {
    me = await API.get("/api/me");
    renderAccount();
    await renderProfileBody();
  } catch (err) {
    document.getElementById("identity-card").innerHTML = `<div class="mnt-state mnt-state-error">Couldn't load your profile: ${UI.escapeHtml(err.message)}</div>`;
  }
}

function statusChip(status) {
  const value = (status || "").toLowerCase();
  if (["eligible", "active", "valid"].includes(value)) return `<span class="mnt-chip mnt-chip-ok">${UI.escapeHtml(status)}</span>`;
  if (["suspended", "blocked", "inactive"].includes(value)) return `<span class="mnt-chip mnt-chip-bad">${UI.escapeHtml(status)}</span>`;
  return `<span class="mnt-chip mnt-chip-neutral">${UI.escapeHtml(status || "Unknown")}</span>`;
}

function identityHeader({ name, chipHtml, metaParts }) {
  document.getElementById("identity-card").innerHTML = `
    <div class="mnt-page-header" style="margin-bottom:0;">
      <div>
        <h1 style="margin:0;">${UI.escapeHtml(name)}</h1>
        <p class="mnt-subtitle">${metaParts.filter(Boolean).map(UI.escapeHtml).join(" · ")}</p>
      </div>
      ${chipHtml || ""}
    </div>`;
}

function renderAccount() {
  document.getElementById("subtitle").textContent = me.role;
  document.getElementById("profile-username").value = me.username;
  document.getElementById("profile-role").value = me.role;
  document.getElementById("profile-account-email").value = me.email;
  document.getElementById("account-card").hidden = false;
  document.getElementById("password-card").hidden = false;
}

function certExpiryChip(expiryDate) {
  if (!expiryDate) return `<span class="mnt-chip mnt-chip-neutral">No expiry</span>`;
  const days = Math.floor((new Date(expiryDate) - Date.now()) / 86_400_000);
  if (days < 0) return `<span class="mnt-chip mnt-chip-bad">Expired</span>`;
  if (days <= 30) return `<span class="mnt-chip mnt-chip-caution">Expiring in ${days}d</span>`;
  return `<span class="mnt-chip mnt-chip-ok">Valid</span>`;
}

function renderCerts(rows, certificationsById) {
  const card = document.getElementById("certs-card");
  const list = document.getElementById("certs-list");
  card.hidden = false;
  if (!rows.length) {
    list.innerHTML = `<div class="mnt-state">No certifications on file.</div>`;
    return;
  }
  list.innerHTML = rows.map((certification) => {
    const name = certificationsById[certification.CertificationId]?.CertificationName || `Certification #${certification.CertificationId}`;
    return `
      <div class="mnt-activity">
        <div class="mnt-activity-top">
          <div>
            <div class="mnt-activity-title">${UI.escapeHtml(name)}</div>
            <div class="mnt-activity-meta">Issued ${MNT.formatDate(certification.IssueDate)}${certification.ExpiryDate ? ` · Expires ${MNT.formatDate(certification.ExpiryDate)}` : ""}</div>
          </div>
          ${certExpiryChip(certification.ExpiryDate)}
        </div>
      </div>`;
  }).join("");
}

async function certificationsLookup() {
  const { byId } = await MNT.indexBy("/api/certifications", "CertificationId");
  return byId;
}

function personalInput(id, label, value, { type = "text", max = 100 } = {}) {
  return `
    <div class="mnt-field">
      <label for="${id}">${UI.escapeHtml(label)}</label>
      <input id="${id}" type="${type}" maxlength="${max}" value="${UI.escapeHtml(value || "")}" />
    </div>`;
}

async function renderProfileBody() {
  document.getElementById("personal-card").hidden = true;
  document.getElementById("certs-card").hidden = true;

  if (me.scope.driver_id) await renderDriver();
  else if (me.scope.mechanic_id) await renderMechanic();
  else await renderAccountOnly();
}

async function renderDriver() {
  const [driver, depots, certRows, certsById] = await Promise.all([
    API.get(`/api/drivers/${me.scope.driver_id}`),
    API.get("/api/depots"),
    API.get("/api/driver-certifications"),
    certificationsLookup(),
  ]);
  const depotName = depots.find((depot) => depot.DepotId === driver.DepotId)?.DepotName;
  identityHeader({
    name: driver.FullName,
    chipHtml: statusChip(driver.OperationalStatus),
    metaParts: [driver.DriverCode, depotName, driver.EmploymentStatus],
  });

  document.getElementById("personal-title").textContent = "Driver contact details";
  document.getElementById("personal-note").textContent = "You can maintain your contact details. Driver code, depot and operational status remain managed fleet records.";
  document.getElementById("personal-fields").innerHTML = `
    ${personalInput("personal-full-name", "Full name", driver.FullName, { max: 100 })}
    <div class="mnt-field-row">
      ${personalInput("personal-phone", "Phone number", driver.PhoneNumber, { type: "tel", max: 20 })}
      ${personalInput("personal-email", "Driver contact email", driver.Email, { type: "email", max: 100 })}
    </div>
    <div class="mnt-field-row">
      ${personalInput("personal-emergency-name", "Emergency contact", driver.EmergencyContactName, { max: 100 })}
      ${personalInput("personal-emergency-phone", "Emergency phone", driver.EmergencyContactPhone, { type: "tel", max: 20 })}
    </div>`;
  document.getElementById("personal-card").hidden = false;
  renderCerts(certRows, certsById);
}

async function renderMechanic() {
  const [mechanic, workshops, certRows, certsById] = await Promise.all([
    API.get(`/api/mechanics/${me.scope.mechanic_id}`),
    API.get("/api/workshops"),
    API.get("/api/mechanic-certifications"),
    certificationsLookup(),
  ]);
  const workshopName = workshops.find((workshop) => workshop.WorkshopId === mechanic.WorkshopId)?.WorkshopName;
  identityHeader({
    name: mechanic.FullName,
    chipHtml: statusChip(mechanic.EmploymentStatus),
    metaParts: [mechanic.MechanicCode, workshopName],
  });

  document.getElementById("personal-title").textContent = "Personal details";
  document.getElementById("personal-note").textContent = "This schema stores only your name as a self-service personal field. Workshop, mechanic code and employment status remain managed records.";
  document.getElementById("personal-fields").innerHTML = personalInput("personal-full-name", "Full name", mechanic.FullName, { max: 100 });
  document.getElementById("personal-card").hidden = false;
  renderCerts(certRows, certsById);
}

async function renderAccountOnly() {
  const metaParts = [me.email];
  if (me.scope.depot_id) {
    const depots = await API.get("/api/depots");
    metaParts.push(depots.find((depot) => depot.DepotId === me.scope.depot_id)?.DepotName);
  }
  if (me.scope.workshop_id) {
    const workshops = await API.get("/api/workshops");
    metaParts.push(workshops.find((workshop) => workshop.WorkshopId === me.scope.workshop_id)?.WorkshopName);
  }
  identityHeader({
    name: me.username,
    chipHtml: `<span class="mnt-chip mnt-chip-neutral">${UI.escapeHtml(me.role)}</span>`,
    metaParts,
  });
}

function showError(id, error) {
  const element = document.getElementById(id);
  element.textContent = error.message || String(error);
  element.hidden = false;
}

function clearError(id) {
  const element = document.getElementById(id);
  element.textContent = "";
  element.hidden = true;
}

async function refreshCachedAccount(updated) {
  me = API.saveCurrentUser(updated);
  renderAccount();
  await SiteHeader.mount({ active: "profile" });
}

function wireForms() {
  document.getElementById("account-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError("account-error");
    const button = document.getElementById("account-save");
    button.disabled = true;
    try {
      const updated = await API.put("/api/me", {
        account_email: document.getElementById("profile-account-email").value,
      });
      await refreshCachedAccount(updated);
      await renderProfileBody();
      MNT.toast("Account details saved");
    } catch (err) {
      showError("account-error", err);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("personal-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError("personal-error");
    const button = document.getElementById("personal-save");
    button.disabled = true;
    try {
      const payload = { full_name: document.getElementById("personal-full-name").value };
      if (me.scope.driver_id) {
        Object.assign(payload, {
          phone_number: document.getElementById("personal-phone").value,
          driver_email: document.getElementById("personal-email").value,
          emergency_contact_name: document.getElementById("personal-emergency-name").value,
          emergency_contact_phone: document.getElementById("personal-emergency-phone").value,
        });
      }
      const updated = await API.put("/api/me", payload);
      await refreshCachedAccount(updated);
      await renderProfileBody();
      MNT.toast("Personal details saved");
    } catch (err) {
      showError("personal-error", err);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError("password-error");
    const currentPassword = document.getElementById("current-password").value;
    const newPassword = document.getElementById("new-password").value;
    const confirmation = document.getElementById("confirm-password").value;
    if (newPassword !== confirmation) {
      showError("password-error", new Error("New password and confirmation do not match"));
      return;
    }
    const button = document.getElementById("password-save");
    button.disabled = true;
    try {
      await API.post("/api/me/password", {
        current_password: currentPassword,
        new_password: newPassword,
      });
      event.target.reset();
      MNT.toast("Password changed successfully");
    } catch (err) {
      showError("password-error", err);
    } finally {
      button.disabled = false;
    }
  });
}

load();
