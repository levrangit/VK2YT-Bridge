(() => {
  "use strict";

  const QUALITY_ORDER = ["144", "240", "360", "480", "720", "1080", "1440", "2160"];
  const TYPE_TO_QUALITY = {
    "4": "144p", "0": "240p", "1": "360p", "2": "480p",
    "3": "720p", "5": "1080p", "6": "1440p", "7": "2160p"
  };
  const found = new Map();
  const diagnostics = {
    desktopVarsFound: false,
    mobileMpegFound: false,
    clipSourceElements: 0,
    html5VideoElements: 0,
    html5CurrentSrcFound: 0,
    html5SrcFound: 0
  };
  const diagnostics = {
    desktopVarsFound: false,
    mobileMpegFound: false,
    clipSourceTags: 0,
    html5VideoElements: 0,
    html5Candidates: 0,
    acceptedCandidates: 0
  };

  function add(rawUrl, label, source) {
    if (typeof rawUrl !== "string") return;
    const url = rawUrl.trim().replace(/&amp;/g, "&");
    if (!/^https?:\/\//i.test(url)) return;
    diagnostics.acceptedCandidates++;
    try {
      const parsed = new URL(url, location.href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
      if (!found.has(parsed.href)) {
        found.set(parsed.href, {
          url: parsed.href,
          label: label || "Качество не определено",
          source
        });
      }
    } catch (_) {}
  }

  function readDesktop() {
    const vars = window.mvcur?.player?.vars || window.cur?.videoInlinePlayer?.vars;
    if (!vars || typeof vars !== "object") return;
    diagnostics.desktopVarsFound = true;
    diagnostics.desktopVarsFound = true;
    for (const quality of QUALITY_ORDER) {
      const key = "url" + quality;
      if (typeof vars[key] === "string") add(vars[key], quality + "p", "desktop player vars");
    }
  }

  function readMobile() {
    const mpeg = window.videoMvkSdk?.config?.videos?.[0]?.sources?.MPEG;
    if (!mpeg || typeof mpeg !== "object") return;
    diagnostics.mobileMpegFound = true;
    diagnostics.mobileMpegFound = true;
    for (const [key, value] of Object.entries(mpeg)) {
      const match = String(key).match(/(144|240|360|480|720|1080|1440|2160)/);
      const label = match ? match[1] + "p" : null;
      if (typeof value === "string") add(value, label, "mobile MPEG");
      else if (value && typeof value === "object") {
        add(value.url || value.src || value.file, label || value.quality || value.name, "mobile MPEG");
      }
    }
  }

  function readClipSources() {
    const tags = Array.from(document.querySelectorAll('video source[type="video/mp4"], video source'));
    diagnostics.clipSourceElements = tags.length;
    diagnostics.clipSourceTags = tags.length;
    for (const tag of tags) {
      const url = tag.src || tag.getAttribute("src");
      if (!url) continue;
      let type = null;
      try { type = new URL(url, location.href).searchParams.get("type"); } catch (_) {}
      add(url, TYPE_TO_QUALITY[type] || null, "clip MP4 source");
    }
  }

  function readHtml5Fallback() {
    const videos = Array.from(document.querySelectorAll("#video_player video, video"));
    diagnostics.html5VideoElements = videos.length;
    diagnostics.html5VideoElements = videos.length;
    for (const video of videos) {
      if (video.currentSrc) { diagnostics.html5Candidates++; add(video.currentSrc, null, "HTML5 currentSrc"); }
      if (video.src) { diagnostics.html5Candidates++; add(video.src, null, "HTML5 src"); }
    }
  }

  readDesktop();
  readMobile();
  if (/^\/clip[^/]+/i.test(location.pathname)) readClipSources();
  readHtml5Fallback();

  const title = document.querySelector(".video_info .video_title")?.textContent?.trim()
    || document.querySelector("[data-testid*='video']")?.textContent?.trim()
    || document.querySelector(".VideoPage__title")?.textContent?.trim()
    || document.title
    || "Видео VK";

  window.postMessage({
    marker: "VK2YT_PAGE_BRIDGE",
    payload: {
      title,
      sources: Array.from(found.values()),
      diagnostics,
      diagnostics
    }
  }, location.origin);
})();