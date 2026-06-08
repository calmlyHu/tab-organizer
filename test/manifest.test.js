const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("manifest defines a Chrome MV3 side panel extension shell", () => {
  const manifestPath = path.join(__dirname, "..", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "Tab Organizer");
  assert.equal(manifest.background.service_worker, "src/background/background.js");
  assert.equal(manifest.side_panel.default_path, "src/panel/panel.html");
  assert.ok(manifest.permissions.includes("tabs"));
  assert.ok(manifest.permissions.includes("storage"));
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.ok(manifest.permissions.includes("windows"));
  assert.deepEqual(manifest.host_permissions, ["<all_urls>"]);
  assert.equal(manifest.action.default_title, "Tab Organizer");
});
