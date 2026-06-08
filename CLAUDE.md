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

The extension has no bundler/build step. Each JS file is a plain script that declares top-level variables/functions in the global scope (no IIFE, no `module.exports`). Tests use `vm.runInNewContext()` to load each file in an isolated context and extract exports.

**Dependency graph** (load order in `panel.html`):

1. `classifier.js` — Pure functions for URL normalization (`normalizeUrl`), tab categorization (`classifyTab`, `groupTabs`), and duplicate detection. Holds module-level mutable state (`_customRules`, `_disabledBuiltinIds`) set via `setCustomRules`/`setDisabledBuiltins`. No Chrome API dependencies.

2. `session-store.js` — Async wrappers around `chrome.storage.local` for CRUD on sessions, category overrides, custom categories, disabled builtins, visit stats, and JSON import/export. Also contains `restoreSession` which calls `chrome.tabs.create`/`chrome.windows.create`.

3. `panel.js` — The side panel / popup UI. Combines state management, DOM rendering (`innerHTML` + `createElement`), event binding, and Chrome extension API calls (`chrome.windows`, `chrome.tabs`, `chrome.storage.session`, `chrome.runtime.sendMessage`). Contains its own copy of `normalizeUrl` (as `normalizeUrlPublic`) and `formatDate` — both are duplicated from classifier/session-store respectively.

4. `background.js` — Extension service worker. Manages mode switching (side panel vs. popup window) via `chrome.action.onClicked` and `chrome.runtime.onMessage`. Records tab visit statistics (`chrome.tabs.onActivated`/`onUpdated` → `recordVisit`). Also contains its own copy of `normalizeUrl`.

### State handoff (mode switching)

When the user switches between side panel and popup modes, `panel.js` serializes its in-memory state to `chrome.storage.session` under key `"panelStateHandoff"`, then the new panel instance reads and clears it. `background.js` manages the popup window lifecycle (one popup per opener window) and handles fullscreen fallback (opens as a tab instead).

### Storage keys

In `chrome.storage.local`: `sessions`, `categoryOverrides`, `customCategories`, `disabledBuiltins`, `tabStats`, `displayMode`.
In `chrome.storage.session`: `panelStateHandoff` (transient, single-use).

### Code duplication

`normalizeUrl` exists in three files (`classifier.js`, `panel.js` as `normalizeUrlPublic`, `background.js`). `formatDate` exists in both `session-store.js` and `panel.js`. Changes to these functions need to be applied in all copies.

## Testing

Tests use Node's built-in test runner (`node:test` + `node:assert/strict`). Each test loads the source file into an isolated V8 context via `vm.runInNewContext()` and extracts the functions it needs. No DOM or Chrome API mocks are needed for `classifier.test.js` (pure logic). `session-store.test.js` supplies a `createMemoryArea()` that implements the `chrome.storage.local` interface (`get`/`set`) and mocks `chrome.tabs.create`/`chrome.windows.create`. `panel-markup.test.js` and `panel-state.test.js` use regex assertions against the raw source text of `panel.js` to verify function and UI hook presence. `manifest.test.js` validates `manifest.json` structure.

## Manual verification

Load as an unpacked extension at `chrome://extensions` (developer mode on), click the extension action to open the side panel.
