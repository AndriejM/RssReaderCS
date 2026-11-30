import test from 'node:test';
import assert from 'node:assert/strict';

import {DEFAULT_SETTINGS, normalizeSettings, parseUrl} from '../src/lib/settings.js';

test('normalizeSettings returns defaults for empty input', () => {
  assert.deepEqual(normalizeSettings(), {
    ...DEFAULT_SETTINGS,
    backendUrl: '',
    frontendUrl: '',
  });
  assert.deepEqual(normalizeSettings(null), normalizeSettings());
  assert.deepEqual(normalizeSettings('nope'), normalizeSettings());
});

test('normalizeSettings clamps numeric fields', () => {
  const settings = normalizeSettings({pollMinutes: 0, soundVolume: 500});
  assert.equal(settings.pollMinutes, 1);
  assert.equal(settings.soundVolume, 100);

  const high = normalizeSettings({pollMinutes: 1000});
  assert.equal(high.pollMinutes, 60);
});

test('normalizeSettings keeps valid values', () => {
  const settings = normalizeSettings({
    userId: 7,
    pollMinutes: 5,
    soundVolume: 25,
    soundFile: 'media/titan.mp3',
    soundEnabled: false,
    notificationsEnabled: false,
    lastUnread: 12,
  });
  assert.equal(settings.userId, 7);
  assert.equal(settings.pollMinutes, 5);
  assert.equal(settings.soundVolume, 25);
  assert.equal(settings.soundFile, 'media/titan.mp3');
  assert.equal(settings.soundEnabled, false);
  assert.equal(settings.notificationsEnabled, false);
  assert.equal(settings.lastUnread, 12);
});

test('normalizeSettings rejects invalid userId and lastUnread', () => {
  const settings = normalizeSettings({userId: -3, lastUnread: 'x'});
  assert.equal(settings.userId, null);
  assert.equal(settings.lastUnread, null);
});

test('normalizeSettings falls back on unknown sound file', () => {
  const settings = normalizeSettings({soundFile: 'media/evil.mp3'});
  assert.equal(settings.soundFile, DEFAULT_SETTINGS.soundFile);
});

test('normalizeSettings normalizes urls and rejects invalid ones', () => {
  const settings = normalizeSettings({
    backendUrl: 'https://rss.example.com/api/',
    frontendUrl: 'ftp://nope',
  });
  assert.equal(settings.backendUrl, 'https://rss.example.com/api');
  // DEF-65: an invalid value must not be replaced by a built-in address the user never typed.
  assert.equal(settings.frontendUrl, '');

  const empty = normalizeSettings({backendUrl: '   '});
  assert.equal(empty.backendUrl, '');

  const garbage = normalizeSettings({backendUrl: 'not a url'});
  assert.equal(garbage.backendUrl, '');
});

test('parseUrl accepts only http and https and trims trailing slashes', () => {
  assert.equal(parseUrl('http://h:8083///'), 'http://h:8083');
  assert.equal(parseUrl('https://rss.example.com/api'), 'https://rss.example.com/api');
  assert.equal(parseUrl('ftp://nope'), null);
  assert.equal(parseUrl('not a url'), null);
  assert.equal(parseUrl(''), null);
  assert.equal(parseUrl(null), null);
});

test('normalizeSettings keeps lastUnread unknown until the first poll', () => {
  // DEF-69: Number(null) is 0, and a zero here made the first poll after a save announce
  // "N new unread items" although nothing had been read or added.
  assert.equal(normalizeSettings({lastUnread: null}).lastUnread, null);
  assert.equal(normalizeSettings({}).lastUnread, null);
  assert.equal(normalizeSettings({lastUnread: ''}).lastUnread, null);
  assert.equal(normalizeSettings({lastUnread: undefined}).lastUnread, null);

  // A real count of zero survives — it is a genuine answer, not an unknown one.
  assert.equal(normalizeSettings({lastUnread: 0}).lastUnread, 0);
});
