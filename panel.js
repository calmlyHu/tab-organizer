// panel.js — 侧边栏主逻辑

// — 全局状态 —————————————————————————————————————————

const state = {
  windows: [],                 // chrome.windows.Window[], 每个附带 .tabs
  activeWindowId: null,        // 当前选中展示的窗口 ID (null = 全部)
  currentWindowId: null,
  overrides: {},               // normalizedUrl → categoryId
  stats: {},                   // normalizedUrl → { visits, lastVisit }
  sortBy: "default",           // "default" | "visits" | "idle"
};

// — 初始化 —————————————————————————————————————————

// popup 模式时由 URL 参数注入，侧边栏模式为 null
const _urlParams = new URLSearchParams(location.search);
const _isPopupMode = _urlParams.has("windowId");

// storage.session key, 用于跨模式切换时传递已加载的状态
const STATE_HANDOFF_KEY = "panelStateHandoff";

async function init() {
  // 尽早注册消息监听，确保初始化过程中也不会漏掉 tab 事件
  bindMessageListener();

  // 立即并发发起 storage 读取，不等窗口 ID
  const overridesP = getOverrides();
  const customCatsP = getCustomCategories();
  const disabledP = getDisabledBuiltins();

  // loadHandoff 与 tabs.query(active) 并行
  let focusedWindowId, handoff;
  if (_isPopupMode) {
    handoff = await loadHandoff();
    focusedWindowId = Number(_urlParams.get("windowId")) || null;
  } else {
    const [h, activeTabs] = await Promise.all([
      loadHandoff(),
      chrome.tabs.query({ active: true, lastFocusedWindow: true }),
    ]);
    handoff = h;
    focusedWindowId = activeTabs[0]?.windowId ?? null;
  }

  if (handoff && handoff.currentWindowId === focusedWindowId) {
    Object.assign(state, handoff);
    const [customs, disabled] = await Promise.all([customCatsP, disabledP]);
    setDisabledBuiltins(disabled);
    setCustomRules(customs);
  } else {
    // tabs.query(windowId) 与 storage 读取并行
    const [overrides, customCategories, disabledBuiltins, currentTabs] = await Promise.all([
      overridesP,
      customCatsP,
      disabledP,
      focusedWindowId ? chrome.tabs.query({ windowId: focusedWindowId }) : Promise.resolve([]),
    ]);

    setDisabledBuiltins(disabledBuiltins);
    setCustomRules(customCategories);

    state.currentWindowId = focusedWindowId;
    state.activeWindowId = focusedWindowId;
    state.overrides = overrides;
    state.stats = {};
    state.windows = focusedWindowId
      ? [{ id: focusedWindowId, type: "normal", tabs: currentTabs }]
      : [];

    // 第二阶段：后台补全所有窗口
    chrome.windows.getAll({ populate: true }, (allWindows) => {
      state.windows = allWindows.filter((w) => w.type === "normal");
      renderWindowTabs();
    });

    // 统计数据延迟加载：不阻塞首屏，加载完后补充角标
    getTabStats().then((stats) => {
      state.stats = stats;
      renderBoard();
    });
  }

  renderWindowTabs();
  renderBoard();
  bindSearch();
  bindCloseDupes();
  bindSort();
  bindRefresh();
  bindModeSwitch();
}

// — 接收来自 service worker 的 tab 事件通知 ——————————

function bindMessageListener() {
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;

    switch (msg.type) {
      case "TAB_CREATED": {
        const tab = msg.tab;
        if (!tab || !tab.id) return;
        const win = state.windows.find((w) => w.id === tab.windowId);
        if (win) {
          // 避免重复添加（service worker 转发的消息可能与直接事件重复）
          if (!win.tabs.some((t) => t.id === tab.id)) {
            win.tabs.push(tab);
          }
        } else {
          state.windows.push({ id: tab.windowId, type: "normal", tabs: [tab] });
        }
        break;
      }
      case "TAB_REMOVED": {
        const { tabId, windowId, isWindowClosing } = msg;
        if (isWindowClosing) {
          state.windows = state.windows.filter((w) => w.id !== windowId);
        } else {
          for (const win of state.windows) {
            const idx = win.tabs.findIndex((t) => t.id === tabId);
            if (idx !== -1) {
              win.tabs.splice(idx, 1);
              break;
            }
          }
        }
        break;
      }
      case "TAB_UPDATED": {
        const { tabId, changeInfo, tab } = msg;
        for (const win of state.windows) {
          const idx = win.tabs.findIndex((t) => t.id === tabId);
          if (idx !== -1) {
            // 只合并 changeInfo 中实际存在的字段，避免 undefined 覆盖已有数据
            for (const key of Object.keys(changeInfo)) {
              if (changeInfo[key] !== undefined) {
                win.tabs[idx][key] = changeInfo[key];
              }
            }
            // url / title / favIconUrl 优先用完整 tab 对象中的值
            if (tab) {
              if (tab.url !== undefined) win.tabs[idx].url = tab.url;
              if (tab.title !== undefined) win.tabs[idx].title = tab.title;
              if (tab.favIconUrl !== undefined) win.tabs[idx].favIconUrl = tab.favIconUrl;
            }
            // 导航完成后更新当前窗口标记
            if (changeInfo.status === "complete" && tab && tab.active) {
              if (tab.windowId && tab.windowId !== state.currentWindowId) {
                state.currentWindowId = tab.windowId;
              }
            }
            break;
          }
        }
        break;
      }
      case "TAB_ACTIVATED": {
        const { tabId, windowId } = msg;
        if (windowId !== state.currentWindowId) {
          state.currentWindowId = windowId;
          renderWindowTabs();
        }
        // 取完整 tab 信息以更新 favIconUrl 等字段
        chrome.tabs.get(tabId).then((tab) => {
          for (const win of state.windows) {
            const idx = win.tabs.findIndex((t) => t.id === tabId);
            if (idx !== -1) {
              Object.assign(win.tabs[idx], tab);
              break;
            }
          }
          renderBoard();
        }).catch(() => {});
        return; // renderBoard 在 then 回调中调用，此处不执行末尾的 render
      }
      case "WINDOW_REMOVED": {
        state.windows = state.windows.filter((w) => w.id !== msg.windowId);
        // 如果当前选中的窗口被关闭，回退到"全部"
        if (state.activeWindowId === msg.windowId) {
          state.activeWindowId = null;
        }
        if (state.currentWindowId === msg.windowId) {
          state.currentWindowId = state.windows[0]?.id ?? null;
        }
        break;
      }
      default:
        return; // 不认识的 type，不刷新 UI
    }

    renderWindowTabs();
    renderBoard();
  });
}

async function loadHandoff() {
  try {
    const r = await chrome.storage.session.get(STATE_HANDOFF_KEY);
    const data = r[STATE_HANDOFF_KEY];
    if (data) {
      // 只用一次，立即清除
      chrome.storage.session.remove(STATE_HANDOFF_KEY);
      return data;
    }
  } catch {}
  return null;
}

async function saveHandoff() {
  try {
    await chrome.storage.session.set({
      [STATE_HANDOFF_KEY]: {
        windows: state.windows,
        activeWindowId: state.activeWindowId,
        currentWindowId: state.currentWindowId,
        overrides: state.overrides,
        stats: state.stats,
        sortBy: state.sortBy,
      },
    });
  } catch {}
}

// — 刷新 ————————————————————————————————————————————

function bindRefresh() {
  document.getElementById("btn-refresh").addEventListener("click", async () => {
    try {
      // 并行拉取所有数据
      const [allWindows, overrides, customs, disabled, stats] = await Promise.all([
        chrome.windows.getAll({ populate: true }),
        getOverrides(),
        getCustomCategories(),
        getDisabledBuiltins(),
        getTabStats(),
      ]);

      setDisabledBuiltins(disabled);
      setCustomRules(customs);
      state.overrides = overrides;
      state.stats = stats;
      state.windows = allWindows.filter((w) => w.type === "normal");

      // 如果当前窗口已被关闭，回退
      if (state.currentWindowId && !state.windows.find((w) => w.id === state.currentWindowId)) {
        state.currentWindowId = state.windows[0]?.id ?? null;
      }
      if (state.activeWindowId && !state.windows.find((w) => w.id === state.activeWindowId)) {
        state.activeWindowId = null;
      }

      renderWindowTabs();
      renderBoard();
    } catch {
      // 静默失败，不清空已有数据
    }
  });
}

// — 模式切换 —————————————————————————————————————————

function bindModeSwitch() {
  const btn = document.getElementById("btn-mode-switch");
  btn.style.display = "";
  btn.textContent = _isPopupMode ? "↪" : "▣";
  btn.title = _isPopupMode ? "切换到侧边栏模式" : "切换到弹窗模式";

  btn.addEventListener("click", async () => {
    await saveHandoff(); // 先保存当前数据给新页面用
    if (_isPopupMode) {
      // popup → 侧边栏
      chrome.runtime.sendMessage({ type: "SWITCH_MODE", mode: "sidepanel" });
      chrome.sidePanel.open({ windowId: state.currentWindowId });
      window.close();
    } else {
      // 侧边栏 → popup
      chrome.runtime.sendMessage({ type: "SWITCH_MODE", mode: "popup", windowId: state.currentWindowId });
    }
  });
}

// — 窗口切换栏 —————————————————————————————————————

function renderWindowTabs() {
  const container = document.getElementById("window-tabs");
  container.innerHTML = "";

  // "全部" 选项
  container.appendChild(buildWindowTab(null, "全部", allTabs().length));

  state.windows.forEach((win, idx) => {
    const isCurrent = win.id === state.currentWindowId;
    const label = `窗口 ${idx + 1}${isCurrent ? " (当前)" : ""}`;
    container.appendChild(buildWindowTab(win.id, label, win.tabs.length));
  });
}

function buildWindowTab(windowId, label, count) {
  const btn = document.createElement("button");
  btn.className = "window-tab" + (state.activeWindowId === windowId ? " active" : "");
  btn.textContent = `${label} ${count}`;
  btn.addEventListener("click", () => {
    state.activeWindowId = windowId;
    // 更新 active 样式
    document.querySelectorAll(".window-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    renderBoard();
  });

  return btn;
}

// — Tab board ———————————————————————————————————————

function getActiveTabs() {
  if (state.activeWindowId === null) return allTabs();
  const win = state.windows.find((w) => w.id === state.activeWindowId);
  return win ? win.tabs : [];
}

function allTabs() {
  return state.windows.flatMap((w) => w.tabs);
}

function renderBoard() {
  const tabs = getActiveTabs();
  const groups = groupTabs(tabs, state.overrides);

  updateStats(tabs);
  updateCloseDupesBtn(tabs);

  const masonry = document.getElementById("masonry");
  masonry.innerHTML = "";

  const sorted = [...groups.values()].sort((a, b) => {
    if (a.category.id === "other") return 1;
    if (b.category.id === "other") return -1;
    const aDupes = a.tabs.filter((t) => t._isDuplicate).length;
    const bDupes = b.tabs.filter((t) => t._isDuplicate).length;
    if (bDupes !== aDupes) return bDupes - aDupes;
    return b.tabs.length - a.tabs.length;
  });

  for (const { category, tabs: groupedTabs } of sorted) {
    masonry.appendChild(buildGroupCard(category, sortTabsInGroup(groupedTabs)));
  }
}

function sortTabsInGroup(tabs) {
  if (state.sortBy === "default") return tabs;
  return [...tabs].sort((a, b) => {
    const sa = state.stats[normalizeUrlPublic(a.url)] ?? { visits: 0, lastVisit: 0 };
    const sb = state.stats[normalizeUrlPublic(b.url)] ?? { visits: 0, lastVisit: 0 };
    if (state.sortBy === "visits") return sb.visits - sa.visits;
    if (state.sortBy === "idle") return sa.lastVisit - sb.lastVisit; // 最久未访问排最前
    return 0;
  });
}

function buildGroupCard(category, tabs) {
  const card = document.createElement("div");
  card.className = "group-card";
  card.dataset.categoryId = category.id;

  card.innerHTML = `
    <div class="group-card-header">
      <span class="group-card-icon">${category.icon}</span>
      <span class="group-card-label">${escapeHtml(category.label)}</span>
      <span class="group-card-count">${tabs.length}</span>
      <span class="group-card-chevron">▾</span>
    </div>
    <div class="group-card-body"></div>
  `;

  card.querySelector(".group-card-header").addEventListener("click", () => {
    card.classList.toggle("collapsed");
  });

  // — 拖拽接收 —
  card.addEventListener("dragover", (e) => {
    e.preventDefault();
    card.classList.add("drag-over");
  });

  card.addEventListener("dragleave", (e) => {
    // 只在真正离开卡片时移除高亮 (忽略子元素触发的 leave)
    if (!card.contains(e.relatedTarget)) {
      card.classList.remove("drag-over");
    }
  });

  card.addEventListener("drop", async (e) => {
    e.preventDefault();
    card.classList.remove("drag-over");
    const normalizedUrl = e.dataTransfer.getData("text/plain");
    if (!normalizedUrl) return;
    if (category.id === "auto") {
      await clearOverride(normalizedUrl);
    } else {
      await setOverride(normalizedUrl, category.id);
    }

    state.overrides = await getOverrides();
    renderBoard();
  });

  const body = card.querySelector(".group-card-body");
  for (const tab of tabs) {
    body.appendChild(buildTabRow(tab, card));
  }

  return card;
}

function buildTabRow(tab, cardEl) {
  const row = document.createElement("div");
  row.className = "tab-row" + (tab._isDuplicate ? " duplicate" : "");
  row.dataset.tabId = tab.id;
  row.dataset.windowId = tab.windowId;
  row.dataset.title = (tab.title || "").toLowerCase();
  row.dataset.url = normalizeUrlPublic(tab.url).toLowerCase();

  const favicon = tab.favIconUrl
    ? `<img class="tab-row-favicon" src="${escapeAttr(tab.favIconUrl)}" onerror="this.style.display='none'" />`
    : `<span class="tab-row-favicon"></span>`;

  const showMoveBtn =
    state.activeWindowId === null && tab.windowId !== state.currentWindowId;

  // 手动调整过的 tab 显示小标记
  const overriddenMark = tab._isOverridden
    ? `<span class="override-badge" title="已手动分类">●</span>`
    : "";

  const urlKey = normalizeUrlPublic(tab.url);
  const stat = state.stats[urlKey];
  const statBadge = buildStatBadge(stat);

  row.draggable = true;
  row.innerHTML = `
    <span class="drag-handle" title="拖拽到其他分类">⋮</span>
    ${favicon}
    <span class="tab-row-title" title="${escapeAttr(tab.title || tab.url)}">${escapeHtml(tab.title || tab.url)}</span>
    ${tab._isDuplicate ? `<span class="dup-badge">重复</span>` : ""}
    ${overriddenMark}
    ${statBadge}
    ${showMoveBtn ? `<button class="tab-row-move" title="移到当前窗口">↵</button>` : ""}
    <button class="tab-row-close" title="关闭">×</button>
  `;

  // 拖拽开始：把 normalizedUrl 写入 dataTransfer
  row.addEventListener("dragstart", (e) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", normalizeUrlPublic(tab.url));
    row.classList.add("dragging");
  });

  row.addEventListener("dragend", () => {
    row.classList.remove("dragging");
  });

  row.addEventListener("click", (e) => {
    if (e.target.closest(".tab-row-close") || e.target.closest(".tab-row-move")) return;
    chrome.tabs.update(tab.id, { active: true });
    chrome.windows.update(tab.windowId, { focused: true });
  });

  if (showMoveBtn) {
    row.querySelector(".tab-row-move").addEventListener("click", async (e) => {
      e.stopPropagation();
      await chrome.tabs.move(tab.id, { windowId: state.currentWindowId, index: -1 });
      await refreshAllWindows();
    });
  }

  row.querySelector(".tab-row-close").addEventListener("click", async (e) => {
    e.stopPropagation();
    await chrome.tabs.remove(tab.id);
    for (const win of state.windows) {
      const idx = win.tabs.findIndex((t) => t.id === tab.id);
      if (idx !== -1) { win.tabs.splice(idx, 1); break; }
    }
    removeRowAndCleanup(row, cardEl);
    renderWindowTabs();
  });

  return row;
}

// — 搜索过滤 ———————————————————————————————————————

function bindSearch() {
  document.getElementById("search-input").addEventListener("input", (e) => {
    filterRows(e.target.value.trim().toLowerCase());
  });
}

function filterRows(query) {
  const cards = document.querySelectorAll(".group-card");
  for (const card of cards) {
    const rows = card.querySelectorAll(".tab-row");
    let visibleCount = 0;
    for (const row of rows) {
      const match = !query || row.dataset.title.includes(query) || row.dataset.url.includes(query);
      row.classList.toggle("hidden", !match);
      if (match) visibleCount++;
    }

    if (query) {
      card.classList.remove("collapsed");
      card.classList.toggle("hidden", visibleCount === 0);
    } else {
      card.classList.remove("hidden");
    }
    card.querySelector(".group-card-count").textContent = visibleCount;
  }
}

// — 一键关闭重复 ———————————————————————————————————

function bindCloseDupes() {
  document.getElementById("btn-close-dupes").addEventListener("click", async () => {
    const dupeRows = [...document.querySelectorAll(".tab-row.duplicate")];
    if (!dupeRows.length) return;

    const seen = new Set();
    const toClose = [];
    for (const row of dupeRows) {
      if (seen.has(row.dataset.url)) {
        toClose.push(row);
      } else {
        seen.add(row.dataset.url);
      }
    }

    for (const row of toClose) {
      await chrome.tabs.remove(Number(row.dataset.tabId));
      const card = row.closest(".group-card");
      // 同步本地状态
      const tabId = Number(row.dataset.tabId);
      for (const win of state.windows) {
        const idx = win.tabs.findIndex((t) => t.id === tabId);
        if (idx !== -1) { win.tabs.splice(idx, 1); break; }
      }
      removeRowAndCleanup(row, card);
    }
    renderWindowTabs();
  });
}

function updateCloseDupesBtn(tabs) {
  document.getElementById("btn-close-dupes").disabled = !tabs.some((t) => t._isDuplicate);
}

// — 工具函数 ———————————————————————————————————————

function removeRowAndCleanup(row, cardEl) {
  row.remove();
  const remaining = cardEl.querySelectorAll(".tab-row:not(.hidden)").length;
  cardEl.querySelector(".group-card-count").textContent = remaining;
  if (cardEl.querySelectorAll(".tab-row").length === 0) cardEl.remove();
  // 刷新重复状态
  const tabs = getActiveTabs();
  groupTabs(tabs);
  updateStats(tabs);
  updateCloseDupesBtn(tabs);
}

async function refreshAllWindows() {
  state.windows = (await chrome.windows.getAll({ populate: true }))
    .filter((w) => w.type === "normal");
  renderWindowTabs();
  renderBoard();
}

function updateStats(tabs) {
  const dupes = tabs.filter((t) => t._isDuplicate).length;
  document.getElementById("board-stats").textContent =
    `${tabs.length} 个标签页${dupes ? `, ${dupes} 个重复` : ""}`;
}

function buildStatBadge(stat) {
  if (!stat) return `<span class="stat-badge idle" title="从未访问">未访问</span>`;

  const idleDays = Math.floor((Date.now() - stat.lastVisit) / 86400000);
  if (idleDays >= 7) {
    return `<span class="stat-badge idle" title="${stat.visits} 次访问">${idleDays}天未访问</span>`;
  }
  if (stat.visits >= 5) {
    return `<span class="stat-badge hot" title="最近访问：${idleDays === 0 ? "今天" : idleDays + "天前"}">${stat.visits}次</span>`;
  }
  return ""; // 普通 tab 不显示角标，保持界面简洁
}

function bindSort() {
  document.querySelectorAll(".sort-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".sort-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.sortBy = btn.dataset.sort;
      renderBoard();
    });
  });
}

function normalizeUrlPublic(url = "") {
  try {
    const u = new URL(url);
    return (u.origin + u.pathname).replace(/\/$/, "");
  } catch {
    return url;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(str) {
  return String(str).replace(/"/g, "&quot;");
}

// — 会话区 —————————————————————————————————————————

async function initSessions() {
  document.getElementById("btn-save-session").addEventListener("click", async () => {
    const nameInput = document.getElementById("session-name-input");
    const tabs = await chrome.tabs.query({});
    await saveSession(nameInput.value, tabs);
    nameInput.value = "";
    await renderSessions();
  });

  document.getElementById("btn-export").addEventListener("click", async () => {
    const json = await exportData();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tab-organizer-${formatExportDate()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById("import-file-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    e.target.value = ""; // 允许重复导入同一文件
    try {
      const { sessionsAdded, overridesAdded } = await importData(text);
      // 同步 overrides 到内存
      state.overrides = await getOverrides();
      await renderSessions();
      showImportMsg(`导入成功：${sessionsAdded} 个会话，${overridesAdded} 条分类规则`, false);
    } catch (err) {
      showImportMsg(err.message, true);
    }
  });

  await renderSessions();
}

function showImportMsg(msg, isError) {
  const el = document.getElementById("import-msg");
  el.textContent = msg;
  el.className = "import-msg" + (isError ? " error" : " success");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.textContent = ""; el.className = "import-msg"; }, 4000);
}

function formatExportDate() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

async function renderSessions() {
  const sessions = await getSessions();
  const list = document.getElementById("session-list");
  list.innerHTML = "";

  if (!sessions.length) {
    list.innerHTML = `<div class="session-empty">暂无保存的会话</div>`;
    return;
  }

  for (const session of sessions) {
    list.appendChild(buildSessionCard(session));
  }
}

function buildSessionCard(session) {
  const card = document.createElement("div");
  card.className = "session-card";

  const date = new Date(session.createdAt);
  const dateStr = `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const previewText = session.tabs.map((t) => t.title || t.url).join(" · ");

  card.innerHTML = `
    <div class="session-card-header">
      <span class="session-card-name" title="${escapeAttr(session.name)}">${escapeHtml(session.name)}</span>
      <span class="session-card-meta">${dateStr} · ${session.tabs.length} 个</span>
    </div>
    <div class="session-tabs-preview">${escapeHtml(previewText)}</div>
    <button class="session-expand-btn">展开全部</button>
    <div class="session-card-actions">
      <button class="btn-session restore-cur">在此窗口恢复</button>
      <button class="btn-session restore-new">新窗口恢复</button>
      <button class="btn-session delete">删除</button>
    </div>
  `;

  const preview = card.querySelector(".session-tabs-preview");
  const expandBtn = card.querySelector(".session-expand-btn");
  expandBtn.addEventListener("click", () => {
    const expanded = preview.classList.toggle("expanded");
    expandBtn.textContent = expanded ? "收起" : "展开全部";
  });

  card.querySelector(".restore-cur").addEventListener("click", () => restoreSession(session.id, false));
  card.querySelector(".restore-new").addEventListener("click", () => restoreSession(session.id, true));
  card.querySelector(".delete").addEventListener("click", async () => {
    await deleteSession(session.id);
    await renderSessions();
  });

  return card;
}

// — 分类管理 ———————————————————————————————————————

let _editingCategoryId = null; // null = 新建, string = 编辑中的 id

async function initCategoryManager() {
  document.getElementById("btn-add-category").addEventListener("click", () => {
    openCategoryForm(null);
  });
  document.getElementById("btn-cat-cancel").addEventListener("click", closeCategoryForm);
  document.getElementById("btn-cat-save").addEventListener("click", saveCategoryForm);
  await renderCategoryList();
}

async function renderCategoryList() {
  const list = document.getElementById("category-list");
  list.innerHTML = "";

  const [customs, disabledIds] = await Promise.all([getCustomCategories(), getDisabledBuiltins()]);
  const disabledSet = new Set(disabledIds);
  const builtins = getBuiltinCategories();

  // 内置分类
  for (const cat of builtins) {
    list.appendChild(buildBuiltinCategoryRow(cat, disabledSet.has(cat.id)));
  }

  // 自定义分类
  for (const cat of customs) {
    list.appendChild(buildCategoryRow(cat));
  }
}

function buildBuiltinCategoryRow(cat, disabled) {
  const row = document.createElement("div");
  row.className = "category-row" + (disabled ? " category-row-disabled" : "");
  row.innerHTML = `
    <span class="category-row-icon">${escapeHtml(cat.icon)}</span>
    <span class="category-row-name">${escapeHtml(cat.label)}</span>
    <span class="category-row-tag">内置</span>
    ${disabled
      ? `<button class="category-row-btn restore" title="恢复">↩</button>`
      : `<button class="category-row-btn delete" title="删除">×</button>`
    }
  `;

  if (disabled) {
    row.querySelector(".restore").addEventListener("click", async () => {
      const ids = await getDisabledBuiltins();
      await setDisabledBuiltinsStorage(ids.filter((id) => id !== cat.id));
      await reloadCustomCategories();
    });
  } else {
    row.querySelector(".delete").addEventListener("click", async () => {
      const ids = await getDisabledBuiltins();
      await setDisabledBuiltinsStorage([...ids, cat.id]);
      await reloadCustomCategories();
    });
  }

  return row;
}

function buildCategoryRow(cat) {
  const row = document.createElement("div");
  row.className = "category-row";
  row.innerHTML = `
    <span class="category-row-icon">${escapeHtml(cat.icon || "📁")}</span>
    <span class="category-row-name">${escapeHtml(cat.label)}</span>
    <span class="category-row-patterns">${(cat.patterns ?? []).length} 条规则</span>
    <button class="category-row-btn edit" title="编辑">✎</button>
    <button class="category-row-btn delete" title="删除">×</button>
  `;

  row.querySelector(".edit").addEventListener("click", () => openCategoryForm(cat));
  row.querySelector(".delete").addEventListener("click", async () => {
    await deleteCustomCategory(cat.id);
    await reloadCustomCategories();
  });

  return row;
}

function openCategoryForm(cat) {
  _editingCategoryId = cat ? cat.id : null;
  document.getElementById("cat-icon").value = cat ? cat.icon : "";
  document.getElementById("cat-name").value = cat ? cat.label : "";
  document.getElementById("cat-patterns").value = cat ? (cat.patterns ?? []).join("\n") : "";
  document.getElementById("category-form").style.display = "";
  document.getElementById("cat-name").focus();
}

function closeCategoryForm() {
  _editingCategoryId = null;
  document.getElementById("category-form").style.display = "none";
}

async function saveCategoryForm() {
  const icon = document.getElementById("cat-icon").value.trim() || "📁";
  const label = document.getElementById("cat-name").value.trim();
  if (!label) {
    document.getElementById("cat-name").focus();
    return;
  }

  const patterns = document.getElementById("cat-patterns").value
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

  const category = {
    id: _editingCategoryId ?? `custom_${Date.now()}`,
    label,
    icon,
    patterns,
  };

  await saveCustomCategory(category);
  closeCategoryForm();
  await reloadCustomCategories();
}

async function reloadCustomCategories() {
  const [customs, disabled] = await Promise.all([getCustomCategories(), getDisabledBuiltins()]);
  setDisabledBuiltins(disabled);
  setCustomRules(customs);
  await renderCategoryList();
  renderBoard();
}

init();
initSessions();
initCategoryManager();
