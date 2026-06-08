# Tab Organizer

Chrome Manifest V3 extension for organizing browser tabs from a side panel or popup window.

## Features

- Switch between side panel mode and popup mode, with loaded panel state handed off through `chrome.storage.session`.
- Window selector for all windows and each normal browser window, including a current-window marker.
- Category board grouped by builtin rules, custom rules, and manual per-URL overrides.
- Drag a tab row onto another category to manually override its category.
- Search tabs by title or normalized URL.
- Sort tabs by default order, visit count, or longest idle time.
- Detect duplicate tabs by normalized URL and close duplicate rows in the active window scope.
- Move tabs from other windows into the current window when viewing all windows.
- Save, restore, export, and import tab sessions.
- Manage categories by disabling/restoring builtin categories and adding/editing/removing custom categories.
- Track tab visit statistics from the background service worker.

## Files

- `manifest.json`: Chrome MV3 extension manifest.
- `src/background/background.js`: extension action behavior, side panel/popup mode switching, tab event forwarding, and visit statistics recording.
- `src/panel/panel.html`: side panel/popup markup.
- `src/panel/panel.css`: panel layout and visual styling.
- `src/panel/panel.js`: panel initialization, rendering, tab actions, session UI, import/export UI, and category management.
- `src/shared/classifier.js`: builtin/custom category rules, URL normalization, grouping, and duplicate marking.
- `src/shared/session-store.js`: `chrome.storage.local` helpers for sessions, overrides, categories, disabled builtins, import/export, and stats.
- `test/`: Node test suite for the browser scripts and static extension contract.

## Manual Test

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Load this directory as an unpacked extension.
4. Click the extension action to open Tab Organizer.
5. Verify:
   - The mode button switches between side panel and popup mode.
   - Window tabs switch between all windows and each individual window.
   - Category cards render tabs, duplicate badges, visit badges, and collapsible bodies.
   - Search filters tab rows by title or URL.
   - Sorting works for default, visit count, and longest idle time.
   - Clicking a tab row activates that tab and focuses its window.
   - The move button moves tabs from other windows into the current window when viewing all windows.
   - Dragging a tab row to another category applies a manual category override.
   - The close-duplicates button closes duplicate rows and updates counts.
   - Sessions can be saved, restored in the current window, restored in a new window, exported, and imported.
   - Builtin categories can be disabled/restored, and custom categories can be added, edited, and deleted.

## Tests

Run the full test suite:

```sh
npm test
```

Run syntax checks for the extension scripts:

```sh
node --check src/background/background.js
node --check src/panel/panel.js
node --check src/shared/classifier.js
node --check src/shared/session-store.js
```
