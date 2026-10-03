(function () {
  "use strict";

  // =========================================================
  // Configuration
  // =========================================================
  const API_BASE = (() => {
    const configured = (window.__API_BASE__ || '').replace(/\/$/, '');
    if (configured) return configured;

    const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    return isLocalHost ? 'http://localhost:3000' : 'https://karumande.onrender.com';
  })();

  // Change this if your teacher login page is elsewhere
  const TEACHER_LOGIN_URL = "/teachers/login.html";

  // =========================================================
  // Check existing login
  // =========================================================
  const token = localStorage.getItem("token");

  if (token) {
    validateTokenAndRedirect(token);
  }

  // =========================================================
  // DOM Elements
  // =========================================================
  const els = {
    form: document.getElementById("loginForm"),
    error: document.getElementById("error"),

    identifier: document.getElementById("admissionNo"),
    password: document.getElementById("password"),

    loginBtn: document.getElementById("loginBtn"),
    loginText: document.getElementById("loginText"),
    loadingText: document.getElementById("loadingText"),

    togglePassword: document.getElementById("togglePassword")
  };

  // =========================================================
  // Validate required elements
  // =========================================================
  if (!els.form || !els.identifier || !els.password) {
    console.error("Login form is missing required elements.");
    return;
  }

  // =========================================================
  // Password toggle
  // =========================================================
  if (els.togglePassword) {
    els.togglePassword.addEventListener("click", () => {
      const isPassword = els.password.type === "password";

      els.password.type = isPassword ? "text" : "password";

      els.togglePassword.classList.toggle("fa-eye");
      els.togglePassword.classList.toggle("fa-eye-slash");
    });
  }

  // =========================================================
  // Helpers
  // =========================================================
  function showError(message) {
    console.error(message);

    if (!els.error) {
      alert(message);
      return;
    }

    els.error.style.display = "block";
    els.error.textContent = message;
  }

  function hideError() {
    if (!els.error) return;

    els.error.style.display = "none";
    els.error.textContent = "";
  }

  function setLoading(state) {
    if (els.loginBtn) {
      els.loginBtn.disabled = state;
    }

    if (els.loginText) {
      els.loginText.style.display = state ? "none" : "inline";
    }

    if (els.loadingText) {
      els.loadingText.style.display = state ? "inline" : "none";
    }
  }

  // =========================================================
  // Redirect according to authenticated role
  // =========================================================
  function redirectByRole(role) {
    role = (role || "").toLowerCase();

    const routes = {
      student: "/student-dashboard.html",
      parent: "/parent-dashboard.html",
      teacher: "/teachers/dashboard.html",
    };

    const target = routes[role];

    if (!target) {
      showError("Unknown account role.");
      return;
    }

    window.location.href = target;
  }

  // =========================================================
  // Validate existing token
  // =========================================================
  async function validateTokenAndRedirect(token) {
    try {
      const response = await fetch(`${API_BASE}/api/auth/me`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      if (!response.ok) {
        throw new Error("Invalid token");
      }

      const data = await response.json();

      redirectByRole(data.user.role);

    } catch (err) {

      console.warn(err.message);

      localStorage.removeItem("token");
      localStorage.removeItem("user");
    }
  }

  // =========================================================
  // Login
  // =========================================================
  els.form.addEventListener("submit", async function (e) {

    e.preventDefault();

    hideError();

    //----------------------------------------------------------
    // Selected role
    //----------------------------------------------------------
    const selectedRole =
      document.querySelector('input[name="role"]:checked')?.value ||
      "student";

    //----------------------------------------------------------
    // Teacher selected -> redirect
    //----------------------------------------------------------
    if (selectedRole === "teacher") {
      window.location.href = TEACHER_LOGIN_URL;
      return;
    }

    //----------------------------------------------------------
    // Student login
    //----------------------------------------------------------
    const identifier = els.identifier.value.trim();
    const password = els.password.value;
    const phoneInput = document.getElementById("phoneInput");
    const otpInput = document.getElementById("otpInput");
    const otpMode = document.getElementById("otpModeBtn")?.classList.contains("active");

    if (otpMode) {
      const phone = (phoneInput?.value || "").trim();
      const otp = (otpInput?.value || "").trim();
      if (!phone || !otp) {
        showError("Please enter your phone number and OTP.");
        return;
      }

      setLoading(true);

      try {
        const response = await fetch(`${API_BASE}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone, otp })
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.message || "OTP login failed.");
        }

        localStorage.setItem("token", data.token);
        localStorage.setItem("user", JSON.stringify(data.user));

        if (data.user.mustChangePassword) {
          const role = String(data.user.role || '').toLowerCase();
          let next = '/student-dashboard.html';
          if (role === 'admin') next = '/Portal/admin/Dashboard.html';
          else if (role === 'teacher' || role === 'staff') next = '/teachers/dashboard.html';
          localStorage.setItem('redirectAfterPasswordChange', next);
          window.location.href = '/change-password.html';
          return;
        }

        redirectByRole(data.user.role);
        return;
      } catch (err) {
        showError(err.message);
        return;
      } finally {
        setLoading(false);
      }
    }

    if (!identifier || !password) {
      showError("Please enter your admission number/email and password.");
      return;
    }

    setLoading(true);

    try {

      const isEmail = identifier.includes("@");

      const body = isEmail
        ? {
            email: identifier,
            password
          }
        : {
            admissionNo: identifier,
            password
          };

      const response = await fetch(`${API_BASE}/api/auth/login`, {

        method: "POST",

        headers: {
          "Content-Type": "application/json"
        },

        body: JSON.stringify(body)

      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Login failed.");
      }

      //------------------------------------------------------
      // Save session
      //------------------------------------------------------
      localStorage.setItem("token", data.token);
      localStorage.setItem("user", JSON.stringify(data.user));

      //------------------------------------------------------
      // Force password change
      //------------------------------------------------------
      if (data.user.mustChangePassword) {
        const role = String(data.user.role || '').toLowerCase();
        let next = '/student-dashboard.html';
        if (role === 'admin') next = '/Portal/admin/Dashboard.html';
        else if (role === 'teacher' || role === 'staff') next = '/teachers/dashboard.html';
        localStorage.setItem('redirectAfterPasswordChange', next);
        window.location.href = '/change-password.html';
        return;
      }

      //------------------------------------------------------
      // Redirect
      //------------------------------------------------------
      redirectByRole(data.user.role);

    } catch (err) {

      showError(err.message);

    } finally {

      setLoading(false);

    }

  });

  const otpModeBtn = document.getElementById("otpModeBtn");
  const passwordModeBtn = document.getElementById("passwordModeBtn");

  function setLoginMode(mode) {
    const isOtp = mode === "otp";
    const passwordFields = document.getElementById("passwordLoginFields");
    const otpFields = document.getElementById("otpLoginFields");
    if (passwordFields) passwordFields.style.display = isOtp ? "none" : "block";
    if (otpFields) otpFields.style.display = isOtp ? "block" : "none";
    if (passwordModeBtn) passwordModeBtn.classList.toggle("active", !isOtp);
    if (otpModeBtn) otpModeBtn.classList.toggle("active", isOtp);
  }

  if (passwordModeBtn) passwordModeBtn.addEventListener("click", () => setLoginMode("password"));
  if (otpModeBtn) otpModeBtn.addEventListener("click", () => setLoginMode("otp"));

  // =========================================================
  // Auto Focus
  // =========================================================
  els.identifier.focus();

  console.log("Student Portal Login Loaded");
})();