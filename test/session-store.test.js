const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createMemoryArea(initial = {}) {
  const data = { ...initial };
  return {
    async get(keys) {
      if (Array.isArray(keys)) {
        return Object.fromEntries(keys.map((key) => [key, data[key]]));
      }
      if (typeof keys === "string") {
        return { [keys]: data[keys] };
      }
      return { ...data };
    },
    async set(values) {
      Object.assign(data, values);
    },
    dump() {
      return { ...data };
    },
  };
}

function loadSessionStore(area = createMemoryArea()) {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "shared", "session-store.js"), "utf8");
  const createdTabs = [];
  const createdWindows = [];
  const context = {
    chrome: {
      storage: { local: area },
      tabs: {
        create(args) {
          createdTabs.push(args);
        },
      },
      windows: {
        create(args) {
          createdWindows.push(args);
        },
      },
    },
    Date,
    Error,
    JSON,
    Promise,
    Set,
    String,
  };
  vm.runInNewContext(
    `${source}
globalThis.__exports = {
  clearOverride,
  deleteCustomCategory,
  deleteSession,
  exportData,
  getCustomCategories,
  getDisabledBuiltins,
  getOverrides,
  getSessions,
  getTabStats,
  importData,
  restoreSession,
  saveCustomCategory,
  saveSession,
  setDisabledBuiltinsStorage,
  setOverride,
};`,
    context
  );
  return { ...context.__exports, area, createdTabs, createdWindows };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("storage helpers load defaults when storage is empty", async () => {
  const store = loadSessionStore();

  assert.deepEqual(plain(await store.getSessions()), []);
  assert.deepEqual(plain(await store.getOverrides()), {});
  assert.deepEqual(plain(await store.getCustomCategories()), []);
  assert.deepEqual(plain(await store.getDisabledBuiltins()), []);
  assert.deepEqual(plain(await store.getTabStats()), {});
});

test("saveSession persists flattened tab snapshots with metadata", async () => {
  const store = loadSessionStore();
  const saved = await store.saveSession("Work", [
    { title: "A", url: "https://a.test", favIconUrl: "https://a.test/icon.png", ignored: true },
  ]);

  assert.equal(saved.name, "Work");
  assert.equal(saved.tabs[0].ignored, undefined);
  const sessions = await store.getSessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].tabs[0].url, "https://a.test");
});

test("overrides, custom categories, and disabled builtins are persisted", async () => {
  const store = loadSessionStore();

  await store.setOverride("https://example.com/a", "dev");
  await store.saveCustomCategory({ id: "custom", label: "Custom", icon: "C", patterns: ["example\\.com"] });
  await store.setDisabledBuiltinsStorage(["news"]);

  assert.deepEqual(plain(await store.getOverrides()), { "https://example.com/a": "dev" });
  assert.equal((await store.getCustomCategories())[0].id, "custom");
  assert.deepEqual(plain(await store.getDisabledBuiltins()), ["news"]);
});

test("exportData and importData merge supported payload fields", async () => {
  const store = loadSessionStore();
  await store.saveSession("Existing", [{ title: "Existing", url: "https://existing.test" }]);

  const payload = JSON.stringify({
    version: 1,
    sessions: [{ id: "s1", name: "Saved", createdAt: 1, tabs: [{ url: "https://saved.test" }] }],
    categoryOverrides: { "https://saved.test": "custom" },
    customCategories: [{ id: "custom", label: "Custom", icon: "C", patterns: ["saved\\.test"] }],
    disabledBuiltins: ["news"],
  });
  const result = await store.importData(payload);
  const exported = JSON.parse(await store.exportData());

  assert.equal(result.sessionsAdded, 1);
  assert.equal(result.overridesAdded, 1);
  assert.equal(result.categoriesAdded, 1);
  assert.equal(exported.version, 1);
  assert.equal(exported.sessions[0].id, "s1");
  assert.equal(exported.sessions[1].name, "Existing");
  assert.deepEqual(exported.disabledBuiltins, ["news"]);
});

test("restoreSession opens sessions in current or new windows", async () => {
  const store = loadSessionStore(createMemoryArea({
    sessions: [
      { id: "s1", name: "Saved", createdAt: 1, tabs: [{ url: "https://a.test" }, { url: "https://b.test" }] },
    ],
  }));

  await store.restoreSession("s1", false);
  assert.deepEqual(plain(store.createdTabs), [
    { url: "https://a.test", active: false },
    { url: "https://b.test", active: false },
  ]);

  await store.restoreSession("s1", true);
  assert.deepEqual(plain(store.createdWindows), [
    { url: ["https://a.test", "https://b.test"] },
  ]);
});
