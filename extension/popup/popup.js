const statusEl = document.getElementById("status");
const videoSection = document.getElementById("video");
const titleEl = document.getElementById("video-title");
const qualityEl = document.getElementById("quality");
const downloadButton = document.getElementById("download");
const retryButton = document.getElementById("retry");

let activeTabId = null;
let currentInfo = null;

function safeFilename(value) {
  return (value || "VK-video").replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").replace(/\s+/g, " ").trim().slice(0, 100) || "VK-video";
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

  if (hasSources) {
    statusEl.textContent = "Найдено источников: " + qualityEl.options.length + ". Выберите качество и подтвердите скачивание.";
  } else if (isVkVideo && info.playerState === "resolving") {
    statusEl.textContent = "Получаю варианты качества VK Video. Подождите немного и повторите поиск.";
  } else if (isVkVideo) {
    statusEl.textContent = "VK Video не вернул список MP4-качеств. Проверьте, что видео доступно в браузере, затем повторите поиск.";
  } else if (!info.isVideoPage) {
    statusEl.textContent = "Откройте страницу просмотра конкретного видео VK, а не ленту или кабинет автора.";
  } else if (info.hasExternalPlayerFrame) {
    statusEl.textContent = "Плеер находится во внешнем iframe. Этот вариант пока не поддерживается.";
  } else if (!info.hasPlayer) {
    statusEl.textContent = "Ожидаю загрузки видеоплеера VK. Убедитесь, что видео открылось и начало воспроизводиться.";
  } else {
    statusEl.textContent = "Плеер найден, но VK пока не отдал ссылки на качества. Попробуйте повторить поиск после запуска видео.";
  }
}

async function loadSources() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https:\/\/([^/]+\.)?(vk\.com|vk\.ru|vkvideo\.ru)\//i.test(tab.url || "")) {
    statusEl.textContent = "Откройте страницу видео на VK.";
    videoSection.hidden = true;
    return;
  }

  activeTabId = tab.id;
  statusEl.textContent = "Ищу видеоплеер и ожидаю появления источников…";
  downloadButton.disabled = true;
  retryButton.hidden = true;

  let lastInfo = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      lastInfo = await requestPageInfo(tab.id);
      if (lastInfo?.sources?.length) break;
    } catch (error) {
      lastInfo = null;
    }
    await sleep(500);
  }

  if (!lastInfo) {
    statusEl.textContent = "Не удалось связаться с VK-страницей. Обновите её и откройте расширение снова.";
    videoSection.hidden = true;
    return;
  }

  renderInfo(lastInfo);
}

retryButton.addEventListener("click", loadSources);

downloadButton.addEventListener("click", async () => {
  const url = qualityEl.value;
  if (!url || !activeTabId) return;

  const selected = qualityEl.selectedOptions[0]?.textContent || "выбранный источник";
  if (!window.confirm("Скачать видео «" + titleEl.textContent + "»?\nИсточник: " + selected)) return;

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
  } catch (error) {
    statusEl.textContent = "Ошибка: " + (error?.message || "не удалось запустить загрузку");
  } finally {
    downloadButton.disabled = false;
  }
});

loadSources();
