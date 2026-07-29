// ui.js — small rendering helpers shared by every page. Include AFTER api.js:
//   <script src="api.js"></script>
//   <script src="ui.js"></script>
//
// Nothing here is a framework — just a few functions so you don't rewrite tables
// and stat tiles on every page. The top navigation bar is a separate reusable
// component: components/site-header.js (SiteHeader.mount()).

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

  return { escapeHtml, renderTable, renderTiles };
})();

window.UI = UI;
