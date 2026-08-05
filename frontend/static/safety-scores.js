// Safety Scores — Safety section (COS20031.pdf mockup). See drivers.js for
// why this reuses the mnt-* styles/MNT helpers built for the Maintenance
// pages.
//
// DriverSafetyScore has one row per driver per month — this page shows one
// row per DRIVER (their most recent score), with up to the last 4 months as
// a trend. Clicking a row opens safety-score-detail.html for that driver's
// current (latest) ScoreId.
let byDriver = new Map(); // DriverId -> [scores sorted oldest -> newest]
let lookups = null;
let scoreFilter = "all"; // all | below50 | below75
let depotFilter = "";
let searchTerm = "";
let sortDesc = true;
let currentPage = 1;

function scoreColor(score) {
  if (score <= 50) return "#ef4444";
  if (score <= 75) return "#eab308";
  return "#22c55e";
}

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "safety-scores" });

  try {
    const [scoreRows, drivers, depots] = await Promise.all([
      API.get("/api/driver-safety-scores"),
      MNT.indexBy("/api/drivers", "DriverId"),
      MNT.indexBy("/api/depots", "DepotId"),
    ]);
    lookups = { drivers, depots };

    byDriver = new Map();
    for (const s of scoreRows) {
      if (!byDriver.has(s.DriverId)) byDriver.set(s.DriverId, []);
      byDriver.get(s.DriverId).push(s);
    }
    for (const list of byDriver.values()) {
      list.sort((a, b) => a.ScoreYear - b.ScoreYear || a.ScoreMonth - b.ScoreMonth);
    }

    depots.rows.forEach((d) => {
      const opt = document.createElement("option");
      opt.value = d.DepotId;
      opt.textContent = d.DepotName;
      document.getElementById("depot-filter").appendChild(opt);
    });
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="4" class="mnt-state mnt-state-error">Couldn't load safety scores: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  wireToolbar();
  render();
}

function driverRows() {
  return [...byDriver.entries()].map(([driverId, history]) => ({
    driver: lookups.drivers.byId[driverId],
    history,
    current: history[history.length - 1],
  }));
}

function visibleRows() {
  let rows = driverRows();
  if (depotFilter) rows = rows.filter((r) => String(r.driver?.DepotId) === depotFilter);
  if (scoreFilter === "below50") rows = rows.filter((r) => Number(r.current.Score) <= 50);
  if (scoreFilter === "below75") rows = rows.filter((r) => Number(r.current.Score) <= 75);
  const term = searchTerm.trim().toLowerCase();
  if (term) rows = rows.filter((r) => (r.driver?.FullName || "").toLowerCase().includes(term));
  rows.sort((a, b) => (sortDesc ? b.current.Score - a.current.Score : a.current.Score - b.current.Score));
  return rows;
}

function trendBars(history) {
  const recent = history.slice(-4);
  return `<div style="display:flex;gap:4px;align-items:flex-end;height:28px;">${recent
    .map((s) => {
      const height = Math.max(6, Math.round((Number(s.Score) / 100) * 28));
      return `<div title="${s.ScoreYear}-${String(s.ScoreMonth).padStart(2, "0")}: ${s.Score}" style="width:10px;height:${height}px;border-radius:2px;background:${scoreColor(Number(s.Score))};"></div>`;
    })
    .join("")}</div>`;
}

function render() {
  const all = driverRows();
  const below50 = all.filter((r) => Number(r.current.Score) <= 50).length;
  const below75 = all.filter((r) => Number(r.current.Score) <= 75).length;
  document.getElementById("subtitle").textContent = `Global safety · ${all.length} drivers · ${below50} below 50 · ${below75} below 75`;

  const rows = visibleRows();
  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="4" class="mnt-state">No drivers match.</td></tr>`;
    currentPage = MNT.paginate(body, { id: "safety-scores", page: currentPage, onPageChange: changePage });
    return;
  }
  body.innerHTML = rows
    .map(({ driver, history, current }) => {
      const depot = lookups.depots.byId[driver?.DepotId];
      return `
        <tr class="mnt-clickable" data-score-id="${current.ScoreId}">
          <td>${UI.escapeHtml(driver?.FullName || `Driver #${current.DriverId}`)}</td>
          <td>${UI.escapeHtml(depot?.DepotName || "–")}</td>
          <td>${trendBars(history)}</td>
          <td style="color:${scoreColor(Number(current.Score))};font-weight:700;">${Math.round(Number(current.Score))}</td>
        </tr>`;
    })
    .join("");
  body.querySelectorAll("tr[data-score-id]").forEach((tr) => {
    tr.addEventListener("click", () => {
      window.location.href = `safety-score-detail.html?id=${tr.dataset.scoreId}`;
    });
  });
  currentPage = MNT.paginate(body, { id: "safety-scores", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function wireToolbar() {
  document.querySelectorAll("#score-filters .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#score-filters .mnt-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      scoreFilter = btn.dataset.filter;
      currentPage = 1;
      render();
    });
  });
  document.getElementById("depot-filter").addEventListener("change", (e) => {
    depotFilter = e.target.value;
    currentPage = 1;
    render();
  });
  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    currentPage = 1;
    render();
  });
  document.getElementById("sort-score").addEventListener("click", () => {
    sortDesc = !sortDesc;
    currentPage = 1;
    render();
  });
}

load();
