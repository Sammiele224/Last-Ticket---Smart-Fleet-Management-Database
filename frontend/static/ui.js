// ui.js — small rendering helpers shared by every page. Include AFTER api.js:
//   <script src="api.js"></script>
//   <script src="ui.js"></script>
//
// Nothing here is a framework — just a few functions so you don't rewrite the
// header, tables and stat tiles on every page. Use whichever you need.

const UI = (() => {
  // Escape untrusted values before putting them in innerHTML (prevents the
  // page from breaking — or worse — on data that contains < > & " characters).
  function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  const resolve = (elOrId) =>
    typeof elOrId === "string" ? document.getElementById(elOrId) : elOrId;

  // Pages register their own links here (or pass `nav` to mountHeader) so the
  // top navigation grows as you add pages. { label, href }.
  const NAV = [{ label: "Dashboard", href: "index.html" }];

  // Inject the shared top bar (title, nav, health badge, user, sign-out) into
  // an element — by default <header id="app-header"></header>. Also starts the
  // health-badge poller. Call once, after requireAuth().
  function mountHeader(opts = {}) {
    const {
      mountId = "app-header",
      title = "🚚 Smart Fleet Management",
      active = "",
      nav = NAV,
    } = opts;
    const host = document.getElementById(mountId);
    if (!host) return;

    const links = nav
      .map(
        (n) =>
          `<a class="nav-link${n.href === active ? " active" : ""}" href="${escapeHtml(
            n.href
          )}">${escapeHtml(n.label)}</a>`
      )
      .join("");

    host.classList.add("topbar");
    host.innerHTML = `
      <div class="topbar-left">
        <h1>${escapeHtml(title)}</h1>
        <nav class="topnav">${links}</nav>
      </div>
      <div class="topbar-right">
        <span id="app-health" class="badge">checking…</span>
        <span id="app-userinfo" class="userinfo"></span>
        <button id="app-logout" class="logout-btn" type="button">Sign out</button>
      </div>`;

    const user = API.currentUser();
    if (user && user.username) {
      document.getElementById("app-userinfo").textContent = `${user.username} · ${user.role}`;
    }
    document.getElementById("app-logout").addEventListener("click", API.logout);

    startHealthBadge();
  }

  async function checkHealth() {
    const badge = document.getElementById("app-health");
    if (!badge) return;
    try {
      const h = await API.get("/api/health");
      const ok = h.status === "ok";
      badge.textContent = ok ? "API online" : "API degraded";
      badge.className = "badge " + (ok ? "ok" : "bad");
    } catch {
      badge.textContent = "API offline";
      badge.className = "badge bad";
    }
  }

  function startHealthBadge() {
    checkHealth();
    setInterval(checkHealth, 15000);
  }

  // Render an array of objects as a table. Columns come from the first row.
  function renderTable(elOrId, rows) {
    const el = resolve(elOrId);
    if (!el) return;
    if (!rows || rows.length === 0) {
      el.innerHTML = "<tbody><tr><td>No data.</td></tr></tbody>";
      return;
    }
    const cols = Object.keys(rows[0]);
    const head = `<thead><tr>${cols.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead>`;
    const body = rows
      .map((r) => `<tr>${cols.map((c) => `<td>${escapeHtml(r[c])}</td>`).join("")}</tr>`)
      .join("");
    el.innerHTML = `${head}<tbody>${body}</tbody>`;
  }

  // Render a { label: value } object as stat tiles.
  function renderTiles(elOrId, stats) {
    const el = resolve(elOrId);
    if (!el) return;
    el.innerHTML = Object.entries(stats)
      .map(
        ([label, value]) => `
        <div class="tile">
          <div class="value">${escapeHtml(value)}</div>
          <div class="label">${escapeHtml(label.replace(/_/g, " "))}</div>
        </div>`
      )
      .join("");
  }

  return { escapeHtml, NAV, mountHeader, checkHealth, renderTable, renderTiles };
})();

window.UI = UI;
