importScripts("logger.js");

function log(event, details = {}, level = "INFO") {
  return VK2YTLogger.write({ event, details, level });
}

function extractPrefetchSources(html) {
  const marker = '"apiPrefetchCache"';
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return { title: null, sources: [], diagnostic: "apiPrefetchCache marker not found" };
  const start = html.indexOf("[", markerIndex + marker.length);
  if (start < 0) return { title: null, sources: [], diagnostic: "apiPrefetchCache array not found" };

  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) return { title: null, sources: [], diagnostic: "apiPrefetchCache array is incomplete" };

  let entries;
  try { entries = JSON.parse(html.slice(start, end)); }
  catch (error) {
    return { title: null, sources: [], diagnostic: "apiPrefetchCache JSON parse failed: " + error.message };
  }

  const sources = [];
  let title = null;
  let videoGetCount = 0;
  let itemCount = 0;
  const fileKeys = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry?.method !== "video.get") continue;
    videoGetCount++;
    const items = entry?.response?.items || [];
    itemCount += Array.isArray(items) ? items.length : 0;
    for (const item of items) {
      title = title || item?.title || null;
      const files = item?.files || {};
      fileKeys.push(...Object.keys(files));
      for (const [key, value] of Object.entries(files)) {
        const match = key.match(/^mp4_(144|240|360|480|720|1080|1440|2160)$/i);
        if (!match || typeof value !== "string" || !/^https?:\/\//i.test(value)) continue;
        sources.push({ url: value, label: match[1] + "p", source: "VK Video video.get" });
      }
    }
  }
  const unique = [...new Map(sources.map((item) => [item.url, item])).values()];
  unique.sort((a, b) => Number(a.label.slice(0, -1)) - Number(b.label.slice(0, -1)));
  return {
    title,
    sources: unique,
    diagnostic: "entries=" + (Array.isArray(entries) ? entries.length : 0)
      + ", video.get=" + videoGetCount + ", items=" + itemCount
      + ", files=" + [...new Set(fileKeys)].join(",")
  };
}

async function resolveVkVideo(oid, videoId) {
  const query = "?oid=" + encodeURIComponent(oid) + "&id=" + encodeURIComponent(videoId);
  const endpoints = [
    "https://vk.com/video_ext.php" + query,
    "https://vkvideo.ru/video_ext.php" + query
  ];
  const errors = [];
  await log("resolver_started", { oid, videoId, endpoints: endpoints.map((url) => new URL(url).origin + new URL(url).pathname) });

  for (const endpoint of endpoints) {
    const endpointLabel = new URL(endpoint).origin + new URL(endpoint).pathname;
    try {
      await log("resolver_request_started", { endpoint: endpointLabel, oid, videoId });
      const response = await fetch(endpoint, { method: "GET", credentials: "include", redirect: "follow" });
      await log("resolver_response_received", {
        endpoint: endpointLabel,
        status: response.status,
        ok: response.ok,
        redirected: response.redirected,
        responseUrl: response.url ? new URL(response.url).origin + new URL(response.url).pathname : null
      }, response.ok ? "INFO" : "WARN");
      if (!response.ok) {
        errors.push(endpointLabel + ": HTTP " + response.status);
        continue;
      }
      const html = await response.text();
      await log("resolver_response_parsed", { endpoint: endpointLabel, bytes: html.length });
      const result = extractPrefetchSources(html);
      await log("resolver_extract_result", {
        endpoint: endpointLabel,
        sourceCount: result.sources.length,
        titleFound: Boolean(result.title),
        diagnostic: result.diagnostic
      }, result.sources.length ? "INFO" : "WARN");
      if (result.sources.length) {
        await log("resolver_succeeded", { endpoint: endpointLabel, sourceCount: result.sources.length });
        return { ok: true, ...result };
      }
      errors.push(endpointLabel + ": " + result.diagnostic);
    } catch (error) {
      const message = error?.message || "request failed";
      errors.push(endpointLabel + ": " + message);
      await log("resolver_request_failed", { endpoint: endpointLabel, error: message }, "ERROR");
    }
  }
  await log("resolver_failed", { oid, videoId, errors }, "ERROR");
  return { ok: false, title: null, sources: [], error: errors.join("; ") };
}

self.addEventListener("unhandledrejection", (event) => {
  log("background_unhandled_rejection", { reason: String(event.reason?.message || event.reason || "unknown") }, "ERROR");
});
self.addEventListener("error", (event) => {
  log("background_runtime_error", {
    message: event.message || "unknown",
    filename: event.filename ? String(event.filename).split("/").slice(-2).join("/") : null,
    line: event.lineno || null,
    column: event.colno || null
  }, "ERROR");
});

chrome.runtime.onInstalled.addListener((details) => {
  log("extension_installed_or_updated", { reason: details.reason, version: chrome.runtime.getManifest().version });
});
chrome.runtime.onStartup.addListener(() => {
  log("browser_started", { version: chrome.runtime.getManifest().version });
});
chrome.downloads.onCreated.addListener((item) => {
  let urlHost = null;
  try { urlHost = new URL(item.url).host; } catch (_) {}
  log("download_created", { downloadId: item.id, filename: item.filename || null, urlHost });
});
chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current === "complete") log("download_completed", { downloadId: delta.id });
  if (delta.state?.current === "interrupted") log("download_interrupted", { downloadId: delta.id, error: delta.error?.current || null }, "ERROR");
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "VK2YT_LOG") {
    log(message.event, { ...(message.details || {}), senderTabId: sender?.tab?.id ?? null }, message.level || "INFO")
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }
  if (message?.type === "VK2YT_RESOLVE_VIDEO") {
    const oid = String(message.oid || "");
    const videoId = String(message.videoId || "");
    if (!/^-?\d+$/.test(oid) || !/^\d+$/.test(videoId)) {
      log("resolver_invalid_video_id", { oid, videoId }, "ERROR");
      sendResponse({ ok: false, error: "Некорректный ID видео VK." });
      return;
    }
    resolveVkVideo(oid, videoId).then(sendResponse).catch((error) => {
      log("resolver_unhandled_error", { error: error?.message || String(error) }, "ERROR");
      sendResponse({ ok: false, error: error?.message || "Не удалось получить данные VK Video." });
    });
    return true;
  }
  if (message?.type === "VK2YT_DOWNLOAD") {
    const { url, filename } = message;
    if (!url || !/^https?:\/\//i.test(url)) {
      log("download_rejected_invalid_url", {}, "ERROR");
      sendResponse({ ok: false, error: "Некорректный URL источника." });
      return;
    }
    let sourceHost = null;
    try { sourceHost = new URL(url).host; } catch (_) {}
    log("download_requested", { sourceHost, filename: filename || null });
    chrome.downloads.download({ url, filename: filename || "VK2YT-Bridge/video.mp4", saveAs: true }, (downloadId) => {
      const error = chrome.runtime.lastError;
      if (error) {
        log("download_start_failed", { error: error.message }, "ERROR");
        sendResponse({ ok: false, error: error.message });
      } else {
        log("download_started", { downloadId });
        sendResponse({ ok: true, downloadId });
      }
    });
    return true;
  }
});