const resultEl = document.getElementById("result");
const queueInfoEl = document.getElementById("queue-info");
const chooseButton = document.getElementById("choose-folder");
const saveButton = document.getElementById("save-logs");

const LOG_KEY = "vk2ytLogQueue";
const DB_NAME = "vk2yt-bridge-settings";
const DB_STORE = "settings";
const DB_KEY = "logDirectory";

function openSettingsDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DB_STORE)) request.result.createObjectStore(DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Не удалось открыть IndexedDB."));
  });
}

async function withStoredHandle(mode, handle) {
  const db = await openSettingsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, mode);
    const store = tx.objectStore(DB_STORE);
    if (handle) store.put(handle, DB_KEY);
    else {
      const request = store.get(DB_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Не удалось прочитать выбранную папку."));
    }
    tx.oncomplete = () => { db.close(); if (handle) resolve(handle); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Ошибка IndexedDB.")); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Операция IndexedDB отменена.")); };
  });
}

async function getQueue() {
  const stored = await chrome.storage.local.get(LOG_KEY);
  return Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
}

async function refreshQueueInfo() {
  const queue = await getQueue();
  queueInfoEl.textContent = "Во временном журнале: " + queue.length + " событий.";
  return queue;
}

async function chooseFolder() {
  if (!window.showDirectoryPicker) throw new Error("Браузер не поддерживает выбор папки. Используйте актуальный Google Chrome.");
  const handle = await window.showDirectoryPicker({ id: "vk2yt-log-folder", mode: "readwrite" });
  await withStoredHandle("readwrite", handle);
  resultEl.textContent = "Выбрана папка: " + handle.name + ". Нажмите «Сохранить логи».";
  return handle;
}

chooseButton.addEventListener("click", async () => {
  chooseButton.disabled = true;
  try {
    await chooseFolder();
  } catch (error) {
    if (error?.name === "AbortError") resultEl.textContent = "Выбор папки отменён.";
    else resultEl.textContent = "Не удалось выбрать папку: " + (error?.message || String(error));
  } finally {
    chooseButton.disabled = false;
  }
});

saveButton.addEventListener("click", async () => {
  saveButton.disabled = true;
  chooseButton.disabled = true;
  try {
    const queue = await refreshQueueInfo();
    if (!queue.length) {
      resultEl.textContent = "Временный журнал пуст. Сначала выполните поиск видео или другое действие в расширении.";
      return;
    }

    let handle = await withStoredHandle("readonly", null);
    if (!handle) {
      resultEl.textContent = "Папка ещё не выбрана. Сейчас откроется выбор папки.";
      handle = await chooseFolder();
    }

    let permission = await handle.queryPermission({ mode: "readwrite" });
    if (permission !== "granted") permission = await handle.requestPermission({ mode: "readwrite" });
    if (permission !== "granted") {
      resultEl.textContent = "Браузер не предоставил разрешение на запись. Нажмите «Выбрать папку» и подтвердите доступ.";
      return;
    }

    const fileHandle = await handle.getFileHandle("vk2yt-bridge.log", { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(queue.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
    await writable.close();

    const exportedIds = new Set(queue.map((entry) => entry.id));
    const latest = await getQueue();
    const remaining = latest.filter((entry) => !exportedIds.has(entry.id));
    await chrome.storage.local.set({ [LOG_KEY]: remaining });

    await chrome.runtime.sendMessage({
      type: "VK2YT_LOG",
      event: "log_export_completed",
      details: { folderName: handle.name, exportedCount: queue.length, remainingCount: remaining.length },
      level: "INFO"
    }).catch(() => {});

    resultEl.textContent = "Готово! Сохранено событий: " + queue.length + ". Файл vk2yt-bridge.log находится в папке «" + handle.name + "».";
    await refreshQueueInfo();
  } catch (error) {
    resultEl.textContent = "Не удалось сохранить логи: " + (error?.message || String(error)) + ". Код: " + (error?.name || "unknown");
  } finally {
    saveButton.disabled = false;
    chooseButton.disabled = false;
  }
});

refreshQueueInfo().catch((error) => {
  queueInfoEl.textContent = "Не удалось прочитать журнал: " + (error?.message || String(error));
});
