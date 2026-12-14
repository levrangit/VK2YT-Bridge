(() => {
  "use strict";
  const KEY = "vk2ytLogQueue";
  const SETTINGS_KEY = "vk2ytSettings";
  const MAX_ENTRIES = 4000;

  async function write(entry) {
    try {
      const preferences = await chrome.storage.local.get(SETTINGS_KEY);
      if (preferences[SETTINGS_KEY]?.loggingEnabled === false) return;
      const record = {
        id: Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9),
        timestamp: new Date().toISOString(),
        level: entry?.level || "INFO",
        event: String(entry?.event || "unspecified"),
        details: entry?.details && typeof entry.details === "object" ? entry.details : {}
      };
      const stored = await chrome.storage.local.get(KEY);
      const queue = Array.isArray(stored[KEY]) ? stored[KEY] : [];
      queue.push(record);
      if (queue.length > MAX_ENTRIES) queue.splice(0, queue.length - MAX_ENTRIES);
      await chrome.storage.local.set({ [KEY]: queue });
      try { chrome.runtime.sendMessage({ type: "VK2YT_LOG_UPDATED" }).catch(() => {}); } catch (_) {}
    } catch (error) {
      console.error("[VK2YT] Failed to persist log", error);
    }
  }

  globalThis.VK2YTLogger = { write };
})();