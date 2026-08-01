// Login page: exchange credentials for a JWT (via API.login), then go to the
// dashboard. All the token handling lives in api.js.

// If already signed in, skip straight to the dashboard.
if (API.token()) {
  window.location.replace(API.HOME_PAGE);
}

const form = document.getElementById("login-form");
const errorEl = document.getElementById("error");
const errorTitle = document.getElementById("error-title");
const submitBtn = document.getElementById("submit-btn");
const usernameEl = document.getElementById("username");
const passwordEl = document.getElementById("password");

// Demo accounts: one click fills the form, so each role can be tried quickly.
document.getElementById("demo-accounts").addEventListener("click", (e) => {
  const btn = e.target.closest(".demo-account");
  if (!btn) return;
  usernameEl.value = btn.dataset.username;
  passwordEl.value = btn.dataset.password;
  errorEl.hidden = true;
  submitBtn.focus();
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorEl.hidden = true;
  submitBtn.disabled = true;
  submitBtn.textContent = "Signing in…";

  try {
    await API.login(usernameEl.value, passwordEl.value);
    window.location.replace(API.HOME_PAGE);
  } catch (err) {
    // Show the backend message as the box title; the subtitle is static help.
    errorTitle.textContent = err.message || "Username or password incorrect";
    errorEl.hidden = false;
    submitBtn.disabled = false;
    submitBtn.textContent = "Sign in";
  }
});
