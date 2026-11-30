export function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function originOf(value) {
  if (!isHttpUrl(value)) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * The frontend redirects `/` to `/rss-list`, so comparing `tab.url` with the requested URL
 * never matched after the first visit and every click on the toolbar icon opened another
 * copy of the same app (DEF-68). The reader is one single-page app per origin, so the
 * origin is the deduplication key.
 */
export async function focusOrCreateTab(url, preferWindowId = null) {
  const origin = originOf(url);
  if (!origin) return null;

  const candidates = (await chrome.tabs.query({})).filter((tab) => originOf(tab.url) === origin);
  if (candidates.length === 0) return chrome.tabs.create({ url });

  const target = candidates.find((tab) => tab.windowId === preferWindowId) ?? candidates[candidates.length - 1];

  try {
    await chrome.tabs.update(target.id, { active: true });
    await chrome.windows.update(target.windowId, { focused: true });
    return target;
  } catch {
    return chrome.tabs.create({ url });
  }
}
