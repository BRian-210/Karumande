(function () {
  "use strict";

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
      console.error(
        "Teacher login: #teacherCode or #password not found"
      );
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
      if (btn) {
        btn.disabled = !!busy;
      }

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
        const res = await fetch("/api/auth/login", {
          method: "POST",

          headers: {
            "Content-Type": "application/json",
            Accept: "application/json"
          },

          body: JSON.stringify({
            teacherCode: teacherCode,
            password: password
          })
        });

        let data = {};

        try {
          data = await res.json();
        } catch (_) {
          data = {};
        }

        if (!res.ok) {
          throw new Error(
            data.message ||
            data.error ||
            "Login failed (" + res.status + ")."
          );
        }

        const user =
          data.user ||
          data.teacher ||
          (data.data && data.data.user) ||
          null;

        const token =
          data.token ||
          data.accessToken ||
          (data.data && data.data.token) ||
          null;

        if (!token) {
          throw new Error(
            "Server did not return a token."
          );
        }

        // Teacher portal must only accept teacher accounts
        if (user && user.role !== "teacher") {
          throw new Error(
            "This login is only for teachers."
          );
        }

        localStorage.setItem("token", token);
        localStorage.setItem("teacherToken", token);

        if (user) {
          localStorage.setItem(
            "user",
            JSON.stringify(user)
          );
        }

        // Force password change if required
        if (user && user.mustChangePassword) {
          localStorage.setItem(
            "redirectAfterPasswordChange",
            "/portal/teachers/dashboard.html"
          );

          window.location.href =
            "/change-password.html";

          return;
        }

        // Successful teacher login
        window.location.href =
          data.redirect ||
          "/portal/teachers/dashboard.html";

      } catch (err) {
        console.error(
          "Teacher login error:",
          err
        );

        showError(
          err && err.message
            ? err.message
            : "Login failed."
        );

      } finally {
        setBusy(false);
      }
    });
  });
})();