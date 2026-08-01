// site-header.js — the reusable branded top navigation bar.
//
// Reuse it on any page in three steps:
//   1. Put a mount point in the body:   <div id="site-header"></div>
//   2. Load api.js, then this script:   <script src="api.js"></script>
//                                       <script src="components/site-header.js"></script>
//   3. Mount it (after the DOM exists):  SiteHeader.mount({ active: "vehicles" });
//
// The matching CSS (site-header.css, next to this file) is injected for you.
//
// ROLE AWARENESS
// The bar only shows links the signed-in user is actually allowed to open.
// It does NOT keep its own copy of the permission rules — it asks the backend
// via GET /api/resources (which returns exactly the tables the current role can
// read) and shows a link only when its resource is in that list. So the menu
// can never drift out of sync with the real RBAC policy in the backend. Items
// that aren't a single table (e.g. Reports) are gated by an explicit role list.
//
// This is convenience/UX only — the backend still enforces every request. A
// hidden link is not a security control; the API is.

const SiteHeader = (() => {
  // Resolve this script's folder so we can load the sibling CSS file.
  const _self = document.currentScript;

  function ensureStyles() {
    if (document.getElementById("site-header-css")) return;
    const href = new URL("site-header.css", _self.src).href;
    const link = document.createElement("link");
    link.id = "site-header-css";
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }

  // The full menu. Each item is visible when EITHER:
  //   - `resource` is a slug the user can read (from /api/resources), OR
  //   - `roles` includes the user's role, OR
  //   - neither is set (always visible).
  // A group shows when at least one of its items is visible.
  // `key` is used for the `active` highlight (pass it to mount()).
  const GROUPS = [
    {
      label: "Fleet",
      items: [
        { key: "vehicles", label: "Vehicles", href: "vehicles.html", resource: "vehicles" },
        { key: "drivers", label: "Drivers", href: "drivers.html", resource: "drivers" },
        { key: "assignments", label: "Assignments", href: "assignments.html", resource: "vehicle-assignments" },
      ],
    },
    {
      label: "Safety",
      items: [
        { key: "safety-events", label: "Safety Events", href: "safety-events.html", resource: "safety-events" },
        { key: "incident-reviews", label: "Incident Reviews", href: "incident-reviews.html", resource: "incident-reviews" },
        { key: "safety-scores", label: "Safety Scores", href: "safety-scores.html", resource: "driver-safety-scores" },
        { key: "certifications", label: "Certifications", href: "certifications.html", resource: "driver-certifications" },
      ],
    },
    {
      label: "Maintenance",
      items: [
        { key: "predictive-alerts", label: "Predictive Alerts", href: "predictive-alerts.html", resource: "predictive-alerts" },
        { key: "maintenance-jobs", label: "Maintenance Jobs", href: "maintenance-jobs.html", resource: "maintenance-jobs" },
        { key: "mechanics", label: "Mechanics & Load", href: "mechanics.html", resource: "mechanics" },
      ],
    },
    {
      label: "Admin",
      items: [
        { key: "reports", label: "Reports", href: "reports.html", roles: ["Admin", "Auditor"] },
        { key: "users", label: "Users & Reference", href: "users.html", resource: "users" },
      ],
    },
  ];

  // The tag/ticket brand mark. `currentColor` = the CSS text color (white here).
  const LOGO = `
    <svg class="sh-mark" viewBox="0 0 130 56" aria-hidden="true">
      <path d="M6 10 H92 L124 28 L92 46 H6 A6 6 0 0 1 0 40 V16 A6 6 0 0 1 6 10 Z"
            fill="none" stroke="currentColor" stroke-width="4"/>
      <circle cx="20" cy="28" r="2.3" fill="currentColor"/>
      <circle cx="33" cy="28" r="2.3" fill="currentColor"/>
      <circle cx="46" cy="28" r="2.3" fill="currentColor"/>
      <circle cx="59" cy="28" r="2.3" fill="currentColor"/>
      <circle cx="82" cy="28" r="6" fill="#f26a21"/>
    </svg>`;

  const esc = (v) =>
    (window.UI && UI.escapeHtml)
      ? UI.escapeHtml(v)
      : String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  // Ask the backend which resources this role can read. Returns a Set of slugs.
  async function readableSlugs() {
    try {
      const rows = await API.get("/api/resources");
      return new Set(rows.filter((r) => r.can_read).map((r) => r.resource));
    } catch {
      return new Set(); // on failure show nothing but the brand — fail closed
    }
  }

  function itemVisible(item, role, slugs) {
    if (item.roles) return item.roles.includes(role);
    if (item.resource) return slugs.has(item.resource);
    return true;
  }

  // Mount the header. Options:
  //   mountId : element id to render into (default "site-header")
  //   active  : key of the current page's item (e.g. "vehicles") for highlight
  //   home    : where the logo links (default "index.html")
  async function mount(opts = {}) {
    const { mountId = "site-header", active = "", home = "index.html" } = opts;
    const host = document.getElementById(mountId);
    if (!host) return;

    ensureStyles();
    host.className = "site-header";

    const user = API.currentUser() || {};
    const role = user.role || "";
    const slugs = await readableSlugs();

    // Build only the groups/items this role may see.
    const groupsHtml = GROUPS.map((g) => {
      const items = g.items.filter((it) => itemVisible(it, role, slugs));
      if (items.length === 0) return "";
      const isActive = items.some((it) => it.key === active);
      const menu = items
        .map(
          (it) =>
            `<a class="sh-item${it.key === active ? " active" : ""}" href="${esc(it.href)}">${esc(it.label)}</a>`
        )
        .join("");
      return `
        <div class="sh-group${isActive ? " active" : ""}">
          <button type="button" class="sh-top" aria-haspopup="true" aria-expanded="false">
            ${esc(g.label)} <span class="sh-caret">▾</span>
          </button>
          <div class="sh-menu">${menu}</div>
        </div>`;
    }).join("");

    const userLabel = user.username ? `${esc(user.username)} · ${esc(role)}` : "";

    host.innerHTML = `
      <a class="sh-brand" href="${esc(home)}">
        ${LOGO}
        <span class="sh-wordmark">
          <span class="sh-name">LAST TICKET</span>
          <span class="sh-sub">LOGISTICS</span>
        </span>
      </a>
      <nav class="sh-nav">${groupsHtml}</nav>
      <div class="sh-right">
        <a class="sh-user${active === "profile" ? " active" : ""}" href="profile.html">${userLabel}</a>
        <button type="button" class="sh-signout">Sign out</button>
      </div>`;

    wireDropdowns(host);
    host.querySelector(".sh-signout").addEventListener("click", () => API.logout());
  }

  // Click a top-level group to toggle its menu; click elsewhere to close.
  function wireDropdowns(host) {
    const groups = Array.from(host.querySelectorAll(".sh-group"));
    const closeAll = () => groups.forEach((g) => g.classList.remove("open"));

    groups.forEach((g) => {
      const btn = g.querySelector(".sh-top");
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = g.classList.contains("open");
        closeAll();
        if (!isOpen) {
          g.classList.add("open");
          btn.setAttribute("aria-expanded", "true");
        } else {
          btn.setAttribute("aria-expanded", "false");
        }
      });
      // Open on hover too, for mouse users.
      g.addEventListener("mouseenter", () => {
        closeAll();
        g.classList.add("open");
      });
      g.addEventListener("mouseleave", () => g.classList.remove("open"));
    });

    document.addEventListener("click", closeAll);
  }

  return { mount, GROUPS };
})();

window.SiteHeader = SiteHeader;
