const statusEl = document.getElementById("status");
const videoSection = document.getElementById("video");
const titleEl = document.getElementById("video-title");
const qualityEl = document.getElementById("quality");
const downloadButton = document.getElementById("download");
const retryButton = document.getElementById("retry");
const versionEl = document.getElementById("version");
const saveLogsButton = document.getElementById("save-logs");
const logQueueStatusEl = document.getElementById("log-queue-status");

const LOG_KEY = "vk2ytLogQueue";
let activeTabId = null;
let currentInfo = null;

const installedVersion = chrome.runtime.getManifest().version;
versionEl.textContent = "v" + installedVersion;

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

async function logEvent(event, details = {}, level = "INFO") {
  try {
    await chrome.runtime.sendMessage({ type: "VK2YT_LOG", event, details, level });
    await updateLogQueueStatus();
  } catch (_) {}
}

async function updateLogQueueStatus() {
  try {
    const stored = await chrome.storage.local.get(LOG_KEY);
    const count = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY].length : 0;
    logQueueStatusEl.textContent = count
      ? "Временный журнал: " + count + " событий. Нажмите «Сохранить логи», чтобы выгрузить файл."
      : "Новых событий для сохранения пока нет.";
  } catch (error) {
    logQueueStatusEl.textContent = "Не удалось прочитать очередь логов: " + (error?.message || String(error));
  }
}

function openLogExportPage() {
  chrome.tabs.create({ url: chrome.runtime.getURL("popup/log-folder.html") });
}
saveLogsButton.addEventListener("click", openLogExportPage);

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "VK2YT_LOG_UPDATED") updateLogQueueStatus();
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
  await updateLogQueueStatus();
  await logEvent("popup_started", { version: installedVersion });
  loadSources();
})();