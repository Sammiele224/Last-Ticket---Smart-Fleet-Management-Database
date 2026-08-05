// Incident Reviews — Safety section (COS20031.pdf mockup). See drivers.js
// for why this reuses the mnt-* styles/MNT helpers built for the Maintenance
// pages.
//
// IncidentReview only stores SafetyEventId — the driver and event type come
// from joining /api/safety-events (which itself has DriverId/EventTypeId).
// There's no separate "Draft" status in the schema (ReviewStatus is only
// 'Pending'/'Completed'); "Save draft" writes Comments/Recommendation
// without changing status, "Close review" also sets it to 'Completed'.
let reviews = [];
let lookups = null;
let canWriteReviews = false;
let selectedReviewId = null;
let searchTerm = "";
let activeTab = "all"; // all | pending | completed
let currentPage = 1;

async function load() {
  if (!API.requireAuth()) return;
  await SiteHeader.mount({ active: "incident-reviews" });

  try {
    const [reviewRows, safetyEvents, drivers, eventTypes, canWrite] = await Promise.all([
      API.get("/api/incident-reviews"),
      MNT.indexBy("/api/safety-events", "SafetyEventId"),
      MNT.indexBy("/api/drivers", "DriverId"),
      MNT.indexBy("/api/event-types", "EventTypeId"),
      MNT.canWrite("incident-reviews"),
    ]);
    reviews = reviewRows;
    lookups = { safetyEvents, drivers, eventTypes };
    canWriteReviews = canWrite;
  } catch (err) {
    document.getElementById("rows").innerHTML = `<tr><td colspan="5" class="mnt-state mnt-state-error">Couldn't load incident reviews: ${UI.escapeHtml(err.message)}</td></tr>`;
    return;
  }

  document.getElementById("search").addEventListener("input", (e) => {
    searchTerm = e.target.value;
    currentPage = 1;
    render();
  });
  document.querySelectorAll("#tabs .mnt-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tabs .mnt-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      currentPage = 1;
      render();
    });
  });
  wireReviewForm();
  render();
}

function eventOf(review) {
  return lookups.safetyEvents.byId[review.SafetyEventId] || null;
}

function driverOf(review) {
  const event = eventOf(review);
  return event ? lookups.drivers.byId[event.DriverId] : null;
}

function eventTypeName(review) {
  const event = eventOf(review);
  return event ? lookups.eventTypes.byId[event.EventTypeId]?.EventTypeName : null;
}

function visibleReviews() {
  let rows = reviews;
  if (activeTab === "pending") rows = rows.filter((r) => r.ReviewStatus === "Pending");
  if (activeTab === "completed") rows = rows.filter((r) => r.ReviewStatus !== "Pending");
  const term = searchTerm.trim().toLowerCase();
  if (!term) return rows;
  return rows.filter((r) => (driverOf(r)?.FullName || "").toLowerCase().includes(term));
}

function render() {
  const pending = reviews.filter((r) => r.ReviewStatus === "Pending").length;
  document.getElementById("subtitle").textContent =
    `${reviews.length} reviews · ${pending} pending · ${reviews.length - pending} completed`;

  const rows = visibleReviews();
  const body = document.getElementById("rows");
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="5" class="mnt-state">No incident reviews match.</td></tr>`;
    currentPage = MNT.paginate(body, { id: "incident-reviews", page: currentPage, onPageChange: changePage });
    return;
  }
  body.innerHTML = [...rows]
    .sort((a, b) => new Date(b.ReviewDate) - new Date(a.ReviewDate))
    .map((r) => {
      const driver = driverOf(r);
      const pendingRow = r.ReviewStatus === "Pending" && canWriteReviews;
      return `
        <tr class="${pendingRow ? "mnt-clickable" : ""}" data-review-id="${r.ReviewId}">
          <td>${UI.escapeHtml(driver?.FullName || "Unknown driver")}</td>
          <td>${UI.escapeHtml(eventTypeName(r) || "Safety event")}</td>
          <td>${MNT.formatDate(r.ReviewDate)}</td>
          <td><span class="mnt-chip ${r.ReviewStatus === "Completed" ? "mnt-chip-ok" : "mnt-chip-caution"}">${UI.escapeHtml(r.ReviewStatus)}</span></td>
          <td class="mnt-actions-cell">${canWriteReviews ? `<button type="button" class="mnt-btn mnt-btn-outline mnt-btn-sm edit-review" data-id="${r.ReviewId}">Edit</button>` : ""}</td>
        </tr>`;
    })
    .join("");

  if (canWriteReviews) {
    body.querySelectorAll("tr.mnt-clickable[data-review-id]").forEach((tr) => {
      tr.addEventListener("click", () => selectReview(Number(tr.dataset.reviewId)));
    });
    body.querySelectorAll(".edit-review").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        selectReview(Number(button.dataset.id));
      });
    });
  }
  currentPage = MNT.paginate(body, { id: "incident-reviews", page: currentPage, onPageChange: changePage });
}

function changePage(page) {
  currentPage = page;
  render();
}

function selectReview(reviewId) {
  selectedReviewId = reviewId;
  const review = reviews.find((r) => r.ReviewId === reviewId);
  const driver = driverOf(review);
  document.getElementById("review-panel-subtitle").textContent =
    review.ReviewStatus === "Pending"
      ? `${driver?.FullName || "Unknown driver"} · ${eventTypeName(review) || "Safety event"} · closing this unblocks the driver.`
      : `${driver?.FullName || "Unknown driver"} · ${eventTypeName(review) || "Safety event"} · update the recorded outcome.`;
  document.getElementById("review-comments").value = review.Comments || "";
  const recSelect = document.getElementById("review-recommendation");
  if ([...recSelect.options].some((o) => o.value === review.Recommendation)) {
    recSelect.value = review.Recommendation;
  }
  document.getElementById("review-error").hidden = true;
  document.getElementById("save-draft-btn").hidden = review.ReviewStatus !== "Pending";
  document.getElementById("review-submit-btn").textContent = review.ReviewStatus === "Pending" ? "Close review" : "Save changes";
  document.getElementById("review-panel").hidden = false;
  document.getElementById("review-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function saveReview(status) {
  const errEl = document.getElementById("review-error");
  errEl.hidden = true;
  try {
    const updated = await API.put(`/api/incident-reviews/${selectedReviewId}`, {
      Comments: document.getElementById("review-comments").value,
      Recommendation: document.getElementById("review-recommendation").value,
      ReviewStatus: status,
    });
    const idx = reviews.findIndex((r) => r.ReviewId === selectedReviewId);
    reviews[idx] = updated;
    MNT.toast(status === "Completed" ? "Review closed." : "Draft saved.");
    if (status === "Completed") {
      document.getElementById("review-panel").hidden = true;
      selectedReviewId = null;
    }
    render();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
}

function wireReviewForm() {
  document.getElementById("review-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const review = reviews.find((r) => r.ReviewId === selectedReviewId);
    saveReview(review?.ReviewStatus === "Pending" ? "Completed" : review?.ReviewStatus || "Completed");
  });
  document.getElementById("save-draft-btn").addEventListener("click", () => saveReview("Pending"));
}

load();
