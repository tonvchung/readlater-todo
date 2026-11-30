// 稍后看-待办：后台服务、右键收藏、视频状态与角标
importScripts("storage.js");

const t = (key, subs) => chrome.i18n.getMessage(key, subs);

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.commands.onCommand.addListener(command => {
  if (command !== "open-sidepanel") return;
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    if (tabs?.[0]) chrome.sidePanel.open({ tabId: tabs[0].id }).catch(() => {});
  });
});

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "save-page", title: t("menuSavePage"), contexts: ["page"] });
    chrome.contextMenus.create({ id: "save-selection", title: t("menuSaveSelection"), contexts: ["selection"] });
    chrome.contextMenus.create({ id: "save-video", title: t("menuSaveVideo"), contexts: ["page", "video"], visible: false });
    chrome.contextMenus.create({ id: "open-settings", title: t("menuSettings"), contexts: ["action"] });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  createMenus();
  DataStore.migrate().then(updateBadge).catch(error => console.error("[ReadLater] Migration failed", error));
});
chrome.runtime.onStartup.addListener(() => updateBadge());

async function autoTag(name) {
  // 内置标签由条目类型决定，永远可用；自定义标签可单独管理。
  return [name];
}

async function notifyError(message) {
  try {
    await chrome.notifications.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: t("appName"),
      message
    });
  } catch (error) {
    console.error("[ReadLater] Notification failed", error);
  }
}

async function addItem(item) {
  try {
    await DataStore.update(data => { data.items.unshift(item); });
    await updateBadge();
    return { ok: true, omittedText: false };
  } catch (error) {
    console.error("[ReadLater] Save failed", error);
    if (item.text && DataStore.isQuotaError(error)) {
      try {
        const compact = Object.assign({}, item);
        delete compact.text;
        await DataStore.update(data => { data.items.unshift(compact); });
        await updateBadge();
        await notifyError(t("notifySavedNoText"));
        return { ok: true, omittedText: true };
      } catch (retryError) {
        console.error("[ReadLater] Compact save failed", retryError);
      }
    }
    await notifyError(DataStore.isQuotaError(error) ? t("notifyQuotaFull") : t("notifySaveFailed"));
    return { ok: false, omittedText: false };
  }
}

async function updateBadge() {
  try {
    const { items } = await DataStore.read();
    const undone = items.filter(item => !item.done).length;
    await chrome.action.setBadgeBackgroundColor({ color: "#6ebea0" });
    await chrome.action.setBadgeText({ text: undone > 0 ? String(Math.min(undone, 9999)) : "" });
  } catch (error) {
    // 云端分块尚未全部到达时保留旧角标，不清空或覆盖数据。
    console.warn("[ReadLater] Badge update deferred", error);
  }
}

const videoTabs = new Map();
function syncVideoMenu(tabId) {
  const show = videoTabs.get(tabId) === true;
  try {
    const result = chrome.contextMenus.update("save-video", { visible: show });
    if (result?.catch) result.catch(() => {});
  } catch (_) { /* 菜单尚未创建时忽略 */ }
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.action === "VIDEO_STATE" && sender.tab && Number.isInteger(sender.tab.id)) {
    videoTabs.set(sender.tab.id, !!msg.hasVideo);
    syncVideoMenu(sender.tab.id);
  }
});
chrome.tabs.onActivated.addListener(({ tabId }) => syncVideoMenu(tabId));
chrome.tabs.onRemoved.addListener(tabId => videoTabs.delete(tabId));

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab) return;
  if (info.menuItemId === "open-settings") {
    chrome.runtime.openOptionsPage();
    return;
  }

  if (info.menuItemId === "save-page") {
    const result = await addItem({
      type: "page", title: tab.title || t("untitledPage"), url: tab.url,
      tags: await autoTag(t("tagPage")), done: false, createdAt: Date.now()
    });
    if (result.ok) notify(t("notifySavedPage"));
    return;
  }

  if (info.menuItemId === "save-selection") {
    const result = await addItem({
      type: "selection", title: tab.title || t("untitledPage"), url: tab.url,
      text: (info.selectionText || "").slice(0, 4000),
      tags: await autoTag(t("tagClip")), done: false, createdAt: Date.now()
    });
    if (result.ok) notify(t("notifySavedSelection"));
    return;
  }

  if (info.menuItemId === "save-video") {
    try {
      const resp = await chrome.tabs.sendMessage(tab.id, { action: "GET_VIDEO_STATE" });
      if (resp?.hasVideo) {
        const result = await addItem({
          type: "video", title: tab.title || t("untitledVideo"), url: tab.url,
          videoTime: resp.currentTime || 0, duration: resp.duration || 0,
          tags: await autoTag(t("tagVideo")), done: false, createdAt: Date.now()
        });
        if (result.ok) notify(t("notifyVideoAt", formatTime(resp.currentTime || 0)));
      } else {
        const result = await savePageFallback(tab);
        if (result.ok) notify(t("notifyNoVideo"));
      }
    } catch (_) {
      const result = await savePageFallback(tab);
      if (result.ok) notify(t("notifyFallback"));
    }
  }
});

async function savePageFallback(tab) {
  return addItem({
    type: "page", title: tab.title || t("untitledPage"), url: tab.url,
    tags: await autoTag(t("tagPage")), done: false, createdAt: Date.now()
  });
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}

function notify(message) {
  console.log("[ReadLater]", message);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (changes.settings || changes.items || changes[DataStore.META_KEY]) updateBadge();
});
updateBadge();
