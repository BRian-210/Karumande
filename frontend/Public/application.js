document.addEventListener('DOMContentLoaded', () => {
    async function optimizeImage(file) {
      if (file.size < 256 * 1024 || typeof createImageBitmap !== 'function') {
        return file;
      }

      let bitmap;
      try {
        bitmap = await createImageBitmap(file);
        const maxDimension = 2400;
        const scale = Math.min(
          1,
          maxDimension / Math.max(bitmap.width, bitmap.height)
        );
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));

        const context = canvas.getContext('2d');
        if (!context) return file;

        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

        const outputType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            (result) => result
              ? resolve(result)
              : reject(new Error('Could not optimize the selected image')),
            outputType,
            outputType === 'image/jpeg' ? 0.88 : undefined
          );
        });

        if (blob.size >= file.size) return file;

        const extension = blob.type === 'image/png' ? '.png' : '.jpg';
        const name = file.name.replace(/\.[^.]+$/, '');
        return new File([blob], `${name}${extension}`, {
          type: blob.type,
          lastModified: file.lastModified,
        });
      } catch (error) {
        console.warn(`Could not optimize ${file.name}; uploading the original.`, error);
        return file;
      } finally {
        bitmap?.close();
      }
    }

    // Configuration – easy to extend later
    const uploadFields = [
      {
        name: 'photo',
        containerId: 'photoUpload',
        previewId: 'photoPreview',
        maxSizeMB: 5,
        acceptedTypes: ['image/jpeg', 'image/png', 'image/jpg'],
        allowPreview: true // show image thumbnail
      },
      {
        name: 'birthCertificate',
        containerId: 'birthCertUpload',
        previewId: 'birthCertPreview',
        maxSizeMB: 10,
        acceptedTypes: ['application/pdf', 'image/jpeg', 'image/png'],
        allowPreview: false
      },
      {
        name: 'transferLetter',
        containerId: 'transferUpload',
        previewId: 'transferPreview',
        maxSizeMB: 10,
        acceptedTypes: ['application/pdf', 'image/jpeg', 'image/png'],
        allowPreview: false
      }
    ];
  
    // Reusable file upload setup
    function setupFileUpload(config) {
      const { name, containerId, previewId, maxSizeMB, acceptedTypes, allowPreview } = config;
  
      const input = document.querySelector(`input[name="${name}"]`);
      const container = document.getElementById(containerId);
      const preview = document.getElementById(previewId);
  
      if (!input || !container || !preview) return;
  
      const maxSizeBytes = maxSizeMB * 1024 * 1024;
      let previewObjectUrl = null;
  
      // Reset preview
      const resetPreview = () => {
        if (previewObjectUrl) {
          URL.revokeObjectURL(previewObjectUrl);
          previewObjectUrl = null;
        }
        preview.replaceChildren();
        preview.style.display = 'none';
        input.value = '';
      };
  
      // Show file info + optional thumbnail
      const showPreview = (file) => {
        if (previewObjectUrl) {
          URL.revokeObjectURL(previewObjectUrl);
          previewObjectUrl = null;
        }
        const sizeMB = (file.size / 1024 / 1024).toFixed(2);
        const fileInfo = document.createElement('div');
        fileInfo.className = 'file-info';

        const fileName = document.createElement('div');
        fileName.className = 'file-name';
        fileName.textContent = file.name;

        const fileMeta = document.createElement('div');
        fileMeta.className = 'file-meta';
        fileMeta.textContent = `${sizeMB} MB • ${file.type || 'Unknown file type'}`;
        fileInfo.append(fileName, fileMeta);

        const content = document.createDocumentFragment();
  
        if (allowPreview && file.type.startsWith('image/')) {
          const wrapper = document.createElement('div');
          wrapper.className = 'preview-wrapper';
          const img = document.createElement('img');
          previewObjectUrl = URL.createObjectURL(file);
          img.src = previewObjectUrl;
          img.alt = 'Preview of ' + file.name;
          img.className = 'file-preview-img';
          wrapper.appendChild(img);
          content.appendChild(wrapper);
        }
  
        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'remove-file';
        removeButton.setAttribute('aria-label', 'Remove file');
        removeButton.textContent = '×';

        content.append(fileInfo, removeButton);
        preview.replaceChildren(content);
        preview.style.display = 'block';
  
        // Remove button functionality
        removeButton.addEventListener('click', resetPreview);
      };
  
      // Validate & handle selected/dropped files
      const handleFiles = (files) => {
        if (files.length === 0) return;
  
        const file = files[0];
  
        // Type check
        if (!acceptedTypes.includes(file.type)) {
          resetPreview();
          alert(`Invalid file type. Allowed: ${acceptedTypes.join(', ')}`);
          return;
        }
  
        // Size check
        if (file.size > maxSizeBytes) {
          resetPreview();
          alert(`File too large. Maximum allowed: ${maxSizeMB} MB`);
          return;
        }
  
        input.files = files;
        showPreview(file);
      };
  
      // Drag & Drop
      const preventDefaults = (e) => e.preventDefault();
  
      ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
        container.addEventListener(eventName, preventDefaults);
      });
  
      ['dragenter', 'dragover'].forEach(eventName => {
        container.addEventListener(eventName, () => container.classList.add('dragover'));
      });
  
      ['dragleave', 'drop'].forEach(eventName => {
        container.addEventListener(eventName, () => container.classList.remove('dragover'));
      });
  
      container.addEventListener('drop', (e) => {
        handleFiles(e.dataTransfer.files);
      });
  
      input.addEventListener('change', () => {
        handleFiles(input.files);
      });
    }
  
    // Initialize all upload fields
    uploadFields.forEach(setupFileUpload);
  
    // Form submission
    const form = document.getElementById('admissionForm');
    if (!form) return;
  
    const submitBtn = document.getElementById('submitBtn');
    const btnText = document.getElementById('btnText');
    const loadingText = document.getElementById('loadingText');
    const successMessage = document.getElementById('successMessage');
    const successMessageText = document.getElementById('successMessageText');
    const formError = document.getElementById('formError');
  
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (formError) {
        formError.hidden = true;
        formError.textContent = '';
      }
  
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
  
      // Disable button & show loading
      submitBtn.disabled = true;
      if (btnText) btnText.style.display = 'none';
      if (loadingText) loadingText.style.display = 'inline';
  
      try {
        if (loadingText) loadingText.textContent = 'Optimizing images...';

        const imageUploads = await Promise.all(
          Array.from(form.querySelectorAll('input[type="file"]'), async (input) => {
            const file = input.files?.[0];
            if (!file || !file.type.startsWith('image/')) return null;
            return { name: input.name, file: await optimizeImage(file) };
          })
        );

        const formData = new FormData(form);
        imageUploads.forEach((upload) => {
          if (upload) formData.set(upload.name, upload.file, upload.file.name);
        });

        if (loadingText) loadingText.textContent = 'Submitting application...';

        const response = await fetch('/api/admissions', {
          method: 'POST',
          body: formData,
        });
  
        const result = await response.json();
  
        if (!response.ok) {
          throw new Error(result.message || 'Failed to submit application. Please try again.');
        }
  
        // Success
        form.classList.add('is-submitted');
        if (successMessage) {
          if (successMessageText && result.message) {
            successMessageText.textContent = result.message;
          }
          successMessage.hidden = false;
          successMessage.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        window.setTimeout(() => window.location.reload(), 2400);
  
      } catch (err) {
        if (formError) {
          formError.textContent = err instanceof Error
            ? err.message
            : 'Could not submit your application. Please try again.';
          formError.hidden = false;
          formError.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        submitBtn.disabled = false;
        if (btnText) btnText.style.display = 'inline';
        if (loadingText) loadingText.style.display = 'none';
      }
    });
  });
