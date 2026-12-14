(() => {
  "use strict";

  const MARKER = "VK2YT_PAGE_BRIDGE";
  const STATE_KEY = "__VK2YT_BRIDGE_STATE__";
  const QUALITY_ORDER = ["144", "240", "360", "480", "720", "1080", "1440", "2160"];
  const TYPE_TO_QUALITY = {
    "4": "144p", "0": "240p", "1": "360p", "2": "480p",
    "3": "720p", "5": "1080p", "6": "1440p", "7": "2160p"
  };

  if (window[STATE_KEY]) {
    window[STATE_KEY].scan();
    return;
  }

  const found = new Map();
  const diagnostics = {};
  let lastPayload = "";
  let scanTimer = null;

  function cleanUrl(value) {
    try {
      const url = new URL(value, location.href);
      return url.origin + url.pathname;
    } catch (_) {
      return null;
    }
  }

  function add(rawUrl, label, source) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return;
    const value = rawUrl.trim().replace(/&amp;/g, "&");
    if (!/^https?:\/\//i.test(value)) return;
    try {
      const parsed = new URL(value, location.href);
      if (!/^https?:$/.test(parsed.protocol)) return;
      if (/\.(?:m3u8|mpd)(?:$|[?#])/i.test(parsed.href)) return;
      if (!found.has(parsed.href)) {
        found.set(parsed.href, {
          url: parsed.href,
          label: label || "Качество не определено",
          source
        });
      }
    } catch (_) {}
  }

  function qualityFromKey(key) {
    const match = String(key).match(/(?:mp4_|url)(144|240|360|480|720|1080|1440|2160)/i);
    return match ? match[1] + "p" : null;
  }

  function readPagePrefetch() {
    const cache = window.cur?.apiPrefetchCache || window.apiPrefetchCache;
    const result = { present: Array.isArray(cache), entries: 0, videoGet: 0, otherMethods: [], fileKeys: [] };
    if (!Array.isArray(cache)) return result;
    result.entries = cache.length;
    for (const entry of cache) {
      const method = String(entry?.method || "");
      if (method === "video.get") {
        result.videoGet++;
        const items = entry?.response?.items || [];
        for (const item of items) {
          const files = item?.files || {};
          for (const [key, value] of Object.entries(files)) {
            result.fileKeys.push(key);
            if (/^mp4_(144|240|360|480|720|1080|1440|2160)$/i.test(key) && typeof value === "string") {
              add(value, qualityFromKey(key), "page apiPrefetchCache video.get");
            }
          }
        }
      } else if (method && result.otherMethods.length < 20 && !result.otherMethods.includes(method)) {
        result.otherMethods.push(method);
      }
    }
    result.fileKeys = [...new Set(result.fileKeys)].slice(0, 30);
    return result;
  }

  function collectRoots(root, roots, depth = 0) {
    if (!root || depth > 8 || roots.includes(root)) return;
    roots.push(root);
    for (const element of root.querySelectorAll?.("*") || []) {
      if (element.shadowRoot) collectRoots(element.shadowRoot, roots, depth + 1);
    }
  }

  function readPlayersAndVideos() {
    const roots = [];
    collectRoots(document, roots);
    const players = [];
    const videos = [];
    let shadowRoots = 0;
    for (const root of roots) {
      if (root !== document) shadowRoots++;
      for (const player of root.querySelectorAll?.("vk-video-player") || []) {
        players.push({
          tag: player.tagName.toLowerCase(),
          shadowRoot: Boolean(player.shadowRoot),
          attributes: Array.from(player.attributes || []).map((a) => a.name).slice(0, 30),
          className: typeof player.className === "string" ? player.className.slice(0, 120) : ""
        });
      }
      for (const video of root.querySelectorAll?.("video") || []) {
        videos.push(video);
        if (video.currentSrc) add(video.currentSrc, null, "HTML5 currentSrc");
        if (video.src) add(video.src, null, "HTML5 src");
        for (const source of video.querySelectorAll("source")) {
          const src = source.src || source.getAttribute("src");
          if (src) add(src, qualityFromKey(source.getAttribute("label") || src), "HTML5 source");
        }
      }
    }
    return { roots, players, videos, shadowRoots };
  }

  function readLegacyPlayers() {
    const vars = window.mvcur?.player?.vars || window.cur?.videoInlinePlayer?.vars;
    let desktopVarsFound = false;
    if (vars && typeof vars === "object") {
      desktopVarsFound = true;
      for (const quality of QUALITY_ORDER) {
        const value = vars["url" + quality];
        if (typeof value === "string") add(value, quality + "p", "desktop player vars");
      }
    }
    const mpeg = window.videoMvkSdk?.config?.videos?.[0]?.sources?.MPEG;
    let mobileMpegFound = false;
    if (mpeg && typeof mpeg === "object") {
      mobileMpegFound = true;
      for (const [key, value] of Object.entries(mpeg)) {
        const label = qualityFromKey(key);
        if (typeof value === "string") add(value, label, "mobile MPEG");
        else if (value && typeof value === "object") add(value.url || value.src || value.file, label || value.quality || value.name, "mobile MPEG");
      }
    }
    return { desktopVarsFound, mobileMpegFound };
  }

  function readPerformanceResources() {
    const entries = performance.getEntriesByType("resource");
    const media = entries.filter((entry) => /\.(?:mp4|m3u8|mpd)(?:$|[?#])/i.test(entry.name)
      || /(?:videoplayback|video_stream|media)/i.test(entry.name));
    for (const entry of media) {
      if (/\.mp4(?:$|[?#])/i.test(entry.name)) add(entry.name, null, "PerformanceResource MP4");
    }
    return {
      resourceEntryCount: entries.length,
      mediaResourceCount: media.length,
      mediaResourcePaths: [...new Set(media.map((entry) => cleanUrl(entry.name)).filter(Boolean))].slice(-30)
    };
  }

  function scan() {
    const pageCache = readPagePrefetch();
    const legacy = readLegacyPlayers();
    const inspected = readPlayersAndVideos();
    const resources = readPerformanceResources();
    const title = document.querySelector('[data-testid="video_page_title"]')?.textContent?.trim()
      || document.querySelector(".video_info .video_title")?.textContent?.trim()
      || document.querySelector(".VideoPage__title")?.textContent?.trim()
      || document.title
      || "Видео VK";

    const diag = {
      pagePrefetchCache: pageCache,
      desktopVarsFound: legacy.desktopVarsFound,
      mobileMpegFound: legacy.mobileMpegFound,
      vkVideoPlayerCount: inspected.players.length,
      vkVideoPlayers: inspected.players.slice(0, 10),
      openShadowRootCount: inspected.shadowRoots,
      html5VideoElements: inspected.videos.length,
      html5Candidates: inspected.videos.filter((v) => Boolean(v.currentSrc || v.src)).length,
      performance: resources,
      acceptedCandidates: found.size
    };

    const sources = Array.from(found.values());
    const signature = JSON.stringify({ title, sources, diag });
    if (signature !== lastPayload) {
      lastPayload = signature;
      window.postMessage({
        marker: MARKER,
        payload: { title, sources, diagnostics: diag }
      }, location.origin);
    }
  }

  const observer = new MutationObserver(() => scan());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scanTimer = window.setInterval(scan, 1500);
  window[STATE_KEY] = { scan, observer, scanTimer };
  scan();
})();