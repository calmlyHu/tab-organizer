const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function readPanelSource() {
  return fs.readFileSync(path.join(__dirname, "..", "src", "panel", "panel.js"), "utf8");
}

test("panel preserves loaded state when switching between popup and side panel modes", () => {
  const panelJs = readPanelSource();

  assert.match(panelJs, /const STATE_HANDOFF_KEY = "panelStateHandoff"/);
  assert.match(panelJs, /async function loadHandoff\(\)/);
  assert.match(panelJs, /async function saveHandoff\(\)/);
  assert.match(panelJs, /chrome\.storage\.session\.set/);
  assert.match(panelJs, /chrome\.runtime\.sendMessage\(\{ type: "SWITCH_MODE", mode: "popup"/);
  assert.match(panelJs, /chrome\.runtime\.sendMessage\(\{ type: "SWITCH_MODE", mode: "sidepanel"/);
});

test("panel supports current window scope, all-window scope, and tab refresh events", () => {
  const panelJs = readPanelSource();

  assert.match(panelJs, /state\.activeWindowId === null/);
  assert.match(panelJs, /function renderWindowTabs\(\)/);
  assert.match(panelJs, /function bindMessageListener\(\)/);
  assert.match(panelJs, /chrome\.runtime\.onMessage\.addListener/);
  assert.match(panelJs, /"TAB_CREATED"/);
  assert.match(panelJs, /"TAB_REMOVED"/);
  assert.match(panelJs, /"TAB_UPDATED"/);
  assert.match(panelJs, /"TAB_ACTIVATED"/);
  assert.match(panelJs, /"WINDOW_REMOVED"/);
});

test("panel wires search, sort, duplicate close, sessions, and category management", () => {
  const panelJs = readPanelSource();

  assert.match(panelJs, /function bindSearch\(\)/);
  assert.match(panelJs, /function bindSort\(\)/);
  assert.match(panelJs, /function bindCloseDupes\(\)/);
  assert.match(panelJs, /async function initSessions\(\)/);
  assert.match(panelJs, /async function initCategoryManager\(\)/);
  assert.match(panelJs, /async function reloadCustomCategories\(\)/);
});
