const resultEl = document.getElementById("result");
const chooseButton = document.getElementById("choose-folder");

const DB_NAME = "vk2yt-bridge-settings";
const DB_STORE = "settings";
const DB_KEY = "logDirectory";

function openSettingsDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DB_STORE)) {
        request.result.createObjectStore(DB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Не удалось открыть IndexedDB."));
  });
}

async function saveDirectoryHandle(handle) {
  const db = await openSettingsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).put(handle, DB_KEY);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Не удалось сохранить выбранную папку.")); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Сохранение папки отменено.")); };
  });
}

async function notifyExtension(handle) {
  try {
    await chrome.runtime.sendMessage({
      type: "VK2YT_LOG",
      event: "log_folder_selected",
      details: { folderName: handle.name },
      level: "INFO"
    });
  } catch (_) {
    // The folder handle is already saved; queued logs will flush when popup opens.
  }
}

chooseButton.addEventListener("click", async () => {
  if (!window.showDirectoryPicker) {
    resultEl.textContent = "Этот браузер не поддерживает выбор папки через File System Access API. Используйте актуальную версию Chrome.";
    return;
  }

  chooseButton.disabled = true;
  resultEl.textContent = "Ожидаю выбор папки…";
  try {
    const handle = await window.showDirectoryPicker({ id: "vk2yt-log-folder", mode: "readwrite" });
    resultEl.textContent = "Папка выбрана: " + handle.name + ". Проверяю разрешение на запись…";

    let permission = await handle.queryPermission({ mode: "readwrite" });
    if (permission !== "granted") {
      permission = await handle.requestPermission({ mode: "readwrite" });
    }
    if (permission !== "granted") {
      await saveDirectoryHandle(handle);
      resultEl.textContent = "Папка сохранена, но браузер не выдал разрешение на запись. Нажмите «Выбрать папку» и подтвердите доступ ещё раз.";
      return;
    }

    await saveDirectoryHandle(handle);
    await notifyExtension(handle);
    resultEl.textContent = "Готово! Папка «" + handle.name + "» сохранена. Теперь можно закрыть эту вкладку и открыть расширение — журнал будет записываться в vk2yt-bridge.log.";
  } catch (error) {
    if (error?.name === "AbortError") {
      resultEl.textContent = "Выбор папки отменён. Ничего не изменено.";
    } else {
      resultEl.textContent = "Ошибка выбора/сохранения папки: " + (error?.message || String(error)) + ". Код: " + (error?.name || "unknown");
    }
  } finally {
    chooseButton.disabled = false;
  }
});
