// Dashboard page. Shows how a page is built on top of the shared kit:
//   1. API.requireAuth()  — redirect to login if not signed in
//   2. UI.mountHeader()   — draw the shared top bar + health badge
//   3. API.get(...)       — call the API (Bearer token added for you)
//   4. UI.renderTiles / renderTable — draw the results

async function load() {
  if (!API.requireAuth()) return;
  UI.mountHeader({ active: "index.html" });

  // Confirm the token is still valid before loading data (redirects on 401).
  try {
    await API.get("/api/me");
  } catch {
    return;
  }

  try {
    UI.renderTiles("tiles", await API.get("/api/dashboard/stats"));
    UI.renderTable("vehicles", await API.get("/api/dashboard/vehicles"));
    UI.renderTable("drivers", await API.get("/api/dashboard/drivers"));
    UI.renderTable("depots", await API.get("/api/dashboard/depots"));
  } catch (err) {
    console.error(err);
  }
}

load();
