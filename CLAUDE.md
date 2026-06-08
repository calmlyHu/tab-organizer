# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Chrome Manifest V3 side-panel extension for organizing browser tabs. No build step — raw JS loaded directly by Chrome. UI is Chinese-language.

## Commands

```bash
npm test              # Run all tests (node --test)
node --test           # Same as npm test
node --test test/classifier.test.js   # Run a single test file
node --check classifier.js            # Syntax-check a file without running
```

## Architecture

The extension has no bundler/build step. Each JS file in `src/` is a plain script that declares top-level variables/functions in the global scope (no IIFE, no `module.exports`). Tests use `vm.runInNewContext()` to load each file in an isolated context and extract exports.

### Source layout

```
src/
  background/background.js    — service worker (runs independently)
  shared/classifier.js        — pure logic, loaded by panel.html
  shared/session-store.js     — storage helpers, loaded by panel.html
  panel/
    panel.html                — entry point, loads classifier → session-store → panel.js
    panel.css                 — all visual styling
    panel.js                  — UI state + rendering
test/
  classifier.test.js          — pure logic tests (no mocks needed)
  session-store.test.js       — storage tests with in-memory mock
  panel-markup.test.js        — HTML/CSS/JS hook presence via regex
  panel-state.test.js         — state management patterns via regex
  manifest.test.js            — manifest.json structure validation
```

### Dependency graph (load order in `panel.html`)

1. `classifier.js` — Pure functions for URL normalization (`normalizeUrl`), tab categorization (`classifyTab`, `groupTabs`), and duplicate detection. Holds module-level mutable state (`_customRules`, `_disabledBuiltinIds`) set via `setCustomRules`/`setDisabledBuiltins`. The `FALLBACK_CATEGORY` (`"unclassified"`, id: `"unclassified"`) is always present, always last in category lists, and can never be disabled. No Chrome API dependencies.

2. `session-store.js` — Async wrappers around `chrome.storage.local` for CRUD on sessions, category overrides, custom categories, disabled builtins, visit stats, and JSON import/export. Also contains `restoreSession` which calls `chrome.tabs.create`/`chrome.windows.create`.

3. `panel.js` — The side panel / popup UI. Combines state management, DOM rendering (`innerHTML` + `createElement`), event binding, and Chrome extension API calls. Contains its own copy of `normalizeUrl` (as `normalizeUrlPublic`) and inlines `formatDate` logic — both are duplicated from classifier/session-store respectively.

4. `background.js` — Extension service worker (runs independently of the panel). Manages mode switching, relays tab/window events to the panel via messages, and records tab visit statistics. Also contains its own copy of `normalizeUrl`.

### Message-passing protocol

`background.js` is the authoritative listener for Chrome tab/window events because side-panel event listeners are unreliable in some Chrome versions. It relays them to `panel.js` via `chrome.runtime.sendMessage`:

- **background → panel**: `TAB_CREATED`, `TAB_REMOVED`, `TAB_UPDATED`, `TAB_ACTIVATED`, `WINDOW_REMOVED`
- **panel → background**: `SWITCH_MODE` (with `mode: "popup"|"sidepanel"` and optional `windowId`)

Panel messages are fire-and-forget (`.catch(() => {})` in background) since the panel may not be open.

### State handoff (mode switching)

When the user switches between side panel and popup modes, `panel.js` serializes its in-memory state to `chrome.storage.session` under key `"panelStateHandoff"`, then the new panel instance reads and clears it. `background.js` manages the popup window lifecycle (one popup per opener window) and handles fullscreen fallback (opens as a tab instead of a popup window, since Chrome can't create popup windows in fullscreen).

The handoff is only accepted if the new panel instance's `currentWindowId` matches the handoff's `currentWindowId` — otherwise the panel does a full reload from Chrome APIs. This prevents restoring state from window A into window B.

### Visit statistics data flow

`background.js` writes via `recordVisit(url)` on `tabs.onActivated` and `tabs.onUpdated` (complete + active). `panel.js` reads via `getTabStats()` from `session-store.js`. The stats map is `normalizedUrl → { visits: number, lastVisit: number }`. Panel uses these for sort-by-visits, sort-by-idle, and visit badges on tab rows.

### Storage keys

In `chrome.storage.local`: `sessions`, `categoryOverrides`, `customCategories`, `disabledBuiltins`, `tabStats`, `displayMode`.
In `chrome.storage.session`: `panelStateHandoff` (transient, single-use).

### Code duplication

`normalizeUrl` exists in three files (`classifier.js`, `panel.js` as `normalizeUrlPublic`, `background.js`). `formatDate` exists in `session-store.js` and is inlined in `panel.js`. Changes to these functions need to be applied in all copies.

### Key invariants

- `FALLBACK_CATEGORY` (`"unclassified"`) is always last in category lists and can never be disabled or deleted.
- Category IDs must be unique across custom and builtin categories. Custom category IDs use the `custom_<timestamp>` prefix; builtin IDs are plain strings like `"google"`.
- Handoff is only accepted when `currentWindowId` matches the focused window — mismatched handoffs are silently discarded and a full load is performed.
- `classifier.js` mutable state (`_customRules`, `_disabledBuiltinIds`) must be kept in sync with persisted state in `chrome.storage.local`. `panel.js` does this via `reloadCustomCategories()` which reads from storage then calls `setCustomRules`/`setDisabledBuiltins`.

## Testing

Tests use Node's built-in test runner (`node:test` + `node:assert/strict`). Each test loads the source file into an isolated V8 context via `vm.runInNewContext()` and extracts the functions it needs. No DOM or Chrome API mocks are needed for `classifier.test.js` (pure logic). `session-store.test.js` supplies a `createMemoryArea()` that implements the `chrome.storage.local` interface (`get`/`set`) and mocks `chrome.tabs.create`/`chrome.windows.create`. `panel-markup.test.js` and `panel-state.test.js` use regex assertions against the raw source text of `panel.js` to verify function and UI hook presence. `manifest.test.js` validates `manifest.json` structure.

## Manual verification

Load as an unpacked extension at `chrome://extensions` (developer mode on), click the extension action to open the side panel.
