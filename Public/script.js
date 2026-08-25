 var burger = document.getElementById('burger');
    var nav = document.getElementById('nav-links');
    burger.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () {
        nav.classList.remove('open');
        burger.setAttribute('aria-expanded', 'false');
      });
    });

    function escapeHtml(s) {
      return String(s || '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function loadAnnouncements() {
      var el = document.getElementById('announcementsContainer');
      fetch('/api/announcements')
        .then(function (r) { return r.ok ? r.json() : Promise.reject(); })
        .then(function (data) {
          var list = Array.isArray(data) ? data : (data.data || data.announcements || []);
          list = list.filter(function (a) {
            var aud = String(a.audience || a.target || 'public').toLowerCase();
            return aud === 'public' || aud === 'parents' || aud === 'everyone' || !a.audience;
          }).slice(0, 8);
          if (!list.length) {
            el.innerHTML = '<div class="announcement-card"><h3>Welcome</h3><p>Live announcements from the office will appear here. Standing notices are listed below.</p></div>';
            return;
          }
          el.innerHTML = list.map(function (a) {
            var date = a.createdAt || a.publishedAt || a.date;
            var dateStr = date ? new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
            return '<article class="announcement-card"><h3>' + escapeHtml(a.title || 'Announcement') + '</h3>' +
              (dateStr ? '<div class="meta">' + dateStr + '</div>' : '') +
              '<p>' + escapeHtml(a.body || a.message || a.content || '') + '</p></article>';
          }).join('');
        })
        .catch(function () {
          el.innerHTML = '<div class="announcement-card"><h3>School updates</h3><p>Live feed needs the server online. Standing notices below still apply. Urgent: <a href="tel:+254728876928">+254 728 876 928</a>.</p></div>';
        });
    }

    document.getElementById('contactForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = document.getElementById('contactBtn');
      var status = document.getElementById('formStatus');
      var payload = {
        name: document.getElementById('parent-name').value.trim(),
        email: document.getElementById('parent-email').value.trim(),
        phone: document.getElementById('parent-phone').value.trim(),
        message: document.getElementById('parent-message').value.trim()
      };
      if (!payload.name || !payload.email || !payload.message) {
        status.className = 'form-status err';
        status.textContent = 'Please fill name, email, and message.';
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Sending…';
      fetch('/submit-form', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload)
      })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (d) {
            if (!r.ok) throw new Error(d.message || 'Failed');
            return d;
          });
        })
        .then(function () {
          status.className = 'form-status ok';
          status.textContent = 'Thank you! We will get back to you soon.';
          e.target.reset();
        })
        .catch(function () {
          status.className = 'form-status err';
          status.textContent = 'Could not reach server — opening email…';
          var mailto = 'mailto:karumandelinkschool@gmail.com?subject=' +
            encodeURIComponent('Website enquiry from ' + payload.name) +
            '&body=' + encodeURIComponent(payload.message + '\n\nPhone: ' + (payload.phone || '—') + '\nEmail: ' + payload.email);
          setTimeout(function () { window.location.href = mailto; }, 700);
        })
        .finally(function () {
          btn.disabled = false;
          btn.innerHTML = 'Send message <i class="fa-solid fa-paper-plane"></i>';
        });
    });
    
  document.addEventListener("DOMContentLoaded", function () {

     const gallery = document.querySelector(".gallery-grid");

     if (!gallery) return;

     let autoSlide;

  function startGallery() {
    autoSlide = setInterval(() => {

      const firstItem = gallery.querySelector("figure");

      if (!firstItem) return;

      const gap = 12;
      const slideWidth = firstItem.offsetWidth + gap;

      gallery.scrollBy({
        left: slideWidth,
        behavior: "smooth"
      });
      setTimeout(() => {

        if (
          gallery.scrollLeft +
          gallery.clientWidth >=
          gallery.scrollWidth - 10
        ) {

          gallery.scrollTo({
            left: 0,
            behavior: "smooth"
          });

        }

      }, 700);

    }, 3000);
  }

  function stopGallery() {
    clearInterval(autoSlide);
  }

  startGallery();
  gallery.addEventListener("mouseenter", stopGallery);
  gallery.addEventListener("mouseleave", startGallery);

  gallery.addEventListener("touchstart", stopGallery);
  gallery.addEventListener("touchend", startGallery);


    loadAnnouncements();
  });