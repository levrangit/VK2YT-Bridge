const statusEl = document.getElementById("status");
const videoSection = document.getElementById("video");
const titleEl = document.getElementById("video-title");
const qualityEl = document.getElementById("quality");
const downloadButton = document.getElementById("download");

async function initialize() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https:\/\/(.*\\.)?(vk\\.com|vk\\.ru|vkvideo\\.ru)\//i.test(tab.url || "")) {
    statusEl.textContent = "Откройте страницу видео на VK.";
    return;
  }

  try {
    const info = await chrome.tabs.sendMessage(tab.id, { type: "VK2YT_GET_PAGE_INFO" });
    if (!info?.supported) {
      statusEl.textContent = "Эта страница не распознана как страница VK.";
      return;
    }

    titleEl.textContent = info.title || "Видео VK";
    videoSection.hidden = false;
    statusEl.textContent = info.hasVideoElement
      ? "Страница видео обнаружена. Извлечение вариантов качества — следующий шаг."
      : "Страница VK открыта, но video-элемент пока не найден.";

    if (info.currentSrc) {
      const option = document.createElement("option");
      option.value = info.currentSrc;
      option.textContent = "Текущий источник плеера";
      qualityEl.append(option);
      downloadButton.disabled = false;
    }
  } catch {
    statusEl.textContent = "Не удалось связаться со страницей. Обновите вкладку после установки расширения.";
  }
}

downloadButton.addEventListener("click", async () => {
  const url = qualityEl.value;
  if (!url) return;
  downloadButton.disabled = true;
  const result = await chrome.runtime.sendMessage({
    type: "VK2YT_DOWNLOAD",
    url,
    filename: "VK2YT-Bridge/video.mp4"
  });
  statusEl.textContent = result?.ok
    ? "Загрузка передана Chrome. Проверьте список загрузок."
    : `Ошибка скачивания: ${result?.error || "неизвестная ошибка"}`;
  downloadButton.disabled = false;
});

initialize();
