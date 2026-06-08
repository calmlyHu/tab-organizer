const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadClassifier() {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "shared", "classifier.js"), "utf8");
  const context = { URL };
  vm.runInNewContext(
    `${source}
globalThis.__exports = {
  classifyTab,
  getAllCategories,
  getBuiltinCategories,
  groupTabs,
  normalizeUrl,
  setCustomRules,
  setDisabledBuiltins,
};`,
    context
  );
  return context.__exports;
}

test("normalizeUrl keeps origin and path, strips query/hash, and trims trailing slash", () => {
  const { normalizeUrl } = loadClassifier();

  assert.equal(normalizeUrl("https://Example.com:443/path/?utm_source=news&x=1#section"), "https://example.com/path");
  assert.equal(normalizeUrl("http://example.com:80/path/?fbclid=abc"), "http://example.com/path");
});

test("classifyTab maps common domains to enabled builtin categories", () => {
  const { classifyTab } = loadClassifier();

  assert.equal(classifyTab({ url: "https://mail.google.com/mail/u/0" }).id, "google");
  assert.equal(classifyTab({ url: "https://github.com/org/repo" }).id, "dev");
  assert.equal(classifyTab({ url: "https://youtube.com/watch?v=1" }).id, "video");
});

test("disabled builtin categories fall through to unclassified", () => {
  const { classifyTab, setDisabledBuiltins } = loadClassifier();

  setDisabledBuiltins(["google"]);
  assert.equal(classifyTab({ url: "https://mail.google.com/mail/u/0" }).id, "unclassified");
});

test("custom categories are prioritized before builtins", () => {
  const { classifyTab, setCustomRules } = loadClassifier();

  setCustomRules([
    { id: "work-mail", label: "Work Mail", icon: "M", patterns: ["mail\\.google\\.com"] },
  ]);
  assert.equal(classifyTab({ url: "https://mail.google.com/mail/u/0" }).id, "work-mail");
});

test("groupTabs marks duplicates and applies manual overrides", () => {
  const { groupTabs, normalizeUrl, setCustomRules } = loadClassifier();
  setCustomRules([
    { id: "custom-docs", label: "Custom Docs", icon: "D", patterns: ["docs\\.example\\.com"] },
  ]);

  const tabs = [
    { id: 1, url: "https://github.com/org/repo?utm_source=x#top" },
    { id: 2, url: "https://github.com/org/repo/" },
    { id: 3, url: "https://docs.example.com/readme" },
  ];
  const groups = groupTabs(tabs, {
    [normalizeUrl(tabs[0].url)]: "custom-docs",
  });

  assert.equal(groups.get("custom-docs").tabs.length, 3);
  assert.equal(groups.get("custom-docs").tabs[0]._isOverridden, true);
  assert.equal(groups.get("custom-docs").tabs[0]._isDuplicate, true);
  assert.equal(groups.get("custom-docs").tabs[1]._isDuplicate, true);
  assert.equal(groups.get("custom-docs").tabs[2]._isDuplicate, false);
});

test("getBuiltinCategories returns builtins without the fallback category", () => {
  const { getAllCategories, getBuiltinCategories } = loadClassifier();

  assert.ok(getBuiltinCategories().some((category) => category.id === "google"));
  assert.ok(getAllCategories().some((category) => category.id === "unclassified"));
  assert.equal(getBuiltinCategories().some((category) => category.id === "unclassified"), false);
});
