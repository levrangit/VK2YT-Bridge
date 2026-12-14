function extractPrefetchSources(html) {
  const marker = '"apiPrefetchCache"';
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return { title: null, sources: [] };

  const start = html.indexOf("[", markerIndex + marker.length);
  if (start < 0) return { title: null, sources: [] };

  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;

  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }

  if (end < 0) return { title: null, sources: [] };

  let entries;
  try {
    entries = JSON.parse(html.slice(start, end));
  } catch (_) {
    return { title: null, sources: [] };
  }

  const sources = [];
  let title = null;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry?.method !== "video.get") continue;
    const items = entry?.response?.items || [];
    for (const item of items) {
      title = title || item?.title || null;
      const files = item?.files || {};
      for (const [key, value] of Object.entries(files)) {
        const match = key.match(/^mp4_(144|240|360|480|720|1080|1440|2160)$/i);
        if (!match || typeof value !== "string" || !/^https?:\\/\\//i.test(value)) continue;
        sources.push({
          url: value,
          label: match[1] + "p",
          source: "VK Video video.get"
        });
      }
    }
  }

  const unique = [...new Map(sources.map((item) => [item.url, item])).values()];
  unique.sort((a, b) => Number(a.label.slice(0, -1)) - Number(b.label.slice(0, -1)));
  return { title, sources: unique };
}

async function resolveVkVideo(oid, videoId) {
  const query = "?oid=" + encodeURIComponent(oid) + "&id=" + encodeURIComponent(videoId);
  const endpoints = [
    "https://vk.com/video_ext.php" + query,
    "https://vkvideo.ru/video_ext.php" + query
  ];
  const errors = [];

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "GET",
        credentials: "include",
        redirect: "follow"
      });
      if (!response.ok) {
        errors.push(endpoint + ": HTTP " + response.status);
        continue;
      }
      const html = await response.text();
      const result = extractPrefetchSources(html);
      if (result.sources.length) return { ok: true, ...result };
      errors.push(endpoint + ": MP4 sources not found");
    } catch (error) {
      errors.push(endpoint + ": " + (error?.message || "request failed"));
    }
  }

  return { ok: false, title: null, sources: [], error: errors.join("; ") };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "VK2YT_RESOLVE_VIDEO") {
    const oid = String(message.oid || "");
    const videoId = String(message.videoId || "");
    if (!/^-?\\d+$/.test(oid) || !/^\\d+$/.test(videoId)) {
      sendResponse({ ok: false, error: "Некорректный ID видео VK." });
      return;
    }
    resolveVkVideo(oid, videoId).then(sendResponse).catch((error) => {
      sendResponse({ ok: false, error: error?.message || "Не удалось получить данные VK Video." });
    });
    return true;
  }

  if (message?.type === "VK2YT_DOWNLOAD") {
    const { url, filename } = message;
    if (!url || !/^https?:\\/\\//i.test(url)) {
      sendResponse({ ok: false, error: "Некорректный URL источника." });
      return;
    }

    chrome.downloads.download(
      { url, filename: filename || "VK2YT-Bridge/video.mp4", saveAs: true },
      (downloadId) => {
        const error = chrome.runtime.lastError;
        sendResponse(error
          ? { ok: false, error: error.message }
          : { ok: true, downloadId });
      }
    );
    return true;
  }
});
