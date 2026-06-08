const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("panel markup and styles expose the expected current UI hooks", () => {
  const panelHtml = fs.readFileSync(path.join(__dirname, "..", "src", "panel", "panel.html"), "utf8");
  const panelJs = fs.readFileSync(path.join(__dirname, "..", "src", "panel", "panel.js"), "utf8");
  const panelCss = fs.readFileSync(path.join(__dirname, "..", "src", "panel", "panel.css"), "utf8");

  assert.match(panelHtml, /id="btn-refresh"/);
  assert.match(panelHtml, /id="btn-mode-switch"/);
  assert.match(panelHtml, /id="window-tabs"/);
  assert.match(panelHtml, /id="masonry"/);
  assert.match(panelHtml, /id="category-form"/);
  assert.match(panelJs, /function bindRefresh\(\)/);
  assert.match(panelJs, /class="tab-row-title"/);
  assert.match(panelJs, /class="tab-row-close"/);
  assert.match(panelJs, /class="category-row-btn edit"/);
  assert.match(panelCss, /\.btn-header-icon\b/);
  assert.match(panelCss, /\.group-card\b/);
  assert.match(panelCss, /\.tab-row-title\b/);
  assert.match(panelCss, /\.category-form\b/);
});
