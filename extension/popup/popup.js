const statusEl = document.getElementById("status");
const videoSection = document.getElementById("video");
const titleEl = document.getElementById("video-title");
const qualityEl = document.getElementById("quality");
const downloadButton = document.getElementById("download");

let activeTabId = null;

function extractVkSources() {
  const qualityKeys = ["2160", "1440", "1080", "720", "480", "360", "240", "144"];
  const found = new Map();

  const add = (rawUrl, label, source) => {
    if (typeof rawUrl !== "string") return;
    const url = rawUrl.trim().replace(/&amp;/g, "&");
    if (!/^https?:\/\//i.test(url)) return;
    let parsed;
    try { parsed = new URL(url, location.href); } catch { return; }
    if (!["http:", "https:"].includes(parsed.protocol)) return;
    const key = url;
    if (!found.has(key)) found.set(key, { url, label: label || "Качество не определено", source });
  };

  const labelFromKey = (key) => {
    const match = String(key).match(/(?:url|video|quality|mpeg)?(2160|1440|1080|720|480|360|240|144)/i);
    return match ? match[1] + "p" : null;
  };

  const walkMobile = (value, path, depth = 0) => {
    if (depth > 5 || value == null) return;
    if (typeof value === "string") {
      if (/^https?:\/\//i.test(value)) add(value, labelFromKey(path), "mobile MPEG");
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => walkMobile(item, path + "[" + index + "]", depth + 1));
      return;
    }
    if (typeof value === "object") {
      const direct = value.url || value.src || value.file || value.link;
      if (typeof direct === "string") {
        const quality = value.quality || value.name || value.resolution || labelFromKey(path);
        const qualityText = quality == null ? "Качество не определено" : String(quality);
        const qualityLabel = /^\\d{3,4}$/i.test(qualityText) ? qualityText + "p" : qualityText;
        add(direct, qualityLabel, "mobile MPEG");
      }
      for (const [key, child] of Object.entries(value)) {
        if (["url", "src", "file", "link"].includes(key)) continue;
        walkMobile(child, path + "." + key, depth + 1);
      }
    }
  };

  const desktopVars = window.mvcur?.player?.vars || window.cur?.videoInlinePlayer?.vars;
  if (desktopVars && typeof desktopVars === "object") {
    for (const quality of qualityKeys) {
      const key = "url" + quality;
      if (typeof desktopVars[key] === "string") add(desktopVars[key], quality + "p", "desktop player vars");
    }
    for (const [key, value] of Object.entries(desktopVars)) {
      if (/^url(?:144|240|360|480|720|1080|1440|2160)$/i.test(key)) continue;
      if (typeof value === "string" && /^https?:\/\//i.test(value) && /(?:video|hls|dash|mp4)/i.test(key)) {
        add(value, labelFromKey(key), "desktop player vars");
      }
    }
  }

  const mobileMpeg = window.videoMvkSdk?.config?.videos?.[0]?.sources?.MPEG;
  if (mobileMpeg) walkMobile(mobileMpeg, "MPEG");

  const videos = Array.from(document.querySelectorAll("video"));
  for (const video of videos) {
    const sources = [video.currentSrc, video.src, ...Array.from(video.querySelectorAll("source")).map(s => s.src || s.getAttribute("src"))];
    for (const src of sources) add(src, null, "HTML5 video/source");
  }

  return {
    title: document.querySelector(".video_info .video_title")?.textContent?.trim() ||
      document.querySelector("[data-testid*='video']")?.textContent?.trim() ||
      document.title || "Видео VK",
    sources: Array.from(found.values())
  };
}

function safeFilename(value) {
  return (value || "VK-video").replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").replace(/\s+/g, " ").trim().slice(0, 100) || "VK-video";
}

async function initialize() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https:\/\/(.*\.)?(vk\.com|vk\.ru|vkvideo\.ru)\//i.test(tab.url || "")) {
    statusEl.textContent = "Откройте страницу видео на VK.";
    return;
  }
  activeTabId = tab.id;

  try {
    const [execution] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: extractVkSources
    });
    const info = execution?.result;
    if (!info) throw new Error("Пустой ответ страницы");

    titleEl.textContent = info.title || "Видео VK";
    videoSection.hidden = false;
    qualityEl.replaceChildren();

    for (const item of info.sources || []) {
      const option = document.createElement("option");
      option.value = item.url;
      option.textContent = item.label + " — " + item.source;
      qualityEl.append(option);
    }

    if (qualityEl.options.length) {
      downloadButton.disabled = false;
      statusEl.textContent = "Найдено источников: " + qualityEl.options.length + ". Выберите вариант и подтвердите скачивание.";
    } else {
      statusEl.textContent = "Источники пока не найдены. Убедитесь, что видео полностью открылось, и повторите проверку.";
    }
  } catch (error) {
    statusEl.textContent = "Не удалось прочитать плеер VK: " + (error?.message || "ошибка доступа") +
      ". Обновите страницу VK и откройте расширение снова.";
  }
}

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

initialize();
