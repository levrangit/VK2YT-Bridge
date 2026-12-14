const statusEl = document.getElementById("status");
const videoSection = document.getElementById("video");
const titleEl = document.getElementById("video-title");
const qualityEl = document.getElementById("quality");
const downloadButton = document.getElementById("download");
const retryButton = document.getElementById("retry");
const versionEl = document.getElementById("version");
const chooseFolderButton = document.getElementById("choose-log-folder");
const clearFolderButton = document.getElementById("clear-log-folder");
const folderStatusEl = document.getElementById("log-folder-status");
const logWriteStatusEl = document.getElementById("log-write-status");

const LOG_KEY = "vk2ytLogQueue";
const DB_NAME = "vk2yt-bridge-settings";
const DB_STORE = "settings";
const DB_KEY = "logDirectory";
let activeTabId = null;
let currentInfo = null;
let directoryHandle = null;
let flushPromise = null;
let flushRequested = false;

versionEl.textContent = "v" + chrome.runtime.getManifest().version;

window.addEventListener("error", (event) => {
  logEvent("popup_runtime_error", {
    message: event.message || "unknown",
    filename: event.filename ? event.filename.split("/").slice(-2).join("/") : null,
    line: event.lineno || null,
    column: event.colno || null
  }, "ERROR");
});
window.addEventListener("unhandledrejection", (event) => {
  logEvent("popup_unhandled_rejection", {
    reason: String(event.reason?.message || event.reason || "unknown")
  }, "ERROR");
});

function safeFilename(value) {
  return (value || "VK-video").replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").replace(/\s+/g, " ").trim().slice(0, 100) || "VK-video";
}
function safePageUrl(value) {
  try { const u = new URL(value); return u.origin + u.pathname; } catch (_) { return null; }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function openSettingsDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function storeDirectoryHandle(handle) {
  const db = await openSettingsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).put(handle, DB_KEY);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
async function loadDirectoryHandle() {
  const db = await openSettingsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readonly");
    const request = tx.objectStore(DB_STORE).get(DB_KEY);
    request.onsuccess = () => { db.close(); resolve(request.result || null); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}
async function removeDirectoryHandle() {
  const db = await openSettingsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).delete(DB_KEY);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
async function logEvent(event, details = {}, level = "INFO") {
  try {
    await chrome.runtime.sendMessage({ type: "VK2YT_LOG", event, details, level });
    await flushLogs();
  } catch (_) {}
}
async function flushLogs() {
  if (flushPromise) {
    flushRequested = true;
    return flushPromise;
  }
  if (!directoryHandle) return;
  flushPromise = (async () => {
    try {
      const permission = await directoryHandle.queryPermission({ mode: "readwrite" });
      if (permission !== "granted") {
        logWriteStatusEl.textContent = "Разрешение на запись не выдано. Нажмите «Выбрать папку для логов» ещё раз.";
        return;
      }
      const stored = await chrome.storage.local.get(LOG_KEY);
      const queue = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
      if (!queue.length) return;
      const fileHandle = await directoryHandle.getFileHandle("vk2yt-bridge.log", { create: true });
      const file = await fileHandle.getFile();
      const writable = await fileHandle.createWritable({ keepExistingData: true });
      await writable.seek(file.size);
      await writable.write(queue.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
      await writable.close();

      const flushedIds = new Set(queue.map((entry) => entry.id));
      const latest = await chrome.storage.local.get(LOG_KEY);
      const remaining = (Array.isArray(latest[LOG_KEY]) ? latest[LOG_KEY] : [])
        .filter((entry) => !flushedIds.has(entry.id));
      await chrome.storage.local.set({ [LOG_KEY]: remaining });
      logWriteStatusEl.textContent = "Записано событий: " + queue.length + ". Файл: vk2yt-bridge.log";
    } catch (error) {
      logWriteStatusEl.textContent = "Не удалось записать лог: " + (error?.message || String(error));
      console.error("[VK2YT] Log flush failed", error);
    } finally {
      flushPromise = null;
      if (flushRequested) {
        flushRequested = false;
        queueMicrotask(() => flushLogs());
      }
    }
  })();
  return flushPromise;
}
function renderFolderStatus() {
  if (directoryHandle) {
    folderStatusEl.textContent = "Папка журналов: " + directoryHandle.name + ". Файл: vk2yt-bridge.log";
    clearFolderButton.hidden = false;
  } else {
    folderStatusEl.textContent = "Папка не выбрана. События временно хранятся внутри расширения.";
    clearFolderButton.hidden = true;
  }
}
async function chooseLogFolder() {
  if (!window.showDirectoryPicker) {
    logWriteStatusEl.textContent = "Выбор папки не поддерживается этим браузером.";
    return;
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: "readwrite" });
    const permission = await handle.requestPermission({ mode: "readwrite" });
    if (permission !== "granted") throw new Error("Браузер не выдал разрешение на запись в папку.");
    await storeDirectoryHandle(handle);
    directoryHandle = handle;
    renderFolderStatus();
    await logEvent("log_folder_selected", { folderName: handle.name });
    await flushLogs();
  } catch (error) {
    if (error?.name !== "AbortError") logWriteStatusEl.textContent = "Не удалось выбрать папку: " + (error?.message || String(error));
  }
}
chooseFolderButton.addEventListener("click", chooseLogFolder);
clearFolderButton.addEventListener("click", async () => {
  await removeDirectoryHandle();
  directoryHandle = null;
  renderFolderStatus();
  logWriteStatusEl.textContent = "Папка отключена. Новые события будут храниться внутри расширения.";
  await logEvent("log_folder_cleared");
});
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "VK2YT_LOG_UPDATED") flushLogs();
});

async function requestPageInfo(tabId) {
  return chrome.tabs.sendMessage(tabId, { type: "VK2YT_GET_PAGE_INFO" });
}
function renderInfo(info) {
  currentInfo = info;
  titleEl.textContent = info.title || "Видео VK";
  videoSection.hidden = false;
  qualityEl.replaceChildren();
  for (const item of info.sources || []) {
    const option = document.createElement("option");
    option.value = item.url;
    option.textContent = item.label + " — " + item.source;
    qualityEl.append(option);
  }
  const hasSources = qualityEl.options.length > 0;
  const isVkVideo = /(^|\.)vkvideo\.ru\//i.test((info.url || "").replace(/^https?:\/\//i, ""));
  downloadButton.disabled = !hasSources;
  retryButton.hidden = hasSources;
  if (hasSources) statusEl.textContent = "Найдено источников: " + qualityEl.options.length + ". Выберите качество и подтвердите скачивание.";
  else if (isVkVideo && info.playerState === "resolving") statusEl.textContent = "Получаю варианты качества VK Video. Подождите немного и повторите поиск.";
  else if (isVkVideo) statusEl.textContent = "VK Video не вернул список MP4-качеств. Проверьте, что видео доступно в браузере, затем повторите поиск.";
  else if (!info.isVideoPage) statusEl.textContent = "Откройте страницу просмотра конкретного видео VK, а не ленту или кабинет автора.";
  else if (info.hasExternalPlayerFrame) statusEl.textContent = "Плеер находится во внешнем iframe. Этот вариант пока не поддерживается.";
  else if (!info.hasPlayer) statusEl.textContent = "Ожидаю загрузки видеоплеера VK. Убедитесь, что видео открылось и начало воспроизводиться.";
  else statusEl.textContent = "Плеер найден, но VK пока не отдал ссылки на качества. Попробуйте повторить поиск после запуска видео.";
}
async function loadSources() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https:\/\/([^/]+\.)?(vk\.com|vk\.ru|vkvideo\.ru)\//i.test(tab.url || "")) {
    statusEl.textContent = "Откройте страницу видео на VK.";
    videoSection.hidden = true;
    await logEvent("popup_wrong_tab", { tabUrl: safePageUrl(tab?.url || "") }, "WARN");
    return;
  }
  activeTabId = tab.id;
  await logEvent("popup_opened_on_vk_page", { tabId: tab.id, pageUrl: safePageUrl(tab.url) });
  statusEl.textContent = "Ищу видеоплеер и ожидаю появления источников…";
  downloadButton.disabled = true;
  retryButton.hidden = true;
  let lastInfo = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      lastInfo = await requestPageInfo(tab.id);
      await logEvent("page_info_received", {
        attempt: attempt + 1,
        isVideoPage: Boolean(lastInfo?.isVideoPage),
        hasPlayer: Boolean(lastInfo?.hasPlayer),
        hasExternalPlayerFrame: Boolean(lastInfo?.hasExternalPlayerFrame),
        playerState: lastInfo?.playerState || null,
        sourceCount: lastInfo?.sources?.length || 0,
        bridgeDiagnostics: lastInfo?.bridgeDiagnostics || null,
        pageUrl: safePageUrl(lastInfo?.url || tab.url)
      });
      if (lastInfo?.sources?.length) break;
    } catch (error) {
      lastInfo = null;
      await logEvent("page_info_request_failed", { attempt: attempt + 1, error: error?.message || String(error) }, "WARN");
    }
    await sleep(500);
  }
  if (!lastInfo) {
    statusEl.textContent = "Не удалось связаться с VK-страницей. Обновите её и откройте расширение снова.";
    videoSection.hidden = true;
    await logEvent("page_info_unavailable", { tabId: tab.id }, "ERROR");
    return;
  }
  renderInfo(lastInfo);
  await logEvent("source_search_finished", {
    sourceCount: lastInfo.sources?.length || 0,
    playerState: lastInfo.playerState || null,
    isVideoPage: Boolean(lastInfo.isVideoPage)
  }, lastInfo.sources?.length ? "INFO" : "WARN");
}
retryButton.addEventListener("click", async () => {
  await logEvent("user_requested_source_retry");
  loadSources();
});
downloadButton.addEventListener("click", async () => {
  const url = qualityEl.value;
  if (!url || !activeTabId) return;
  const selected = qualityEl.selectedOptions[0]?.textContent || "выбранный источник";
  const sourceHost = (() => { try { return new URL(url).host; } catch (_) { return null; } })();
  if (!window.confirm("Скачать видео «" + titleEl.textContent + "»?\nИсточник: " + selected)) {
    await logEvent("download_confirmation_cancelled", { quality: selected });
    return;
  }
  await logEvent("download_confirmation_accepted", { quality: selected, sourceHost, videoTitle: titleEl.textContent });
  downloadButton.disabled = true;
  statusEl.textContent = "Передаю загрузку Chrome…";
  try {
    const result = await chrome.runtime.sendMessage({
      type: "VK2YT_DOWNLOAD",
      url,
      filename: "VK2YT-Bridge/" + safeFilename(titleEl.textContent) + ".mp4"
    });
    statusEl.textContent = result?.ok
      ? "Загрузка передана Chrome. Проверьте список загрузок."
      : "Ошибка скачивания: " + (result?.error || "неизвестная ошибка");
    await logEvent(result?.ok ? "popup_download_request_succeeded" : "popup_download_request_failed", {
      downloadId: result?.downloadId || null,
      error: result?.error || null
    }, result?.ok ? "INFO" : "ERROR");
  } catch (error) {
    statusEl.textContent = "Ошибка: " + (error?.message || "не удалось запустить загрузку");
    await logEvent("popup_download_exception", { error: error?.message || String(error) }, "ERROR");
  } finally {
    downloadButton.disabled = false;
  }
});

(async () => {
  try {
    directoryHandle = await loadDirectoryHandle();
    renderFolderStatus();
    if (directoryHandle) await flushLogs();
  } catch (error) {
    logWriteStatusEl.textContent = "Не удалось загрузить настройки журналирования: " + (error?.message || String(error));
  }
  await logEvent("popup_started", { version: chrome.runtime.getManifest().version });
  loadSources();
})();