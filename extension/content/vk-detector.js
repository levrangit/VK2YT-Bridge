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
  let lastPlayerPresence = null;
  let lastVideoPageState = null;
  let lastBridgeSourceCount = -1;
  let latestBridgeDiagnostics = null;
  let lastBridgeDiagnosticsSignature = "";

  function safePageUrl(value) {
    try { const u = new URL(value); return u.origin + u.pathname; } catch (_) { return null; }
  }
  function log(event, details = {}, level = "INFO") {
    try {
      chrome.runtime.sendMessage({ type: "VK2YT_LOG", event, details, level }).catch(() => {});
    } catch (_) {}
  }
  function isSupportedPage() {
    return SUPPORTED_HOSTS.test(location.hostname);
  }
  function getVkVideoId() {
    if (!/(^|\.)vkvideo\.ru$/i.test(location.hostname)) return null;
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
    log("page_bridge_injection_started", { pageUrl: safePageUrl(location.href) });
    const script = document.createElement("script");
    script.src = chrome.runtime.getURL("content/vk-page-bridge.js");
    script.dataset.vk2ytBridge = "1";
    script.onload = () => script.remove();
    script.onerror = () => {
      log("page_bridge_injection_failed", { pageUrl: safePageUrl(location.href) }, "ERROR");
      script.remove();
    };
    (document.documentElement || document.head).appendChild(script);
  }
  function resolveVkVideoSources() {
    const video = getVkVideoId();
    if (!video || latestSources.length || Date.now() - lastResolveAt < 4000) return;
    lastResolveAt = Date.now();
    lastPlayerState = "resolving";
    log("vkvideo_resolver_message_sent", {
      oid: video.oid,
      videoId: video.videoId,
      pageUrl: safePageUrl(location.href)
    });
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
        log("vkvideo_resolver_sources_received", {
          oid: video.oid,
          videoId: video.videoId,
          sourceCount: latestSources.length,
          qualities: latestSources.map((item) => item.label)
        });
      } else {
        lastPlayerState = "resolver-empty";
        log("vkvideo_resolver_returned_empty", {
          oid: video.oid,
          videoId: video.videoId,
          error: result?.error || null
        }, "WARN");
      }
    }).catch((error) => {
      lastPlayerState = "resolver-error";
      log("vkvideo_resolver_message_failed", { error: error?.message || String(error) }, "ERROR");
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.marker !== BRIDGE_MARKER) return;
    const payload = event.data.payload || {};
    latestTitle = payload.title || getTitle();
    latestBridgeDiagnostics = payload.diagnostics || null;
    const diagnosticsSignature = JSON.stringify(latestBridgeDiagnostics || {});
    if (diagnosticsSignature !== lastBridgeDiagnosticsSignature) {
      lastBridgeDiagnosticsSignature = diagnosticsSignature;
      log("page_bridge_diagnostics_updated", {
        diagnostics: latestBridgeDiagnostics
      });
    }
    if (Array.isArray(payload.sources)) {
      latestSources = payload.sources.filter((item) =>
        item && typeof item.url === "string" && /^https?:\/\//i.test(item.url)
      );
      if (latestSources.length) lastPlayerState = "sources";
      if (latestSources.length !== lastBridgeSourceCount) {
        lastBridgeSourceCount = latestSources.length;
        log("page_bridge_result_received", {
          sourceCount: latestSources.length,
          qualities: latestSources.map((item) => item.label || "unknown"),
          sourceTypes: [...new Set(latestSources.map((item) => item.source || "unknown"))],
          diagnostics: latestBridgeDiagnostics
        }, latestSources.length ? "INFO" : "WARN");
      }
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
      playerState: lastPlayerState,
      bridgeDiagnostics: latestBridgeDiagnostics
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
      lastPlayerPresence = null;
      lastVideoPageState = null;
      lastBridgeSourceCount = -1;
      latestBridgeDiagnostics = null;
      log("spa_url_changed", { pageUrl: safePageUrl(currentUrl), host: location.hostname });
    }
    if (!isSupportedPage()) return;

    const videoPage = isVideoPage();
    if (videoPage !== lastVideoPageState) {
      lastVideoPageState = videoPage;
      log(videoPage ? "video_page_detected" : "non_video_page_detected", {
        pageUrl: safePageUrl(location.href),
        host: location.hostname,
        videoId: getVkVideoId()
      }, videoPage ? "INFO" : "WARN");
    }
    if (!videoPage) return;

    if (getVkVideoId() && !latestSources.length) resolveVkVideoSources();

    const player = findPlayer();
    const hasPlayer = Boolean(player);
    if (hasPlayer !== lastPlayerPresence) {
      lastPlayerPresence = hasPlayer;
      log(hasPlayer ? "video_player_detected" : "video_player_not_detected", {
        pageUrl: safePageUrl(location.href),
        playerTag: player?.tagName || null,
        videoReadyState: player?.readyState ?? null,
        videoCurrentSrcPresent: Boolean(player?.currentSrc)
      }, hasPlayer ? "INFO" : "WARN");
    }
    if (player && !latestSources.length) {
      if (lastPlayerState !== "resolving") lastPlayerState = "player-found";
      injectPageBridge();
    } else if (!player && hasExternalPlayerFrame() && !latestSources.length) {
      if (lastPlayerState !== "external-frame") {
        lastPlayerState = "external-frame";
        log("external_player_iframe_detected", { pageUrl: safePageUrl(location.href) }, "WARN");
      }
    }
  }

  log("content_script_started", {
    version: chrome.runtime.getManifest().version,
    host: location.hostname,
    pageUrl: safePageUrl(location.href)
  });
  inspectPage();
  setInterval(inspectPage, 500);
  new MutationObserver(inspectPage).observe(document.documentElement, {
    childList: true,
    subtree: true
  });
})();