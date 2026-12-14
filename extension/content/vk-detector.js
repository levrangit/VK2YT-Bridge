(() => {
  "use strict";

  const SUPPORTED_HOSTS = /(^|\.)(vk\.com|vk\.ru|vkvideo\.ru)$/i;
  const BRIDGE_MARKER = "VK2YT_PAGE_BRIDGE";
  let currentUrl = location.href;
  let latestSources = [];
  let latestTitle = document.title || "Видео VK";
  let lastInjectionAt = 0;
  let lastResolveAt = 0;
  let lastPlayerState = "waiting";

  function isSupportedPage() {
    return SUPPORTED_HOSTS.test(location.hostname);
  }

  function getVkVideoId() {
    if (!/(\.|^)vkvideo\.ru$/i.test(location.hostname)) return null;
    const match = location.pathname.match(/^\/video(-?\d+)_(\d+)/i);
    return match ? { oid: match[1], videoId: match[2] } : null;
  }

  function isVideoPage() {
    return Boolean(getVkVideoId())
      || /(?:^|[?&])z=(?:video|clip)(?:-|%3D)/i.test(location.search)
      || /^\/(?:video|clip)[^/]+/i.test(location.pathname)
      || /^\/playlist\/[\d-]+/i.test(location.pathname)
      || /^\/video_ext\.php/i.test(location.pathname);
  }

  function findPlayer() {
    return document.querySelector("#video_player video")
      || document.querySelector("#video_player .shadow-root-container")?.shadowRoot?.querySelector("video")
      || document.querySelector("div.VideoPage__playerContainer vk-video-player")
      || document.querySelector("div.VideoPage__video video")
      || document.querySelector("#video_player video, video");
  }

  function hasExternalPlayerFrame() {
    return Boolean(document.querySelector("#video_player iframe, .VideoPage__playerContainer iframe"));
  }

  function getTitle() {
    return document.querySelector(".video_info .video_title")?.textContent?.trim()
      || document.querySelector("[data-testid*='video']")?.textContent?.trim()
      || document.querySelector(".VideoPage__title")?.textContent?.trim()
      || document.title
      || "Видео VK";
  }

  function injectPageBridge() {
    const now = Date.now();
    if (now - lastInjectionAt < 1200) return;
    lastInjectionAt = now;

    const script = document.createElement("script");
    script.src = chrome.runtime.getURL("content/vk-page-bridge.js");
    script.dataset.vk2ytBridge = "1";
    script.onload = () => script.remove();
    script.onerror = () => script.remove();
    (document.documentElement || document.head).appendChild(script);
  }

  function resolveVkVideoSources() {
    const video = getVkVideoId();
    if (!video || latestSources.length || Date.now() - lastResolveAt < 4000) return;

    lastResolveAt = Date.now();
    lastPlayerState = "resolving";
    chrome.runtime.sendMessage({
      type: "VK2YT_RESOLVE_VIDEO",
      oid: video.oid,
      videoId: video.videoId
    }).then((result) => {
      if (location.href !== currentUrl) return;
      if (result?.sources?.length) {
        latestSources = result.sources;
        latestTitle = result.title || getTitle();
        lastPlayerState = "sources";
      } else {
        lastPlayerState = "resolver-empty";
      }
    }).catch(() => {
      lastPlayerState = "resolver-error";
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.marker !== BRIDGE_MARKER) return;
    const payload = event.data.payload || {};
    latestTitle = payload.title || getTitle();
    if (Array.isArray(payload.sources)) {
      latestSources = payload.sources.filter((item) =>
        item && typeof item.url === "string" && /^https?:\/\//i.test(item.url)
      );
      if (latestSources.length) lastPlayerState = "sources";
    }
  });

  function getPageInfo() {
    const player = findPlayer();
    const isVideo = isVideoPage();
    return {
      supported: isSupportedPage(),
      isVideoPage: isVideo,
      url: location.href,
      title: latestTitle || getTitle(),
      hasPlayer: Boolean(player),
      hasExternalPlayerFrame: !player && hasExternalPlayerFrame(),
      sources: latestSources,
      playerState: lastPlayerState
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "VK2YT_GET_PAGE_INFO") return;
    sendResponse(getPageInfo());
  });

  function inspectPage() {
    if (location.href !== currentUrl) {
      currentUrl = location.href;
      latestSources = [];
      latestTitle = getTitle();
      lastInjectionAt = 0;
      lastResolveAt = 0;
      lastPlayerState = "waiting";
    }

    if (!isSupportedPage() || !isVideoPage()) return;

    // VK Video's standalone /video-... page does not expose the legacy
    // player variables. Resolve its MP4 variants through video_ext.php.
    if (getVkVideoId() && !latestSources.length) {
      resolveVkVideoSources();
    }

    const player = findPlayer();
    if (player && !latestSources.length) {
      if (lastPlayerState !== "resolving") lastPlayerState = "player-found";
      injectPageBridge();
    } else if (!player && hasExternalPlayerFrame() && !latestSources.length) {
      lastPlayerState = "external-frame";
    }
  }

  inspectPage();
  setInterval(inspectPage, 500);
  new MutationObserver(inspectPage).observe(document.documentElement, {
    childList: true,
    subtree: true
  });
})();
