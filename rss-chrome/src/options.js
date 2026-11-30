import { SOUND_FILES, loadSettings, normalizeSettings, saveSettings } from './lib/settings.js';

const MSG_POLL_NOW = 'rss-chrome:poll-now';

const els = {
  backendUrl: document.getElementById('backendUrl'),
  frontendUrl: document.getElementById('frontendUrl'),
  userId: document.getElementById('userId'),
  pollMinutes: document.getElementById('pollMinutes'),
  soundEnabled: document.getElementById('soundEnabled'),
  soundFile: document.getElementById('soundFile'),
  soundVolume: document.getElementById('soundVolume'),
  soundVolumeValue: document.getElementById('soundVolumeValue'),
  notificationsEnabled: document.getElementById('notificationsEnabled'),
  lastCheckedAt: document.getElementById('lastCheckedAt'),
  lastUnread: document.getElementById('lastUnread'),
  lastError: document.getElementById('lastError'),
  status: document.getElementById('status'),
  save: document.getElementById('save'),
  check: document.getElementById('check'),
  open: document.getElementById('open'),
  testSound: document.getElementById('testSound'),
};

let settings = await loadSettings();
// False while the profile list is unknown (backend down, list not fetched yet). While it
// is false the select cannot be trusted, and readForm() keeps the stored profile (DEF-66).
let usersLoaded = false;

els.soundFile.innerHTML = SOUND_FILES.map((file) => {
  const label = file.replace('media/', '').replace('.mp3', '');
  return `<option value="${escapeHtml(file)}">${escapeHtml(label)}</option>`;
}).join('');

render(settings);
await loadUsers(settings.backendUrl);

els.save.addEventListener('click', async () => {
  if (!(await persistForm())) return;
  await loadUsers(settings.backendUrl);
  setStatus('Saved.');
});

els.check.addEventListener('click', async () => {
  if (!(await persistForm())) return;
  setStatus('Checking...');

  const response = await chrome.runtime.sendMessage({ type: MSG_POLL_NOW });
  if (response?.settings) {
    settings = response.settings;
    render(settings);
  }

  if (response?.ok) {
    setStatus('Checked.');
  } else if (response?.skipped) {
    setStatus(response.error ?? 'Nothing to check.');
  } else {
    setStatus(`Check failed: ${response?.error ?? 'unknown error'}`);
  }
});

els.open.addEventListener('click', async () => {
  if (!(await persistForm())) return;
  await chrome.tabs.create({ url: settings.frontendUrl || chrome.runtime.getURL('src/options.html') });
});

els.testSound.addEventListener('click', () => {
  const audio = new Audio(chrome.runtime.getURL(els.soundFile.value));
  audio.volume = Number(els.soundVolume.value) / 100;
  void audio.play().catch((error) => setStatus(`Sound failed: ${error.message}`));
});

els.backendUrl.addEventListener('change', () => {
  void loadUsers(els.backendUrl.value);
});

els.soundVolume.addEventListener('input', () => {
  els.soundVolumeValue.value = `${els.soundVolume.value}%`;
});

function render(next) {
  els.backendUrl.value = next.backendUrl;
  els.frontendUrl.value = next.frontendUrl;
  els.pollMinutes.value = next.pollMinutes;
  els.soundEnabled.checked = next.soundEnabled;
  els.soundFile.value = next.soundFile;
  els.soundVolume.value = next.soundVolume;
  els.soundVolumeValue.value = `${next.soundVolume}%`;
  els.notificationsEnabled.checked = next.notificationsEnabled;
  els.lastCheckedAt.textContent = next.lastCheckedAt ? new Date(next.lastCheckedAt).toLocaleString() : '—';
  els.lastUnread.textContent = next.lastUnread ?? '—';
  els.lastError.textContent = next.lastError ?? '—';
}

/**
 * Validates the URL fields before anything is written to storage. A rejected value used to
 * be replaced by the built-in default inside `normalizeSettings`, so the page reported
 * `Saved.` while the extension went on polling a different backend (DEF-65).
 */
function invalidUrlField() {
  if (!els.backendUrl.checkValidity()) return 'Backend URL';
  if (!els.frontendUrl.checkValidity()) return 'Frontend URL';
  return null;
}

/** @returns {Promise<boolean>} false when the form was refused and nothing was saved. */
async function persistForm() {
  const invalid = invalidUrlField();
  if (invalid) {
    setStatus(`${invalid} is not a valid http(s) URL — nothing was saved.`);
    return false;
  }

  const next = readForm();
  await saveSettings(next);
  // What storage holds, not what was typed: the fields then show the same address the
  // extension will actually poll.
  settings = normalizeSettings(next);
  render(settings);
  return true;
}

function readForm() {
  return {
    ...settings,
    backendUrl: els.backendUrl.value,
    frontendUrl: els.frontendUrl.value,
    // An empty select means "the list never loaded", not "the user chose no profile":
    // one Save click used to wipe a working profile (DEF-66).
    userId: usersLoaded ? (els.userId.value ? Number(els.userId.value) : null) : settings.userId,
    pollMinutes: Number(els.pollMinutes.value),
    soundEnabled: els.soundEnabled.checked,
    soundFile: els.soundFile.value,
    soundVolume: Number(els.soundVolume.value),
    notificationsEnabled: els.notificationsEnabled.checked,
  };
}

async function loadUsers(backendUrl) {
  const previous = String(settings.userId ?? els.userId.value ?? '');
  els.userId.innerHTML = '<option value="">—</option>';
  usersLoaded = false;

  if (!backendUrl) return;

  try {
    const response = await fetch(`${backendUrl.replace(/\/+$/, '')}/user/find`, {
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const users = await response.json();
    els.userId.innerHTML =
      '<option value="">—</option>' +
      users
        .map((user) => `<option value="${escapeHtml(user.id)}">${escapeHtml(user.userName ?? String(user.id))}</option>`)
        .join('');

    usersLoaded = true;
    if ([...els.userId.options].some((option) => option.value === previous)) {
      els.userId.value = previous;
    }
  } catch (error) {
    setStatus(`Users failed: ${error.message}`);
    // Keep showing the stored profile: it is still selected, only the list is missing.
    if (previous) {
      const option = document.createElement('option');
      option.value = previous;
      option.textContent = `#${previous} (list unavailable)`;
      els.userId.append(option);
      els.userId.value = previous;
    }
  }
}

function setStatus(message) {
  els.status.textContent = message;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}
