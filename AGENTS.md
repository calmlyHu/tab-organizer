# AGENTS.md

This file provides guidance to Codex and other coding agents working in this repository.

## Project

Tab Organizer is a Chrome Manifest V3 side-panel extension for organizing browser tabs by window, category, session, duplicate URL, and visit history. There is no build step: Chrome loads the raw JavaScript, HTML, and CSS files directly. The UI is Chinese-language.

## Commands

```bash
npm test
node --test
node --test test/classifier.test.js
node --check src/background/background.js
node --check src/panel/panel.js
node --check src/shared/classifier.js
node --check src/shared/session-store.js
```

## Source Layout

```text
manifest.json
package.json
README.md
CLAUDE.md
AGENTS.md
src/
  background/background.js
  shared/classifier.js
  shared/session-store.js
  panel/
    panel.html
    panel.css
    panel.js
test/
  classifier.test.js
  manifest.test.js
  panel-markup.test.js
  panel-state.test.js
  session-store.test.js
```

## Architecture

The extension scripts are plain browser scripts. They do not use ESM, CommonJS, an IIFE wrapper, or a bundler. Top-level functions and variables are intentionally available in the script global scope. Tests load these files with `vm.runInNewContext()` and explicitly extract the functions under test.

`src/panel/panel.html` is the panel entry point and loads scripts in this order:

1. `src/shared/classifier.js`
2. `src/shared/session-store.js`
3. `src/panel/panel.js`

`src/background/background.js` is the MV3 service worker and runs independently from the panel.

## Main Modules

- `src/shared/classifier.js`: pure tab classification logic, URL normalization, grouping, duplicate detection, builtin category rules, custom rules, disabled builtin handling, and fallback category handling.
- `src/shared/session-store.js`: async wrappers around `chrome.storage.local` for sessions, category overrides, custom categories, disabled builtins, JSON import/export, and tab visit stats reads. It also restores sessions through `chrome.tabs.create` and `chrome.windows.create`.
- `src/panel/panel.js`: side panel and popup UI state, rendering, event binding, tab actions, search/sort, drag-to-categorize, duplicate closing, session UI, import/export UI, category management, mode handoff, and Chrome extension API calls.
- `src/background/background.js`: action-click behavior, side-panel versus popup mode switching, popup window lifecycle, tab/window event forwarding to the panel, and tab visit statistics writes.
- `src/panel/panel.css`: all UI layout and visual styling.

## Message Protocol

`background.js` is the authoritative listener for Chrome tab/window events because side-panel listeners are unreliable in some Chrome versions. It relays events to `panel.js` with `chrome.runtime.sendMessage`.

Background to panel:

- `TAB_CREATED`
- `TAB_REMOVED`
- `TAB_UPDATED`
- `TAB_ACTIVATED`
- `WINDOW_REMOVED`

Panel to background:

- `SWITCH_MODE` with `mode: "popup" | "sidepanel"` and optional `windowId`

Background messages to the panel are fire-and-forget because the panel may be closed.

## State And Storage

Local storage keys:

- `sessions`
- `categoryOverrides`
- `customCategories`
- `disabledBuiltins`
- `tabStats`
- `displayMode`

Session storage keys:

- `panelStateHandoff`

Mode switching serializes panel state into `chrome.storage.session` under `panelStateHandoff`. The receiving panel reads and clears that value. Handoff is accepted only when the incoming `currentWindowId` matches the receiving panel's current window; mismatches are discarded and the panel reloads from Chrome APIs.

Visit statistics are written in `background.js` through `recordVisit(url)` and read in `panel.js` through `getTabStats()`. The stats map is keyed by normalized URL:

```js
{
  [normalizedUrl]: { visits: number, lastVisit: number }
}
```

## Key Invariants

- `FALLBACK_CATEGORY` has id `"unclassified"`, label `"未分类"`, is always present, and is always last in category lists.
- The fallback category must not be disabled, deleted, or omitted from `getAllCategories()`.
- Custom categories are evaluated before builtin categories.
- Disabled builtin categories fall through to the fallback category unless a custom category or manual override matches first.
- Category IDs must be unique across custom and builtin categories. Custom IDs use the `custom_<timestamp>` pattern.
- Manual category overrides are keyed by normalized URL, not raw URL.
- Duplicate detection is based on normalized URL.
- Panel state handoff must not restore state across different Chrome windows.
- Popup mode keeps at most one popup window per opener window.
- In fullscreen Chrome windows, popup mode falls back to opening `panel.html` in a tab because Chrome cannot create a popup window in the same fullscreen Space.

## Duplication To Preserve

Some logic is intentionally duplicated because the extension has no shared module system:

- `normalizeUrl` exists in `src/shared/classifier.js`, `src/panel/panel.js` as `normalizeUrlPublic`, and `src/background/background.js`.
- `formatDate` exists in `src/shared/session-store.js` and is inlined in `src/panel/panel.js`.

When changing duplicated logic, update every copy and add or adjust tests that protect the behavior.

## Testing Notes

The project uses Node's built-in test runner with `node:test` and `node:assert/strict`.

- `test/classifier.test.js` loads `classifier.js` in an isolated VM context and tests pure classification behavior.
- `test/session-store.test.js` uses an in-memory mock for `chrome.storage.local` and mocks tab/window creation.
- `test/panel-markup.test.js` and `test/panel-state.test.js` use regex assertions against source text to protect UI hooks and state patterns.
- `test/manifest.test.js` validates the extension manifest.

Before reporting work complete, run `npm test`. For script-only changes, also run the relevant `node --check` commands.

## Manual Verification

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Load this repository as an unpacked extension.
4. Click the extension action to open Tab Organizer.
5. Verify side panel and popup mode, window switching, search, sorting, category boards, duplicate handling, drag-to-categorize, sessions, import/export, category management, and visit badges.

## Working Guidelines

- Keep the no-build-step architecture unless the user explicitly asks for a bundler or framework migration.
- Do not convert the scripts to modules without also updating `panel.html`, the tests, and Chrome extension loading behavior.
- Preserve Chinese UI copy unless the task is explicitly about localization.
- Prefer focused tests around changed behavior rather than broad rewrites of regex-based tests.
- Avoid touching `CLAUDE.md` unless the user asks for Claude-specific documentation changes.
