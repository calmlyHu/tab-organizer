const MODE_KEY = "displayMode"; // "popup" | "sidepanel"

// 缓存在内存中，避免 onClicked 里 await 破坏用户手势上下文
let _mode = "sidepanel";

// service worker 启动时从 storage 加载；若无记录强制写入默认值
chrome.storage.local.get(MODE_KEY).then((r) => {
  _mode = r[MODE_KEY] ?? "sidepanel";
  if (!r[MODE_KEY]) chrome.storage.local.set({ [MODE_KEY]: "sidepanel" });
});

// 每个窗口最多保留一个 popup
const popupIds = new Map(); // openerWindowId -> popupWindowId

chrome.action.onClicked.addListener((tab) => {
  // 同步判断，不 await，保持用户手势上下文 (sidePanel.open 需要)
  if (_mode === "popup") {
    openPopup(tab.windowId);
  } else {
    chrome.sidePanel.open({ windowId: tab.windowId });
  }
});

async function openPopup(openerWindowId) {
  const existingId = popupIds.get(openerWindowId);
  if (existingId) {
    try {
      await chrome.windows.update(existingId, { focused: true });
      return;
    } catch {
      // popup 已被关闭，继续创建
    }
  }

  // 全屏时无法在同一 Space 创建独立窗口，改为在当前窗口内开新 tab
  try {
    const openerWin = await chrome.windows.get(openerWindowId);
    if (openerWin.state === "fullscreen") {
      chrome.tabs.create({ url: `src/panel/panel.html?windowId=${openerWindowId}`, windowId: openerWindowId });
      return;
    }
  } catch {}

  const popup = await chrome.windows.create({
    url: `src/panel/panel.html?windowId=${openerWindowId}`,
    type: "popup",
    state: "normal",
    width: 380,
    height: 680,
    focused: true,
  });
  popupIds.set(openerWindowId, popup.id);

  chrome.windows.onRemoved.addListener(function onRemoved(removedId) {
    if (removedId === popup.id) {
      popupIds.delete(openerWindowId);
      chrome.windows.onRemoved.removeListener(onRemoved);
    }
  });
}

// panel.js 发消息请求切换模式
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "SWITCH_MODE") {
    _mode = msg.mode;
    chrome.storage.local.set({ [MODE_KEY]: msg.mode });
    if (msg.mode === "popup" && msg.windowId) {
      openPopup(msg.windowId);
    }
  }
});

// —— Tab 事件转发到面板 ——————————————————————————————
// 侧边栏面板中 chrome.tabs.onCreated 等事件在部分 Chrome 版本不可靠，
// 由 service worker 统一监听并通过消息转发给面板。

function notifyPanel(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {
    // 面板未打开时忽略错误
  });
}

chrome.tabs.onCreated.addListener((tab) => {
  notifyPanel({ type: "TAB_CREATED", tab });
});

chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  notifyPanel({
    type: "TAB_REMOVED",
    tabId,
    windowId: removeInfo.windowId,
    isWindowClosing: removeInfo.isWindowClosing,
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  notifyPanel({ type: "TAB_UPDATED", tabId, changeInfo, tab });
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  notifyPanel({ type: "TAB_ACTIVATED", tabId, windowId });
});

chrome.windows.onRemoved.addListener((windowId) => {
  notifyPanel({ type: "WINDOW_REMOVED", windowId });
});

// —— Tab 访问统计 ————————————————————————————————————————

const STATS_KEY = "tabStats";

function normalizeUrl(url = "") {
  try {
    const u = new URL(url);
    return (u.origin + u.pathname).replace(/\/$/, "");
  } catch {
    return url;
  }
}

async function recordVisit(url) {
  if (!url || url.startsWith("chrome://") || url.startsWith("chrome-extension://")) return;
  const key = normalizeUrl(url);
  const result = await chrome.storage.local.get(STATS_KEY);
  const stats = result[STATS_KEY] ?? {};
  const entry = stats[key] ?? { visits: 0, lastVisit: 0 };
  stats[key] = { visits: entry.visits + 1, lastVisit: Date.now() };
  await chrome.storage.local.set({ [STATS_KEY]: stats });
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId);
  if (tab.url) recordVisit(tab.url);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.active && tab.url) {
    recordVisit(tab.url);
  }
});
