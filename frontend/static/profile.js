// My Profile — page 3. No mockup was provided for this page (see
// PROFILE_REPORTS_NOTES.md), so it reuses the same colors.css/maintenance.css
// visual language as the Maintenance pages rather than matching a specific
// design.
//
// "My profile" means something different depending on who's signed in:
//   - Driver   -> their Driver row (contact, emergency contact, certs)
//   - Mechanic -> their Mechanic row (no contact fields exist on that table
//                 at all — see the notes file — plus certs)
//   - everyone else (Admin/Auditor/Safety Officer/Depot Manager/Workshop
//     Manager) -> there's no per-role profile table, just the User account
//     row and whatever depot/workshop they're scoped to.
// GET /api/me returns which of driver_id/mechanic_id/depot_id/workshop_id is
// set, so that's what branches the rendering below.

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "profile" });

  let me;
  try {
    me = await API.get("/api/me");
  } catch (err) {
    document.getElementById("identity-card").innerHTML = `<div class="mnt-state mnt-state-error">Couldn't load your profile: ${UI.escapeHtml(err.message)}</div>`;
    return;
  }

  document.getElementById("subtitle").textContent = me.role;

  try {
    if (me.scope.driver_id) await renderDriver(me);
    else if (me.scope.mechanic_id) await renderMechanic(me);
    else await renderAccountOnly(me);
  } catch (err) {
    document.getElementById("identity-card").innerHTML = `<div class="mnt-state mnt-state-error">Couldn't load your profile: ${UI.escapeHtml(err.message)}</div>`;
  }
}

function statusChip(status) {
  const v = (status || "").toLowerCase();
  if (["eligible", "active", "valid"].includes(v)) return `<span class="mnt-chip mnt-chip-ok">${UI.escapeHtml(status)}</span>`;
  if (["suspended", "blocked", "inactive"].includes(v)) return `<span class="mnt-chip mnt-chip-bad">${UI.escapeHtml(status)}</span>`;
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

function contactField(label, value) {
  return `<div class="mnt-stat"><div class="mnt-stat-label">${UI.escapeHtml(label)}</div><div class="mnt-stat-value" style="font-size:1rem;">${value ? UI.escapeHtml(value) : "–"}</div></div>`;
}

function certExpiryChip(expiryDate) {
  if (!expiryDate) return `<span class="mnt-chip mnt-chip-neutral">No expiry</span>`;
  const days = Math.floor((new Date(expiryDate) - Date.now()) / 86_400_000);
  if (days < 0) return `<span class="mnt-chip mnt-chip-bad">Expired</span>`;
  if (days <= 30) return `<span class="mnt-chip mnt-chip-caution">Expiring in ${days}d</span>`;
  return `<span class="mnt-chip mnt-chip-ok">Valid</span>`;
}

async function renderCerts(rows, byIdCerts) {
  const card = document.getElementById("certs-card");
  const list = document.getElementById("certs-list");
  card.hidden = false;
  if (!rows.length) {
    list.innerHTML = `<div class="mnt-state">No certifications on file.</div>`;
    return;
  }
  list.innerHTML = rows
    .map((c) => {
      const name = byIdCerts[c.CertificationId]?.CertificationName || `Certification #${c.CertificationId}`;
      return `
        <div class="mnt-activity">
          <div class="mnt-activity-top">
            <div>
              <div class="mnt-activity-title">${UI.escapeHtml(name)}</div>
              <div class="mnt-activity-meta">Issued ${MNT.formatDate(c.IssueDate)}${c.ExpiryDate ? ` · Expires ${MNT.formatDate(c.ExpiryDate)}` : ""}</div>
            </div>
            ${certExpiryChip(c.ExpiryDate)}
          </div>
        </div>`;
    })
    .join("");
}

async function certificationsLookup() {
  const { byId } = await MNT.indexBy("/api/certifications", "CertificationId");
  return byId;
}

async function renderDriver(me) {
  const [driver, depots] = await Promise.all([
    API.get(`/api/drivers/${me.scope.driver_id}`),
    API.get("/api/depots"),
  ]);
  const depotName = depots.find((d) => d.DepotId === driver.DepotId)?.DepotName;

  identityHeader({
    name: driver.FullName,
    chipHtml: statusChip(driver.OperationalStatus),
    metaParts: [driver.DriverCode, depotName, driver.EmploymentStatus],
  });

  document.getElementById("contact-card").hidden = false;
  document.getElementById("contact-fields").innerHTML = [
    contactField("Phone", driver.PhoneNumber),
    contactField("Email", driver.Email),
    contactField("Emergency contact", driver.EmergencyContactName),
    contactField("Emergency phone", driver.EmergencyContactPhone),
  ].join("");

  const [certRows, certsById] = await Promise.all([
    API.get("/api/driver-certifications"),
    certificationsLookup(),
  ]);
  await renderCerts(certRows, certsById);
}

async function renderMechanic(me) {
  const [mechanic, workshops] = await Promise.all([
    API.get(`/api/mechanics/${me.scope.mechanic_id}`),
    API.get("/api/workshops"),
  ]);
  const workshopName = workshops.find((w) => w.WorkshopId === mechanic.WorkshopId)?.WorkshopName;

  identityHeader({
    name: mechanic.FullName,
    chipHtml: statusChip(mechanic.EmploymentStatus),
    metaParts: [mechanic.MechanicCode, workshopName],
  });

  // No contact-card: the Mechanic table has no phone/email/contact columns
  // at all (see PROFILE_REPORTS_NOTES.md) — nothing to show there.

  const [certRows, certsById] = await Promise.all([
    API.get("/api/mechanic-certifications"),
    certificationsLookup(),
  ]);
  await renderCerts(certRows, certsById);
}

async function renderAccountOnly(me) {
  const metaParts = [me.email];
  if (me.scope.depot_id) {
    const depots = await API.get("/api/depots");
    metaParts.push(depots.find((d) => d.DepotId === me.scope.depot_id)?.DepotName);
  }
  if (me.scope.workshop_id) {
    const workshops = await API.get("/api/workshops");
    metaParts.push(workshops.find((w) => w.WorkshopId === me.scope.workshop_id)?.WorkshopName);
  }

  identityHeader({
    name: me.username,
    chipHtml: `<span class="mnt-chip mnt-chip-neutral">${UI.escapeHtml(me.role)}</span>`,
    metaParts,
  });

  document.getElementById("contact-card").hidden = false;
  document.getElementById("contact-fields").innerHTML = contactField("Email", me.email);
  // No certs-card: certifications only exist for Driver/Mechanic in this schema.
}

load();
