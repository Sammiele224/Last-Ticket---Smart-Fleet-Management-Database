// Safety Score Detail — Safety section (COS20031.pdf mockup). See drivers.js
// for why this reuses the mnt-* styles/MNT helpers built for the Maintenance
// pages.
//
// SafetyEventPenaltyRule has no "name" column (RuleId, SeverityId,
// PointsDeducted, ConditionDescription, AdditionalDeductionPoints,
// EffectiveFrom/To) — there is no rule name to look up. The penalty label is
// built from the severity name plus the rule's ConditionDescription when one
// exists (e.g. "Repeat high-severity event within 30 days"), not a
// nonexistent RuleName field.
let scores = [];
let details = [];
let driverLookup = {};
let depotLookup = {};
let severityMap = {};
let ruleMap = {};
let scoreId = null;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "safety-scores" });

  scoreId = new URLSearchParams(window.location.search).get("id");

  try {
    const [allScores, allDetails, drivers, depots, severities, rules] = await Promise.all([
      API.get("/api/driver-safety-scores"),
      API.get("/api/driver-safety-score-details"),
      API.get("/api/drivers"),
      API.get("/api/depots"),
      API.get("/api/severity-levels"),
      API.get("/api/safety-event-penalty-rules"),
    ]);

    scores = allScores;
    details = allDetails;

    depots.forEach((d) => { depotLookup[d.DepotId] = d.DepotName; });
    drivers.forEach((d) => {
      driverLookup[d.DriverId] = { name: d.FullName || "-", DepotId: d.DepotId };
    });
    severities.forEach((s) => { severityMap[s.SeverityId] = s.SeverityName; });
    rules.forEach((r) => { ruleMap[r.RuleId] = r; });

    const score = scores.find((s) => String(s.ScoreId) === String(scoreId));
    if (!score) throw new Error("Score not found");

    render(score);
  } catch (err) {
    console.error(err);
    document.getElementById("penalties").innerHTML = `<div class="mnt-state mnt-state-error">Cannot load data: ${UI.escapeHtml(err.message)}</div>`;
  }
}

function render(score) {
  const driver = driverLookup[score.DriverId];
  document.getElementById("driver-info").textContent =
    `${driver?.name || "-"} · ${depotLookup[driver?.DepotId] || `Depot #${driver?.DepotId}`}`;
  document.getElementById("current-score").textContent = Math.round(Number(score.Score));

  renderDepotAverage(score);
  renderTrend(score.DriverId);
  renderPenalty(score.ScoreId);
}

function renderDepotAverage(score) {
  const currentDriver = driverLookup[score.DriverId];
  const el = document.getElementById("depot-average");
  if (!currentDriver?.DepotId) { el.textContent = "–"; return; }

  const depotScores = scores.filter((s) => driverLookup[s.DriverId]?.DepotId === currentDriver.DepotId);
  if (depotScores.length === 0) { el.textContent = "–"; return; }

  const average = Math.round(depotScores.reduce((sum, s) => sum + Number(s.Score), 0) / depotScores.length);
  el.textContent = average;
}

function renderTrend(driverId) {
  const data = scores
    .filter((s) => s.DriverId === driverId)
    .sort((a, b) => a.ScoreYear - b.ScoreYear || a.ScoreMonth - b.ScoreMonth)
    .slice(-4);

  document.getElementById("trend-bars").innerHTML = `
    <div style="display:flex;gap:1.25rem;align-items:flex-end;height:120px;padding-top:0.5rem;">
      ${data
        .map((s) => {
          const score = Number(s.Score);
          const color = score <= 50 ? "#ef4444" : score <= 75 ? "#eab308" : "#22c55e";
          return `
            <div style="display:flex;flex-direction:column;align-items:center;gap:0.4rem;">
              <div style="width:28px;height:${Math.max(8, Math.round(score))}px;border-radius:6px 6px 0 0;background:${color};"></div>
              <span style="font-size:0.78rem;color:var(--auth-muted);">${MONTHS[s.ScoreMonth - 1]}</span>
            </div>`;
        })
        .join("")}
    </div>`;
}

function penaltyLabel(rule, severityId) {
  const severityName = severityMap[severityId] || "Unknown severity";
  return rule?.ConditionDescription ? `${severityName} · ${rule.ConditionDescription}` : `${severityName} severity event`;
}

function renderPenalty(id) {
  let total = 100;
  let html = `<div class="mnt-activity"><div class="mnt-activity-top"><span>Starting score</span><span>100</span></div></div>`;

  details
    .filter((d) => d.ScoreId === id)
    .forEach((d) => {
      const deduction = Number(d.BasePointsDeducted || 0) + Number(d.AdditionalPointsDeducted || 0);
      total -= deduction;
      const rule = ruleMap[d.RuleId];
      const countSuffix = d.EventCount > 1 ? ` ×${d.EventCount}` : "";
      html += `
        <div class="mnt-activity">
          <div class="mnt-activity-top">
            <span>${UI.escapeHtml(penaltyLabel(rule, d.SeverityId))}${countSuffix}</span>
            <span style="color:var(--bad);font-weight:700;">-${deduction}</span>
          </div>
        </div>`;
    });

  html += `<div class="mnt-activity"><div class="mnt-activity-top"><strong>Final score</strong><strong>${Math.round(total)}</strong></div></div>`;
  document.getElementById("penalties").innerHTML = html;
}

load();
