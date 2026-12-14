(() => {
  const SUPPORTED_HOSTS = /(^|\\.)((vk\\.com)|(vk\\.ru)|(vkvideo\\.ru))$/i;

  function isSupportedPage() {
    return SUPPORTED_HOSTS.test(location.hostname);
  }

  function findVideoElement() {
    return document.querySelector("#video_player video, video");
  }

  function getPageInfo() {
    const video = findVideoElement();
    const title =
      document.querySelector(".video_info .video_title")?.textContent?.trim() ||
      document.querySelector("[data-testid*='video']")?.textContent?.trim() ||
      document.title;

    return {
      supported: isSupportedPage(),
      url: location.href,
      title: title || "Видео VK",
      hasVideoElement: Boolean(video),
      currentSrc: video?.currentSrc || video?.src || null
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "VK2YT_GET_PAGE_INFO") return;
    sendResponse(getPageInfo());
  });
})();
