(function () {
  "use strict";

  const API_BASE = "https://karumande.onrender.com";

  function onReady(fn) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", fn);
    } else {
      fn();
    }
  }

  function $(id) {
    return document.getElementById(id);
  }

  onReady(function () {
    const form = $("loginForm");
    const errEl = $("err");
    const btn = $("loginBtn");
    const codeInput = $("teacherCode");
    const passInput = $("password");

    if (!form) {
      console.error("Teacher login: #loginForm not found");
      return;
    }
    if (!codeInput || !passInput) {
      console.error("Teacher login: #teacherCode or #password not found");
      return;
    }

    function showError(msg) {
      const text = String(msg || "Login failed");
      console.error("[teacher login]", text);
      if (errEl) {
        errEl.textContent = text;
        errEl.style.display = "block";
        errEl.classList.add("show");
      } else {
        alert(text);
      }
    }

    function hideError() {
      if (!errEl) return;
      errEl.textContent = "";
      errEl.style.display = "none";
      errEl.classList.remove("show");
    }

    function setBusy(busy) {
      if (btn) btn.disabled = !!busy;
      // Optional label inside button
      const label = btn && btn.querySelector("span");
      if (label) {
        if (busy) {
          label.dataset.prev = label.textContent;
          label.textContent = "Signing in…";
        } else if (label.dataset.prev) {
          label.textContent = label.dataset.prev;
        }
      }
    }

    function isTeacherRole(user) {
      if (!user) return true; // no user object → don't block
      const role = String(user.role || user.userRole || user.type || "").toLowerCase();
      if (!role) return true;
      if (role === "teacher" || role === "staff" || role === "tutor") return true;
      if (Array.isArray(user.roles)) {
        return user.roles.some(function (r) {
          return String(r).toLowerCase() === "teacher";
        });
      }
      return false;
    }

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      hideError();

      const teacherCode = (codeInput.value || "").trim();
      const password = passInput.value || "";

      if (!teacherCode || !password) {
        showError("Enter unique code and password.");
        return;
      }

      setBusy(true);

      try {
        let res = await fetch(API_BASE + "/api/auth/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json"
          },
          body: JSON.stringify({
            teacherCode: teacherCode,
            code: teacherCode,
            username: teacherCode,
            password: password,
            role: "teacher"
          })
        });

        let data = {};
        try {
          data = await res.json();
        } catch (_) {
          data = {};
        }

        if (!res.ok && (res.status === 404 || res.status === 501)) {
          res = await fetch(API_BASE + "/api/teachers/login", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json"
            },
            body: JSON.stringify({
              teacherCode: teacherCode,
              code: teacherCode,
              password: password
            })
          });
          try {
            data = await res.json();
          } catch (_) {
            data = {};
          }
        }

        if (!res.ok) {
          throw new Error(
            data.message ||
              data.error ||
              data.msg ||
              "Login failed (" + res.status + "). Check code and password."
          );
        }

        const user = data.user || data.teacher || (data.data && data.data.user) || null;
        const token =
          data.token ||
          data.accessToken ||
          (data.data && data.data.token) ||
          null;

        if (!token) {
          throw new Error("Server did not return a token.");
        }

        if (user && !isTeacherRole(user)) {
          throw new Error(
            "This login is only for teachers. (Got role: " +
              (user.role || "unknown") +
              ")"
          );
        }

        try {
          localStorage.setItem("token", token);
          localStorage.setItem("teacherToken", token);
          if (user) localStorage.setItem("user", JSON.stringify(user));
        } catch (_) {
          /* private mode */
        }

        if (user && user.mustChangePassword) {
          try {
            localStorage.setItem(
              "redirectAfterPasswordChange",
              "/teachers/dashboard.html"
            );
          } catch (_) {}
          window.location.href = "/change-password.html";
          return;
        }

        window.location.href = data.redirect || "/teachers/dashboard.html";
      } catch (err) {
        if (err && err.name === "TypeError" && /fetch/i.test(err.message || "")) {
          showError("Cannot reach the server. Is npm start running?");
        } else {
          showError((err && err.message) || "Login failed");
        }
      } finally {
        setBusy(false);
      }
    });
  });
})();
