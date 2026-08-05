// api.js — the plumbing every page shares. Include this BEFORE your page script:
//   <script src="api.js"></script>
//
// It handles login, the JWT, the Bearer header, and redirecting to the login
// page when the token is missing or expired. As a page builder you never have
// to touch any of this — just call API.get()/post()/put()/del() and render the
// result. See _template.html for a starter page.

const API = (() => {
  const TOKEN_KEY = "token";
  const USER_KEY = "user";
  const LOGIN_PAGE = "login.html";
  const HOME_PAGE = "index.html";

  const token = () => localStorage.getItem(TOKEN_KEY);

  const currentUser = () => {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) || "null");
    } catch {
      return null;
    }
  };

  const saveCurrentUser = (user) => {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    return user;
  };

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    window.location.replace(LOGIN_PAGE);
  }

  // Call at the top of any protected page. Redirects to login if not signed in.
  function requireAuth() {
    if (!token()) {
      window.location.replace(LOGIN_PAGE);
      return false;
    }
    return true;
  }

  // POST username+password (OAuth2 password form), store the token + user.
  // Returns the user object on success; throws Error(message) on failure.
  async function login(username, password) {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username, password }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.detail || "Sign in failed");
    }
    const data = await res.json();
    localStorage.setItem(TOKEN_KEY, data.access_token);
    saveCurrentUser(data.user);
    return data.user;
  }

  // Core request helper. Adds the Bearer header and JSON handling, and sends
  // the user back to login on a 401. `path` is like "/api/vehicles".
  async function request(path, { method = "GET", body } = {}) {
    const headers = {};
    if (token()) headers.Authorization = `Bearer ${token()}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401) {
      logout(); // token missing/expired -> back to login
      throw new Error("unauthorized");
    }
    if (!res.ok) {
      let detail = `${method} ${path} -> ${res.status}`;
      try {
        const data = await res.json();
        if (data && data.detail) detail = data.detail;
      } catch {
        /* non-JSON error body */
      }
      throw new Error(detail);
    }
    if (res.status === 204) return null;
    return res.json();
  }

  const get = (path) => request(path);
  const post = (path, body) => request(path, { method: "POST", body });
  const put = (path, body) => request(path, { method: "PUT", body });
  const del = (path) => request(path, { method: "DELETE" });

  return { token, currentUser, saveCurrentUser, login, logout, requireAuth, request, get, post, put, del, HOME_PAGE };
})();

window.API = API;
