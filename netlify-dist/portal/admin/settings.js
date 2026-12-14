// public/admin/settings.js
const token = localStorage.getItem('token');
if (!token) window.location.href = '/portal/admin/login.html';

const API_BASE = (() => {
  const configured = (window.__API_BASE__ || '').replace(/\/$/, '');
  if (configured) return configured;

  const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  return isLocalHost ? 'http://localhost:3000' : 'https://karumande.onrender.com';
})();
const API = `${API_BASE}/api/settings`;

async function loadSettings() {
  try {
    const res = await fetch(API, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || 'Failed to load settings');
    const form = document.getElementById('schoolProfileForm');
    for (const [key, value] of Object.entries(data)) {
      const field = form.elements.namedItem(key);
      if (field && 'value' in field) field.value = value || '';
    }
    if (data.logoPath) document.getElementById('logoPreview').src = data.logoPath;
  } catch (err) {
    console.error(err);
    document.getElementById('profileMsg').textContent = err.message;
  }
}

async function loadGallery() {
  const galleryList = document.getElementById('galleryList');
  try {
    const response = await fetch(`${API_BASE}/api/gallery`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.message || 'Failed to load gallery');

    galleryList.replaceChildren();
    for (const image of payload.data || []) {
      const card = document.createElement('article');
      card.style.cssText = 'border:1px solid #ddd;border-radius:8px;padding:8px;';
      const preview = document.createElement('img');
      preview.src = image.imageUrl;
      preview.alt = image.title || 'School gallery photo';
      preview.loading = 'lazy';
      preview.style.cssText = 'width:100%;height:120px;object-fit:cover;border-radius:5px;';
      const title = document.createElement('p');
      title.textContent = image.title || 'School photo';
      title.style.margin = '6px 0';
      const removeButton = document.createElement('button');
      removeButton.className = 'btn';
      removeButton.type = 'button';
      removeButton.textContent = 'Remove';
      removeButton.addEventListener('click', () => removeGalleryImage(image.id));
      card.append(preview, title, removeButton);
      galleryList.append(card);
    }
  } catch (error) {
    document.getElementById('galleryMsg').textContent = error.message;
  }
}

async function removeGalleryImage(id) {
  const message = document.getElementById('galleryMsg');
  try {
    const response = await fetch(`${API_BASE}/api/gallery/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || 'Failed to remove photo');
    message.textContent = 'Photo removed from the public gallery.';
    await loadGallery();
  } catch (error) {
    message.textContent = error.message;
  }
}

document.getElementById('schoolProfileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const message = document.getElementById('profileMsg');
  const body = Object.fromEntries(new FormData(e.currentTarget).entries());
  message.textContent = 'Saving...';
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.message || payload.errors?.[0]?.msg || 'Failed to save settings');
    message.textContent = 'School profile saved.';
  } catch (err) {
    message.textContent = err.message;
    console.error(err);
  }
});

document.getElementById('uploadLogo').addEventListener('click', async (e) => {
  e.preventDefault();
  const message = document.getElementById('logoMsg');
  const f = document.getElementById('logoFile').files[0];
  if (!f) {
    message.textContent = 'Select a logo image.';
    return;
  }
  const fd = new FormData();
  fd.append('logo', f);
  try {
    const res = await fetch(API + '/logo', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || 'Logo upload failed');
    document.getElementById('logoPreview').src = data.path;
    message.textContent = 'Logo uploaded.';
  } catch (err) {
    message.textContent = err.message;
    console.error(err);
  }
});

document.getElementById('uploadGalleryImage').addEventListener('click', async (e) => {
  e.preventDefault();
  const file = document.getElementById('galleryImage').files[0];
  const message = document.getElementById('galleryMsg');
  if (!file) {
    message.textContent = 'Select a photo to upload.';
    return;
  }
  const formData = new FormData();
  formData.append('image', file);
  formData.append('title', document.getElementById('galleryTitle').value.trim());
  formData.append('description', document.getElementById('galleryDescription').value.trim());
  try {
    const response = await fetch(`${API_BASE}/api/gallery`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || 'Gallery upload failed');
    message.textContent = 'Photo uploaded to the school gallery.';
    document.getElementById('galleryImage').value = '';
    document.getElementById('galleryTitle').value = '';
    document.getElementById('galleryDescription').value = '';
    await loadGallery();
  } catch (error) {
    message.textContent = error.message;
  }
});

loadSettings();
loadGallery();
