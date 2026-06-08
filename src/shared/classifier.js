const RULES = [
  {
    id: "google",
    label: "Google 工具",
    icon: "🔵",
    patterns: [/google\.com/, /docs\.google\.com/, /drive\.google\.com/, /mail\.google\.com/, /calendar\.google\.com/],
  },
  {
    id: "dev",
    label: "开发",
    icon: "💻",
    patterns: [/github\.com/, /gitlab\.com/, /stackoverflow\.com/, /developer\./, /localhost/, /127\.0\.0\.1/, /docs\./],
  },
  {
    id: "social",
    label: "社交",
    icon: "💬",
    patterns: [/twitter\.com/, /x\.com/, /facebook\.com/, /linkedin\.com/, /reddit\.com/, /slack\.com/, /discord\.com/, /weibo\.com/, /wechat\.com/, /zhihu\.com/],
  },
  {
    id: "video",
    label: "视频",
    icon: "🎬",
    patterns: [/youtube\.com/, /bilibili\.com/, /netflix\.com/, /twitch\.tv/, /youku\.com/],
  },
  {
    id: "news",
    label: "资讯",
    icon: "📰",
    patterns: [/news\./, /medium\.com/, /hacker-news\.firebaseapp\.com/, /ycombinator\.com/, /36kr\.com/, /sspai\.com/],
  },
  {
    id: "shopping",
    label: "购物",
    icon: "🛒",
    patterns: [/amazon\.com/, /taobao\.com/, /jd\.com/, /tmall\.com/, /shopify\.com/],
  },
];

// "未分类"替代原来的"其他"，始终排最后且不可删除
const FALLBACK_CATEGORY = { id: "unclassified", label: "未分类", icon: "📁" };

let _customRules = [];
let _disabledBuiltinIds = new Set(); // 被用户删除的内置分类 id

function setCustomRules(customCategories) {
  _customRules = customCategories.map((c) => ({
    ...c,
    patterns: (c.patterns ?? []).flatMap((p) => {
      try { return [new RegExp(p, "i")]; } catch { return []; }
    }),
  }));
}

function setDisabledBuiltins(ids = []) {
  _disabledBuiltinIds = new Set(ids);
}

function groupTabs(tabs, overrides = {}) {
  const urlCount = new Map();
  for (const tab of tabs) {
    const key = normalizeUrl(tab.url);
    urlCount.set(key, (urlCount.get(key) || 0) + 1);
  }

  const groups = new Map();
  for (const tab of tabs) {
    const key = normalizeUrl(tab.url);
    const overrideCategoryId = overrides[key];
    const category = overrideCategoryId
      ? (getAllCategories().find((c) => c.id === overrideCategoryId) ?? classifyTab(tab))
      : classifyTab(tab);

    tab._isOverridden = !!overrideCategoryId;

    if (!groups.has(category.id)) {
      groups.set(category.id, { category, tabs: [] });
    }
    tab._isDuplicate = urlCount.get(key) > 1;
    groups.get(category.id).tabs.push(tab);
  }
  return groups;
}

/** 返回所有启用的分类：用户自定义（优先）+ 未被禁用的内置 + 兜底未分类 */
function getAllCategories() {
  const activeBuiltins = RULES.filter((r) => !_disabledBuiltinIds.has(r.id));
  return [..._customRules, ...activeBuiltins, FALLBACK_CATEGORY];
}

/** 返回所有内置分类（不含 FALLBACK），供分类管理界面展示 */
function getBuiltinCategories() {
  return RULES;
}

function classifyTab(tab) {
  const url = tab.url || "";
  for (const rule of _customRules) {
    if (rule.patterns.some((p) => p.test(url))) {
      return { id: rule.id, label: rule.label, icon: rule.icon };
    }
  }
  for (const rule of RULES) {
    if (!_disabledBuiltinIds.has(rule.id) && rule.patterns.some((p) => p.test(url))) {
      return { id: rule.id, label: rule.label, icon: rule.icon };
    }
  }
  return FALLBACK_CATEGORY;
}

function normalizeUrl(url = "") {
  try {
    const u = new URL(url);
    return (u.origin + u.pathname).replace(/\/$/, "");
  } catch {
    return url;
  }
}
