chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
