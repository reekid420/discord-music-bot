import { state, $, escapeHtml } from './state.js';
import { request, failedResponse, showError } from './api.js';

export async function loadUploadedFiles() {
  try {
    renderUploadedFiles(await request('/api/upload'));
  } catch (err) {
    showError(err);
  }
}

function renderUploadedFiles(files) {
  const list = $('#uploaded-files-list');
  if (!files || files.length === 0) {
    list.innerHTML = '<p class="empty-state">No files uploaded yet</p>';
    return;
  }

  list.innerHTML = files
    .map(
      (f) => `
    <div class="uploaded-file-item">
      <span class="uploaded-file-name">🎵 ${escapeHtml(f.title || f.filename)}</span>
      <div class="uploaded-file-actions">
        <button class="btn btn-primary btn-sm" data-play="${f.id}">▶ Play</button>
        <button class="btn btn-danger btn-sm" data-delete="${f.id}">🗑</button>
      </div>
    </div>
  `
    )
    .join('');

  list.querySelectorAll('[data-play]').forEach((btn) => {
    btn.addEventListener('click', () => playUploadedFile(parseInt(btn.dataset.play)));
  });
  list.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.addEventListener('click', () => deleteUploadedFile(parseInt(btn.dataset.delete)));
  });
}

async function playUploadedFile(id) {
  if (!state.currentGuildId) return showError(new Error('Select a server first.'));
  try {
    await request(`/api/upload/${id}/play`, {
      method: 'POST',
      body: { guild: state.currentGuildId },
    });
  } catch (err) {
    showError(err);
  }
}

async function deleteUploadedFile(id) {
  if (!confirm('Delete this file?')) return;
  try {
    await request(`/api/upload/${id}`, { method: 'DELETE' });
    loadUploadedFiles();
  } catch (err) {
    showError(err);
  }
}

const dropzone = $('#upload-dropzone');
const fileInput = $('#upload-input');

$('#upload-browse-btn').addEventListener('click', () => fileInput.click());
dropzone.addEventListener('click', (e) => {
  if (e.target !== dropzone && !dropzone.contains(e.target)) return;
  if (e.target.tagName === 'BUTTON') return;
  fileInput.click();
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('drag-over');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('drag-over');
  if (e.dataTransfer.files.length) uploadFile(e.dataTransfer.files[0]);
});

fileInput.addEventListener('change', () => {
  if (fileInput.files.length) uploadFile(fileInput.files[0]);
  fileInput.value = ''; // so choosing the same file again counts as a change
});

async function uploadFile(file) {
  const progressEl = $('#upload-progress');
  const progressBar = $('#upload-progress-bar');
  const progressText = $('#upload-progress-text');

  progressEl.hidden = false;
  progressBar.style.width = '0%';
  progressText.textContent = `Uploading ${file.name}...`;

  const formData = new FormData();
  formData.append('file', file);

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/upload');

  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = (e.loaded / e.total) * 100;
      progressBar.style.width = `${pct}%`;
      progressText.textContent = `Uploading ${file.name}... ${Math.round(pct)}%`;
    }
  };

  xhr.onload = () => {
    if (xhr.status === 200) {
      progressText.textContent = '✅ Upload complete!';
      setTimeout(() => {
        progressEl.hidden = true;
      }, 2000);
      loadUploadedFiles();
    } else {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON error body
      }
      progressText.textContent = `❌ ${failedResponse(xhr.status, data).message}`;
    }
  };

  xhr.onerror = () => {
    progressText.textContent = '❌ Upload failed';
  };

  xhr.send(formData);
}
