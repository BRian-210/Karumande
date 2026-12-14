(async function () {
  try {
    const settingsResponse = await fetch('/api/public/settings', {
      headers: { Accept: 'application/json' },
    });
    const settings = await settingsResponse.json();
    if (settingsResponse.ok && settings.logoPath) {
      const logoUrl = new URL(settings.logoPath, window.location.origin);
      if (logoUrl.protocol === 'https:' || logoUrl.protocol === 'http:') {
        document.querySelectorAll('img[src="/images/optimized/brand.webp"]').forEach((logo) => {
          logo.src = logoUrl.href;
        });
      }
    }
  } catch (error) {
    console.warn('Using the built-in school logo because site settings could not be loaded.', error.message);
  }

  const track = document.getElementById('galleryTrack');
  if (!track) return;

  try {
    const response = await fetch('/api/gallery', { headers: { Accept: 'application/json' } });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.message || 'Failed to load gallery photos');
    const images = Array.isArray(payload.data) ? payload.data : [];
    if (!images.length) return;

    const validImages = images.filter((image) => {
      if (!image.imageUrl) return false;
      try {
        const url = new URL(image.imageUrl, window.location.origin);
        return url.protocol === 'https:' || url.protocol === 'http:';
      } catch {
        return false;
      }
    });
    if (!validImages.length) return;

    const repeatedImages = [...validImages, ...validImages];
    const figures = repeatedImages.map((image) => {
      const figure = document.createElement('figure');
      const photo = document.createElement('img');
      photo.src = image.imageUrl;
      photo.alt = image.title || image.description || 'Karumande Link School gallery photo';
      photo.width = 520;
      photo.height = 520;
      photo.loading = 'lazy';
      photo.decoding = 'async';
      figure.append(photo);
      return figure;
    });
    track.replaceChildren(...figures);
  } catch (error) {
    console.warn('Using built-in gallery photos because the school gallery could not be loaded.', error.message);
  }
})();
