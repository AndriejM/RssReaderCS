import test from 'node:test';
import assert from 'node:assert/strict';

import {createChromeMock, loadBackground, queueFetch} from './mocks/chrome-mock.js';

function badgeTexts(chrome) {
  return chrome.action.setBadgeText.calls.map(([arg]) => arg.text);
}

function withStoredSettings(chrome, settings) {
  chrome.__store.settings = settings;
}

test('badge is empty when there are no unread items', async () => {
  const chrome = createChromeMock();
  withStoredSettings(chrome, {userId: 1, backendUrl: 'http://localhost:8080'});
  queueFetch({json: {unread: 0}});
  const {chrome: c, pollNow} = await loadBackground();

  await pollNow();

  assert.deepEqual(badgeTexts(c), ['']);
});

test('badge shows the unread count', async () => {
  const chrome = createChromeMock();
  withStoredSettings(chrome, {userId: 1, backendUrl: 'http://localhost:8080'});
  queueFetch({json: {unread: 7}});
  const {chrome: c, pollNow} = await loadBackground();

  await pollNow();

  assert.deepEqual(badgeTexts(c), ['7']);
});

test('badge shows * above 99', async () => {
  const chrome = createChromeMock();
  withStoredSettings(chrome, {userId: 1, backendUrl: 'http://localhost:8080'});
  queueFetch({json: {unread: 100}});
  const {chrome: c, pollNow} = await loadBackground();

  await pollNow();

  assert.deepEqual(badgeTexts(c), ['*']);
});

test('badge shows ? and stores lastError when polling fails', async () => {
  const chrome = createChromeMock();
  withStoredSettings(chrome, {userId: 1, backendUrl: 'http://localhost:8080'});
  queueFetch({ok: false, status: 503});
  const {chrome: c, pollNow} = await loadBackground();

  const response = await pollNow();

  // DEF-67: a failed poll must not look like a successful one.
  assert.equal(response.ok, false);
  assert.equal(response.skipped, false);
  assert.equal(response.error, 'HTTP 503');
  assert.deepEqual(badgeTexts(c), ['?']);
  const saved = c.storage.local.set.calls.at(-1)[0].settings;
  assert.equal(saved.lastError, 'HTTP 503');
});

test('poll-now reports the settings even when the request failed', async () => {
  const chrome = createChromeMock();
  withStoredSettings(chrome, {userId: 1, backendUrl: 'http://localhost:8080'});
  queueFetch({ok: false, status: 500});
  const {pollNow} = await loadBackground();

  const response = await pollNow();

  assert.ok(response.settings, 'expected settings back so the page can show lastError');
  assert.equal(response.settings.lastError, 'HTTP 500');
});

test('poll-now says nothing was checked when no profile is selected', async () => {
  createChromeMock();
  const fetchMock = queueFetch();
  const {pollNow} = await loadBackground();

  const response = await pollNow();

  assert.equal(response.ok, false);
  assert.equal(response.skipped, true);
  assert.match(response.error, /no profile selected/i);
  assert.equal(fetchMock.calls.length, 0);
});

test('poll-now names the missing setting when only the backend URL is absent', async () => {
  const chrome = createChromeMock();
  withStoredSettings(chrome, {userId: 1, backendUrl: ''});
  const fetchMock = queueFetch();
  const {pollNow} = await loadBackground();

  const response = await pollNow();

  assert.equal(response.skipped, true);
  assert.match(response.error, /no backend url configured/i);
  assert.equal(fetchMock.calls.length, 0);
});

test('badge is cleared and no request is made without userId', async () => {
  createChromeMock();
  const fetchMock = queueFetch();
  const {chrome, pollNow} = await loadBackground();

  await pollNow();

  assert.equal(fetchMock.calls.length, 0);
  assert.deepEqual(badgeTexts(chrome), ['']);
});
