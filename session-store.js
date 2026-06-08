/**
 * session-store.js — 会话持久化
 *
 * 数据结构 (存在 chrome.storage.local key="sessions") :
 *   Session[] where Session = { id, name, createdAt, tabs: TabSnapshot[] }
 *   TabSnapshot = { url, title, favIconUrl }
 */

const STORAGE_KEY = "sessions";

async function getSessions() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return result[STORAGE_KEY] ?? [];
}

async function saveSession(name, tabs) {
  const sessions = await getSessions();
  const session = {
    id: Date.now().toString(),
    name: name.trim() || formatDate(new Date()),
    createdAt: Date.now(),
    tabs: tabs.map(({ url, title, favIconUrl }) => ({ url, title, favIconUrl })),
  };
  sessions.unshift(session); // 最新的排最前
  await chrome.storage.local.set({ [STORAGE_KEY]: sessions });
  return session;
}

async function deleteSession(id) {
  const sessions = await getSessions();
  await chrome.storage.local.set({
    [STORAGE_KEY]: sessions.filter((s) => s.id !== id),
  });
}

async function restoreSession(id, openInNewWindow = false) {
  const sessions = await getSessions();
  const session = sessions.find((s) => s.id === id);
  if (!session) return;

  const urls = session.tabs.map((t) => t.url).filter(Boolean);
  if (openInNewWindow) {
    chrome.windows.create({ url: urls });
  } else {
    // 在当前窗口批量打开
    for (const url of urls) {
      chrome.tabs.create({ url, active: false });
    }
  }
}

function formatDate(date) {
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/**
 * 手动分类 override 存取
 * 数据结构: { [normalizedUrl: string]: categoryId: string }
 */
const OVERRIDES_KEY = "categoryOverrides";

async function getOverrides() {
  const result = await chrome.storage.local.get(OVERRIDES_KEY);
  return result[OVERRIDES_KEY] ?? {};
}

async function setOverride(normalizedUrl, categoryId) {
  const overrides = await getOverrides();
  overrides[normalizedUrl] = categoryId;
  await chrome.storage.local.set({ [OVERRIDES_KEY]: overrides });
}

async function clearOverride(normalizedUrl) {
  const overrides = await getOverrides();
  delete overrides[normalizedUrl];
  await chrome.storage.local.set({ [OVERRIDES_KEY]: overrides });
}

/**
 * 用户自定义分类存取
 * 数据结构: CustomCategory[] 存于 key="customCategories"
 *   CustomCategory = { id, label, icon, patterns: string[] }
 *   patterns 是字符串（用户输入），运行时转为 RegExp
 */
const CUSTOM_CATEGORIES_KEY = "customCategories";

async function getCustomCategories() {
  const result = await chrome.storage.local.get(CUSTOM_CATEGORIES_KEY);
  return result[CUSTOM_CATEGORIES_KEY] ?? [];
}

async function saveCustomCategory(category) {
  const list = await getCustomCategories();
  const idx = list.findIndex((c) => c.id === category.id);
  if (idx >= 0) {
    list[idx] = category; // 更新
  } else {
    list.push(category); // 新增
  }
  await chrome.storage.local.set({ [CUSTOM_CATEGORIES_KEY]: list });
}

async function deleteCustomCategory(id) {
  const list = await getCustomCategories();
  await chrome.storage.local.set({
    [CUSTOM_CATEGORIES_KEY]: list.filter((c) => c.id !== id),
  });
}

/**
 * 禁用的内置分类 id 存取 (被用户"删除"的内置分类)
 */
const DISABLED_BUILTINS_KEY = "disabledBuiltins";

async function getDisabledBuiltins() {
  const r = await chrome.storage.local.get(DISABLED_BUILTINS_KEY);
  return r[DISABLED_BUILTINS_KEY] ?? [];
}

async function setDisabledBuiltinsStorage(ids) {
  await chrome.storage.local.set({ [DISABLED_BUILTINS_KEY]: ids });
}

/**
 * 导出 — 返回包含所有数据的 JSON 字符串
 */
async function exportData() {
  const [sessions, overrides, customCategories, disabledBuiltins] = await Promise.all([
    getSessions(), getOverrides(), getCustomCategories(), getDisabledBuiltins(),
  ]);
  const payload = {
    version: 1,
    exportedAt: Date.now(),
    sessions,
    categoryOverrides: overrides,
    customCategories,
    disabledBuiltins,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * 导入 — 解析 JSON 并与现有数据合并 (按 session.id 去重, override 直接覆盖)
 * @param {string} jsonText
 * @returns {{ sessionsAdded: number, overridesAdded: number }}
 */
/**
 * Tab 访问统计读取 (写入在 background.js 中完成)
 * @returns {Record<string, { visits: number, lastVisit: number }>}
 */
async function getTabStats() {
  const result = await chrome.storage.local.get("tabStats");
  return result["tabStats"] ?? {};
}

async function importData(jsonText) {
  let payload;
  try {
    payload = JSON.parse(jsonText);
  } catch {
    throw new Error("文件格式错误：不是有效的 JSON");
  }

  if (payload.version !== 1 || !Array.isArray(payload.sessions)) {
    throw new Error("文件格式错误：不是 Tab Organizer 导出文件");
  }

  const [existingSessions, existingOverrides, existingCustom] = await Promise.all([
    getSessions(), getOverrides(), getCustomCategories(),
  ]);

  const existingIds = new Set(existingSessions.map((s) => s.id));
  const newSessions = (payload.sessions ?? []).filter((s) => s.id && !existingIds.has(s.id));
  const mergedSessions = [...newSessions, ...existingSessions];

  const incomingOverrides = payload.categoryOverrides ?? {};
  const mergedOverrides = { ...existingOverrides, ...incomingOverrides };

  // 自定义分类：按 id 去重，已有的保留，新增的追加
  const existingCustomIds = new Set(existingCustom.map((c) => c.id));
  const newCustom = (payload.customCategories ?? []).filter((c) => c.id && !existingCustomIds.has(c.id));
  const mergedCustom = [...existingCustom, ...newCustom];

  const existingDisabled = await getDisabledBuiltins();
  const mergedDisabled = [...new Set([...existingDisabled, ...(payload.disabledBuiltins ?? [])])];

  await Promise.all([
    chrome.storage.local.set({ [STORAGE_KEY]: mergedSessions }),
    chrome.storage.local.set({ [OVERRIDES_KEY]: mergedOverrides }),
    chrome.storage.local.set({ [CUSTOM_CATEGORIES_KEY]: mergedCustom }),
    chrome.storage.local.set({ [DISABLED_BUILTINS_KEY]: mergedDisabled }),
  ]);

  return {
    sessionsAdded: newSessions.length,
    overridesAdded: Object.keys(incomingOverrides).length,
    categoriesAdded: newCustom.length,
  };
}
