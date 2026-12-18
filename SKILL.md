# mm CLI — Agent Reference

You control a browser extension through the `mm` CLI. Every command talks to a local HTTP daemon that manages Playwright and the extension lifecycle. The daemon auto-starts when you run `mm launch`.

If you are running outside the target project directory, use `--project <path>` or set the `MM_PROJECT` environment variable to point at the project root. All commands accept `--project` before the command name (e.g., `mm --project ../metamask-extension launch`).

All commands also accept the global `--observe none|diff|full` flag to choose the observation returned after the call (see Observation Behavior). The CLI consumes `--observe <level>` anywhere in the command line, so to type the literal text `--observe` use `run-steps` or the HTTP API.

Results are printed as one line of JSON when stdout is not a terminal (your case). Parse them as JSON; do not match on indentation. Add `--pretty` (or set `MM_PRETTY=1`) only when a human needs to read the output. `--pretty` is also consumed anywhere in the command line, like `--observe`.

## Core Loop

```
mm launch                  # 1. Start browser + extension
mm describe-screen         # 2. See what's on screen (ALWAYS do this before interacting)
mm click <ref>             # 3. Interact using refs from describe-screen
mm describe-screen         # 4. Re-describe after every action to get fresh refs
mm cleanup --shutdown      # 5. Clean up when done
```

Cleanup also disposes the session driver's owned resources after consumer app/session cleanup, including when cleanup fails. With a lifecycle-capable device-mcp backend, this releases its private companion and recording. `--shutdown` stops the worktree's daemon; it does not shut down a simulator or stop Metro. Independent agents should use separate worktrees/daemons and explicit device IDs.

**Critical rules:**

- **Always `describe-screen` before interacting.** Refs like `e1`, `e2` are ephemeral — use the refs from the latest response (`describe-screen` or the `observations` of your last action).
- **Always `describe-screen` after interacting** — OR use inline `observations` from mutating tool responses. Mutating tools (click, type, navigate, etc.) return an `observations` object with fresh `testIds` and `a11y` refs. You can use these refs directly for the next interaction without calling `describe-screen`. Call `describe-screen` when you need the full tree or screenshots, and `get-state` when you need app state (observations carry none).
- **One target per command.** Specify exactly ONE of: a11y ref (`e5`), testId, or CSS selector.
- **Errors are structured.** A failed command prints one JSON line on stdout (`{"ok":false,"error":{"code","message","hint"?,"retryable"}}`) and exits non-zero. Branch on `error.code` or the exit code (see Error Codes below), not on stderr text. Never repeat a click or type that failed with exit 5 before you check the screen.

## Observation Behavior

Every tool accepts an `observe` level (CLI: global `--observe <level>` flag; HTTP / `run_steps`: an `observe` field in the input):

| Level  | Response                                                                                   |
| ------ | ------------------------------------------------------------------------------------------ |
| `none` | No `observations`, no collection cost (`meta.timing.observationMs` is 0). Fastest.         |
| `diff` | Only what changed since the previous observation (see Diff-Based Observations below).      |
| `full` | The whole compacted screen (`a11y` + `testIds`), no diff. Use after navigation or a modal. |

The default depends on the tool's category:

| Category      | Examples                                                                                                                                                                                                                                           | Default `observe` |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| **Mutating**  | click, type, navigate, reload, launch, cleanup, build, clipboard, mock_network, scroll_to_element, device_swipe, long_press, tap_coordinates, dismiss_keyboard, dismiss_alert, open_app, close_app, press_button, device_context, device_clipboard | `diff`            |
| **Read-only** | get_state, get_text, inspect, get_context, set_context, events, logs, network, get_alert_text, screen_recording, device_logs, generate_locators, hermes_targets                                                                                    | `none`            |
| **Discovery** | describe_screen, list_testids, accessibility_snapshot, screenshot (data is already in `result`)                                                                                                                                                    | `none`            |
| **CDP**       | cdp                                                                                                                                                                                                                                                | `none`            |
| **Batch**     | run_steps                                                                                                                                                                                                                                          | `diff`            |

```bash
mm click e3 --observe none     # chaining clicks: skip the observation
mm navigate-home --observe full  # after navigation: get the whole screen
mm get-state --observe full    # a read that also returns an observation
```

**After `--observe none`, refs are not refreshed.** If the call changed the screen, the refs you have still describe the previous screen. A ref backed by a testId fails loudly (`MM_TARGET_NOT_FOUND`). So does a browser ref whose element was removed or re-mounted, or now shows other text. But a mobile label ref, a browser ref that fell back to `role=`/`text=`, or a browser ref to an element without text (an icon button) can click a **different element**. After `--observe none`, target by `--testid`, or run `mm describe-screen` before you use refs again.

**Only mutating and batch calls wait for animations** (browser, up to 1 s) before they observe. `mm describe-screen` and a read with `--observe full` read the page at once, so `mm click … --observe none && mm get-state --observe full` can catch a screen mid-animation. To get a settled screen after an action, let the action observe: `mm click … --observe full`.

**Do not add `sleep` after commands.** After a mutating call, the browser observation has `observations.animationsSettled`: `true` when the page loaded and its finite animations ended within the 1 s wait, `false` when some were still running. It does not cover infinite spinners or data loaded from the network. So:

- `animationsSettled: true` and the screen you expect: go on.
- `animationsSettled: false`, or you are waiting for something that loads (a new screen, a list, a toast): `mm wait-for` the element you expect, e.g. `mm wait-for --testid activity-list` or `mm wait-for --selector "text=Copied"`. It returns as soon as the element is visible, so it is both faster and more reliable than a fixed sleep. To wait for something to go away (a spinner, a skeleton, a toast), use `mm wait-for <target> --gone`.

Observations contain `testIds`, `a11y`, (browser, after a mutating or batch call) `animationsSettled` and (mobile, see below) `warnings` — no app `state`. Call `mm get-state` for state.

On mobile, each observation and `describe-screen` comes from one device snapshot. The Android system status bar and navigation bar and the Expo DevLauncher "Tools" button (iOS `gearshape.fill`) are not part of the app and are removed from `testIds` and `a11y`. Other system windows, such as the biometric prompt (`com.android.systemui:id/biometric_*`), are kept.

**Mobile `warnings`.** When the device read has a problem, `describe-screen`, `accessibility-snapshot` and observations carry a top-level `warnings` array; without one there is no `warnings` key. Each entry is a code, its details, then what to do. On iOS there are two codes: `ax-tree-truncated` (the read stopped at the device's size limit) and `ax-tree-fallback` (the full read failed and another read served the tree, often a flat one). Example:

```json
"warnings": ["ax-tree-truncated(backend=axbridge-exclusive,depth=51,nodes=166): the tree hit the device read limit, so elements on screen can be missing from a11y and testIds. See them with `mm screenshot`; tap one with `mm tap-coordinates <x> <y>` (same units as `bounds`)."]
```

With either code, an element you can see can be missing from `a11y` and `testIds`, and a `--testid` or ref target for it can fail with `MM_TARGET_NOT_FOUND` (the target commands search the same device read). Do not conclude that the element is not on screen: run `mm screenshot`, find it, and tap it with `mm tap-coordinates <x> <y>`. After `ax-tree-fallback`, labelled controls usually remain, but containers and screen markers (for example `wallet-screen`) can be missing, so `mm wait-for --testid` on them can time out on the right screen: confirm the screen with a control that is present instead.

On Android, a navigating tap can be observed while the new screen is still mounting: the screen-level test IDs are already there but much of the tree is not (P1-32 saw 51 of 360 nodes). The settle retries a screen that is still tearing down (the old screen's test IDs with most of its nodes gone), not one that is still filling in. When an observation looks partial, run `mm describe-screen` before acting on it.

**Android: the first visit to a tab can return the old screen.** A screen that mounts for the first time in the session (for example the Explore or Money tab after an app restart) can take about 2 s to appear (measured on Explore, Android emulator, dev build). The tap works, but the click's observation can still show the old screen, whole or partly removed, and `mm describe-screen` right after the click shows it too. `screenChanged` does not help here: the tapped button's press feedback alone can make it `true`. So after a tap that should open a new screen:

1. Look for the new screen's test ID in the observation (for example `explore-safe-area`, `money-home-view-container`).
2. If it is not there, run `mm wait-for --testid <that id>`. It returns as soon as the screen is there.
3. Do not tap again: the first tap already worked, and a second tap on a button can do the action twice.

Later visits to the same tab, and the first visit to a fast screen, show the new screen in the observation.

**Observation Compaction:** Observations are **compacted** before returning: option runs of 3 or more under a combobox or listbox are replaced with a single summary node (e.g., `"55 options (refs e2–e56)"`). The `describe-screen` tool always returns the **full, unfiltered** a11y tree — use it when you need the complete option list.

**Diff-Based Observations:** After the first observation sets a baseline, later calls at level `diff` return **diff-based** observations. The `observations.a11y.diff` field (when present) shows what changed:

```json
{
  "added": ["e4", "e5"], // new node refs
  "removed": ["e2"], // disappeared node refs
  "unchanged": 3 // count of unchanged nodes
}
```

The `observations.a11y.nodes` field contains **only the changed and new nodes** (not all nodes). The baseline resets after `describe-screen`, `accessibility-snapshot`, `launch`, or `cleanup` — the next observation is a full compact one (no `diff` field). A `full` observation also becomes the new baseline; `none` leaves the baseline unchanged. When the diff would be larger than the full observation, the full option-filtered observation is returned instead (no `diff` field).

**Failed calls:** a failed call returns no observation, and the refs from your last observation are kept, not refreshed. A failed call may still have changed the screen: run `mm describe-screen` before using refs, unless the error says "Nothing was tapped" or "Nothing was sent to the device".

**Observation timeout:** an observation that takes longer than 8 s never fails the action. The response stays `ok` and carries `observations: { "timedOut": true }` with no tree, and it does not replace the diff baseline. Treat the screen as unknown and run `mm describe-screen` before using refs.

### Using inline observations (mutating tools)

After a mutating action, the response includes fresh screen data:

```json
{
  "ok": true,
  "result": { ... },
  "observations": {
    "testIds": ["send-amount-input", "send-button"],
    "a11y": {
      "nodes": [
        { "ref": "e1", "role": "textbox", "name": "Amount" },
        { "ref": "e2", "role": "button", "name": "Send" }
      ]
    }
  }
}
```

You can use the `ref` values from `observations.a11y.nodes` for the next interaction — no `describe-screen` needed. Refs are numbered in screen order: on an unchanged screen they stay the same, but when elements appear or disappear above an element its ref can change. With `--observe diff`, those elements are listed in the diff with their new refs, so always take refs from the latest response. Note that refs in compacted observations may be summary nodes (e.g., `"55 options (refs e2–e56)"`) when there are 3+ options under a combobox or listbox.

**Timeouts cancel the call:** when a call times out (`Tool execution timed out`), it is cancelled. It stops at its next step and cannot overwrite the refs of later calls. A `click` or `type` that timed out while waiting for its target does not click or type. An action that already started may still have happened (browser: Playwright's checks inside the click; mobile: a tap in progress is not stopped), so run `describe-screen` before retrying.

**Quick reference:**

- Use `observations.a11y.nodes` with the compact refs for the next interaction
- Call `get-state` for app state (screen, account, network, balance)
- Call `describe-screen` only when you need the full tree

```bash
mm click e3                 # mutating: response includes fresh observations
# observations.a11y.nodes has updated refs — use them directly:
mm type e1 "0.01"           # use ref from previous response
```

Call `describe-screen` explicitly when you need:

- A screenshot via `includeScreenshot`
- Full context after unexpected navigation
- The complete, unfiltered a11y tree (e.g., all options in a dropdown)

### `run_steps` and `observe`

The `run_steps` tool collects one observation after all steps complete. A top-level `observe` sets its level (default `diff`). Without one, the `observe` in the last executed step's `args` is used; `observe` on other steps is ignored. (`includeObservations` was removed; to react to failures, check `summary.ok`.)

```json
{
  "steps": [
    { "tool": "click", "args": { "a11yRef": "e3" } },
    { "tool": "type", "args": { "a11yRef": "e5", "text": "0.01" } }
  ],
  "observe": "none"
}
```

## Commands

### Session Lifecycle

#### `mm launch`

Starts the daemon (if not running) and launches a headed Chrome session with the extension.

```
mm launch [--context e2e|prod] [--state default|onboarding|custom] [--extension-path <path>] [--force]
```

| Flag                      | Description                                                     |
| ------------------------- | --------------------------------------------------------------- |
| `--context e2e\|prod`     | Set the environment context before launching                    |
| `--state default`         | Pre-onboarded wallet with 25 ETH on local Anvil chain (default) |
| `--state onboarding`      | Fresh wallet requiring manual onboarding setup                  |
| `--state custom`          | Use a custom fixture for wallet state                           |
| `--extension-path <path>` | Override the extension build directory                          |
| `--force`                 | Replace an existing active session                              |

Returns: `sessionId`, `extensionId`, `state` (current extension state; on mobile it is partial: `source: "stub"` and only the fields that were read, e.g. `isLoaded`, `extensionId`).

#### `mm cleanup`

Stops the browser, tears down test services, and releases session resources.

```
mm cleanup [--shutdown]
```

| Flag         | Description                       |
| ------------ | --------------------------------- |
| `--shutdown` | Also terminate the daemon process |

Without `--shutdown`, the daemon stays running for the next `mm launch`.

#### `mm status`

Shows daemon status: PID, port, uptime, allocated sub-ports.

```
mm status
```

#### `mm stop`

Stops the daemon process (symmetric to `mm serve`). Sends a best-effort cleanup before shutdown.

```
mm stop [--force]
```

| Flag      | Description                                          |
| --------- | ---------------------------------------------------- |
| `--force` | Remove stale `.mm-server` state from crashed daemons |

#### `mm build`

Triggers an extension build using the configured `BuildCapability`. The daemon must be running.

```
mm build [--force]
```

| Flag      | Description                                            |
| --------- | ------------------------------------------------------ |
| `--force` | Force a rebuild even if the extension is already built |

#### `mm serve`

Manually starts the daemon without launching a browser. Useful for debugging.

```
mm serve [--background]
```

### Screen Discovery

#### `mm describe-screen`

**Your primary observation tool.** Returns the complete screen state:

- **Extension state**: current URL, screen name, network, account, balance
- **Active tab**: the currently focused tab's role and URL (if tracked)
- **Test IDs**: visible `data-testid` attributes with text previews
- **A11y tree**: interactive elements with deterministic refs (`e1`, `e2`, ...)

```
mm describe-screen
```

The a11y tree includes actionable roles: `button`, `link`, `checkbox`, `radio`, `switch`, `textbox`, `combobox`, `menuitem`; structural roles: `menu`, `listbox`, `option`, `tab`, `tabpanel`, `list`, `listitem`; and important roles: `dialog`, `alert`, `status`, `heading`.

Each node looks like:

```json
{
  "ref": "e3",
  "role": "button",
  "name": "Confirm",
  "path": ["dialog:Transaction"],
  "testId": "confirm-footer-button",
  "textContent": "Confirm"
}
```

The `testId` and `textContent` fields appear only on nodes with short or generic names — they provide extra context from the DOM to help identify ambiguous elements. Nodes with clear names omit these fields.

On the browser, `path` lists the `role:name` of the dialogs and headings that contain the node. Mobile nodes have no `path`.

When 3+ consecutive identical nodes appear (same role, name, and path), they are collapsed into a summary like `… 3 more "maskicon" (refs e2–e4)` to reduce token waste. Individual refs still work for targeting.

On mobile (iOS, Android), the tree is a flat list in screen order. A node is a native element: `role` is its type (`Button`, `StaticText`, `android.widget.Button`, `android.view.ViewGroup`), and `bounds` is its frame (`{ x, y, width, height }`). Layout-only elements are left out: elements with no label or text, no testId, and a type that is not a control (button, link, text field, switch, slider, checkbox and similar). Their children stay in the list. Containers with a testId stay. Plain unlabelled views of at least 24×24 with nothing kept inside also stay: they are often icon buttons (for example the iOS wallet home action buttons). A node with a testId, label or text that no other node on the screen shares has a ref that every target command can use. A `--testid` and these refs match only the whole, case-sensitive testId, label or text: when that element is not on the screen, the command fails and never acts on another element whose testId or label contains it. Two kinds of ref only work with `mm click`, which taps the listed element at its `bounds`: refs of nodes without a testId, label or text (unlabelled views, spinners, unnamed controls), and refs marked `"ambiguous": true` (another node has the same testId, or the same label and type). The click result's `target` ends in ` (bounds)`. If the element is no longer at those bounds, the click fails with `MM_TARGET_NOT_FOUND` and taps nothing: run `mm describe-screen` again. `type`, `wait-for`, `get-text`, `scroll-to-element` and `long-press` refuse such a ref (`MM_TARGET_NOT_FOUND`, exit 4, nothing is sent to the device); the `hint` says what to use instead: a unique `--testid`, `mm click <ref>`, or `mm tap-coordinates <x> <y>` at the center of `bounds`.

Use the `ref` value (`e3`) for click/type/get-text/wait-for commands. On the browser, each ref resolves to exactly one element, or the action fails instead of acting on another element. The snapshot stamps each element with a token in its `data-mm-ref` attribute, and the ref selects that token, so two "Send" buttons get two refs that each click their own button, and a price in the name can change without breaking the ref. A ref fails at once with `MM_TARGET_NOT_FOUND` when its element was removed or re-mounted, or when the element now shows other text (a "Next" button became "Confirm"); changing numbers such as `$2.42`, `3.92%` or `00:59` do not count, plain integers (`Account 1`) do. Take a new snapshot when that happens. An element that could not be stamped gets a `role=`/`text=` ref with the exact, case-sensitive name; if a click on it fails with a strict mode violation, target the element by `--testid` or `--selector` instead.

**Inside iframes (browser).** `describe-screen` also lists what is inside visible iframes, after the page's nodes. The iframe element itself has a ref with role `iframe` (`e7`). The refs inside it start with the iframe number, `f1e1`, `f1e2`, ... for the first iframe, `f2e1`, ... for the second, and their `path` ends with `iframe:<title>`. Use them like any ref: `mm click f1e2`, `mm get-text f1e5`. Cross-origin iframes work too.

To look at one iframe only, or to act on an element in it by test ID or selector, pass `--frame` with the iframe element (`testid:<id>`, `selector:<css>`, a bare test ID, or the iframe's ref):

```
mm describe-screen --frame testid:advanced-chart-iframe      # only that iframe's nodes, added to the current refs; none here, the chart is nested
mm describe-screen --frame e7                                 # the same, by the iframe's ref
mm hover --frame testid:advanced-chart-iframe --selector iframe
mm get-text --frame testid:advanced-chart-iframe --selector '#tv_chart_container'
mm wait-for --frame testid:advanced-chart-iframe --selector '#tv_chart_container'
mm screenshot --frame testid:advanced-chart-iframe            # the iframe; add --selector for an element in it
```

A `testid:` or `selector:` target that is not an iframe itself but holds exactly one iframe (the chart puts its test ID on a wrapper) resolves to that iframe. `--frame` enters one iframe level, so content in a nested iframe is not reachable by selector: target the nested iframe element itself (for example `--selector iframe`).

`--frame` works with `click`, `type`, `hover`, `wait-for`, `get-text`, `inspect` and `screenshot`; `--within` is then searched inside the iframe. `scroll-to-element` and `long-press` reject it. `describe-screen --frame` keeps the refs you already have and numbers the iframe's refs from `f6` up (`f6e1`, ..., then `f7e1` for the next one), so they never clash with the `f1` to `f5` of page snapshots. Limits:

- Do not combine `--frame` with a ref target or a ref `--within`: an `f1e*` ref already points into its iframe. Use `--testid` or `--selector`.
- Plain text inside an iframe is not an accessibility node, so it is not in the tree: wait for it with `--selector 'text=...'`.
- Up to 5 iframes are listed, out of the first 10 on the page; iframes inside iframes are not. Hidden iframes are left out.
- Inside an iframe, two elements with the same role and name share a selector, so acting on that ref fails in strict mode: use `--frame` with `--testid` or `--selector`.
- `list-testids` and the `testIds` list cover the page only, not iframes.
- Browser only: `--frame` fails on mobile.

#### `mm list-testids`

Lists all visible `data-testid` attributes on the current page with text previews.

```
mm list-testids [--limit <n>]
```

| Flag          | Description                          |
| ------------- | ------------------------------------ |
| `--limit <n>` | Maximum number of test IDs to return |

Useful when you know a `testId` value and want to verify it exists. Prefer `describe-screen` for general observation.

#### `mm accessibility-snapshot`

Captures just the trimmed accessibility tree with deterministic refs. Lighter than `describe-screen` (no state, no test IDs).

```
mm accessibility-snapshot [--root <selector>]
```

| Flag                | Description                                     |
| ------------------- | ----------------------------------------------- |
| `--root <selector>` | CSS selector to scope the snapshot to a subtree |

#### `mm screenshot`

Captures a screenshot of the current page.

```
mm screenshot [--name <name>] [--selector <css>] [--timeout <ms>] [--frame <iframe>]
```

`--selector` captures one element and waits for it to become visible (default: 15s). `--frame` (browser) captures an iframe, or with `--selector` the element inside it. Without `--timeout`, a selector or frame that matches no element fails after 2s with `MM_TARGET_NOT_FOUND`; with `--timeout`, the command waits that long for it to appear, so pass one when the screen is still loading.

Returns: file path, dimensions.

On mobile it also returns `pointWidth` × `pointHeight` and `scale`. `tap-coordinates` uses `bounds` units (`pointWidth` × `pointHeight`), not image pixels: for a point found in the image, divide its pixel position by `scale` (for example, image pixel (603, 1290) at `scale` 3 is `mm tap-coordinates 201 430`). `describe_screen` with `includeScreenshot` returns the same fields.

### Element Interaction

All interaction commands accept an element reference from `describe-screen`.

#### `mm click <ref>`

Clicks an element. Waits for it to become visible, then clicks. The `--timeout` flag covers the **entire operation** (visibility wait + click action combined). Default: 15s.

```
mm click e3
mm click --testid end-accessory --within "testid:account-list-item/0"
mm click --testid onboarding-complete-done --timeout 60000
```

Use `--within` to scope the target inside a parent element. Values use the format `testid:<id>`, `selector:<css>`, or a bare a11y ref (`e5`). With a ref target (`mm click e7 --within ...`), the ref already identifies one element, so `--within` only checks that it is inside the parent; when it is on the page but outside the parent, the command fails at once with `Ref e7 is not inside the within element`.

If the page closes after clicking (e.g., confirmation popup), the response includes `pageClosedAfterClick: true` — this is normal, not an error.

**Browser hidden checkbox or radio:** toggles often keep the real `<input type="checkbox">` (and its test id) at 1×1 pixel under decorative elements, for example `mm click --testid basic-functionality-toggle`. When the target is such an input and it has one label (a wrapping `<label>` or `<label for="<id>">`), the label is clicked instead, which toggles the input, and the response includes `clickedLabel: true`. A hidden input without a label, or whose label has a link or button inside (for example "I agree to the terms"), is clicked as before.

**Mobile:** before tapping, the device hit-tests the tap point (iOS; Android with device-mcp 0.9.0 and later). When another element is on top of the target (the keyboard, a sheet, an overlay), nothing is tapped and the click fails with `MM_TARGET_OBSCURED`; the message names the covering element. A target outside the screen fails with `MM_TARGET_NOT_VISIBLE` (run `mm scroll-to-element` first). `--dismiss-keyboard` closes the keyboard when it is the cover and taps once more (the result has `keyboardDismissed: true`). With an observation (not `--observe none`) the result has `screenChanged`: `false` means the screen looks the same as before the click; that is normal for some taps (the open tab) but a hint for a button that should navigate. `true` does not prove that the app navigated: a small change, such as the tapped button's press feedback, also makes it `true`. To confirm a new screen, check for its test ID (see "the first visit to a tab can return the old screen" above). `screenChanged` is left out when there is no earlier screen to compare with: the first click after `mm launch`, unless `mm describe-screen` or another call that returned an observation ran in between.

```
mm click --testid log-in-button --dismiss-keyboard
```

**Target not found:** without `--timeout`, when the target is not there after 2s, the click fails at once with `MM_TARGET_NOT_FOUND` instead of waiting for the whole 15s (browser: `Selector [data-testid="x"] (testId:x) matched 0 elements after 2000ms`; mobile: `Target testId:x is not on the screen after 2000 ms. Nothing was tapped.`). Check the testId or selector with `mm describe-screen`. With `--timeout`, the click waits that long for the element to appear, so pass one when the screen is still loading (`mm click --testid confirm --timeout 30000`). On mobile, a target that is still missing then fails with the same code. A mobile snapshot can take longer than 2s, so the fast failure can take one snapshot longer.

**Timeout behavior:** If the click times out, `MM_CLICK_TIMEOUT` is returned. On the browser the message ends with the last step Playwright logged, which says why: `locator resolved to hidden <input .../>` (the element is hidden; click its visible label or wrapper), `<div class="..."> intercepts pointer events` (another element covers it; close it first) or `element is not enabled`. The click may still complete in the background — run `mm describe-screen` to verify current state before retrying.

#### `mm type <ref> <text>`

Types text into an input field. **Clears the field first**, then sets the new value (uses Playwright's `fill()`). No `clearFirst` flag needed — clearing is always implicit. Accepts `--timeout <ms>` to set the total time budget for the visibility wait + fill operation. Default: 15s.

```
mm type e5 "0x1234abcd..."
mm type e5 "0x1234abcd..." --timeout 10000
```

On mobile, a target that is not on the screen fails like `mm click`: after about 2s with `MM_TARGET_NOT_FOUND` without `--timeout`; with `--timeout`, after waiting that long for it to appear.

On the browser, a read-only or disabled field fails at once with `MM_ELEMENT_NOT_EDITABLE` (`element is not editable (readonly): <target>` or `(disabled)`) instead of waiting for the timeout. To check that a field is read-only, `mm type` into it and expect this error, or read the flags with `mm inspect`.

#### `mm get-text <ref>`

Reads the text content of an element. Returns the inner text, target descriptor, and character length. Useful for asserting visible values without screenshots. Categorized as read-only (no observations in response). Accepts `--timeout <ms>` to set the total time budget. Default: 15s.

```
mm get-text e5
mm get-text --testid balance-amount
mm get-text --testid amount --within "testid:tx-row"
mm get-text --testid balance-amount --timeout 5000
```

Returns: `text` (string content), `target` (descriptor like `testId:balance-amount`), `length` (character count).

#### `mm inspect <ref>`

Reads an element's attributes, its `disabled` and `readOnly` flags, and computed styles, so that styling can be checked with values instead of by eye from a screenshot. Browser only; read-only (no observations in response). Accepts `--styles <prop,prop>` (default: `color,background-color,opacity,cursor`), `--timeout <ms>` (default: 15s) and `--within <scope>`.

```
mm inspect e5
mm inspect --testid nickname-input --styles color,opacity
mm inspect --testid address-input --within "testid:account-details" --styles color,opacity,background-color
```

Returns: `target`, `tagName`, `attributes` (every attribute, by name), `disabled` (native, fieldset or `aria-disabled`), `readOnly` (`readonly` property or `aria-readonly="true"`), `styles` (computed value of each requested property, keyed as requested; `''` for unknown properties), `effectiveOpacity` (the element's opacity times that of every ancestor, so a field faded by a parent shows it).

To check that a field "is not faded", inspect it and the field the plan compares it to (e.g. the Nickname field) with the same `--styles`, and compare the values: `styles.color`, `styles.opacity` and `effectiveOpacity` should match. Do not compare against unrelated text. Prefer `mm inspect` over `mm cdp Runtime.evaluate` for attributes and styles.

#### `mm wait-for <ref>`

Blocks until an element becomes visible, and returns as soon as it is. Default timeout: 15s. Use it instead of `sleep` whenever you wait for the UI.

```
mm wait-for e7 [--timeout <ms>]
mm wait-for --testid confirm-btn --within "testid:dialog-container"
mm wait-for --selector "text=Copied"
mm wait-for --testid loading-skeleton --gone
```

On the browser, `--selector` takes any Playwright selector, so `text=<text>` waits for visible text (a toast, a status message). The text match is case-insensitive and matches a substring; use `text="<text>"` with quotes for an exact match.

`--gone` waits until the element is absent instead: not on the screen, or (browser) hidden. A target with several elements is gone when none of them is visible. It returns `{"found":false,"gone":true,...}` as soon as it is absent, after one read when it is already absent, and fails with `MM_WAIT_TIMEOUT` (exit 5) when it is still there at the timeout. Use it instead of `sleep` or a `describe-screen` loop to wait for a spinner, skeleton, toast or sheet to go away. On mobile it reads the screen every 500 ms, with the same exact test ID and ref matching as `wait-for`. A typo in the test ID, `--within` or `--frame` also counts as gone, and so does a browser ref whose element was re-mounted or changed its text, so check the target with `mm describe-screen` while it is on the screen, and wait for a spinner or skeleton by `--testid` or `--selector`, not by ref. The result's `wasPresent` says whether the target was seen before it went (mobile: in any read) and is `false` for a target that was never there; on mobile, a result with `warnings` came from a partial device read (see Mobile `warnings`), in which the element may only be missing: confirm with `mm screenshot` before you rely on it. To catch a target that is still mounting, add `--min-wait <ms>`: an absent target is polled up to that long to appear first, and if it never appears the result is still `wasPresent: false`.

#### `mm wait-for-notification`

Waits for the extension notification popup to appear within a timeout. Returns the notification page URL.

```
mm wait-for-notification [--timeout <ms>]
```

#### `mm scroll-to-element <ref>`

Scrolls until the target element is visible. Use it instead of scrolling with `mm cdp` scripts.

- **Browser:** waits for the element (default timeout 15s), then scrolls it into view, including inside a scrollable container. Supports `--timeout` and `--within`. The element must be in the DOM: a virtualized list that renders rows only when they come near the viewport cannot be scrolled to this way.
- **Mobile:** swipes until the element is inside the viewport (being in the UI tree is not enough; React Native keeps off-screen rows in the tree), so a following `click` can tap it. Returns `{scrolled, swipes, inViewport, bounds}`. `--direction auto|down|up` is the content direction (`down` reveals content below); the default `auto` picks it from where the element is. `--maxAttempts <n>` caps the swipes (default 10). `--within` is not supported. Errors: `MM_TARGET_NOT_VISIBLE` (found but still outside the viewport after `--maxAttempts` swipes or at the end of the list; the message has its last frame), `MM_TARGET_NOT_FOUND` (never in the UI tree).

```
mm scroll-to-element --testid import-token-button
mm scroll-to-element --testid row --within "testid:token-list"
mm scroll-to-element e12                         # mobile: auto direction
```

Playwright's `click` already scrolls its target into view, so you do not need this before `mm click`. Use it to bring an element into view before a screenshot, or to reach content further down a list.

#### `mm hover <ref>` / `mm unhover`

`mm hover` moves the pointer over an element, so its hover state shows (a tooltip, a popover, a highlighted row, a hover-only button). It waits for the element, scrolls it into view and checks that nothing covers it, like `mm click`. Browser only. Accepts `--timeout <ms>` (default: 15s) and `--within <scope>`. `mm unhover` moves the pointer off the page: the hovered element loses its hover state and no other element gets one.

```
mm hover --testid account-menu-icon
mm hover --testid address-row --within "testid:multichain-address-rows-list"
mm screenshot --name address-row-hovered
mm unhover
mm screenshot --name address-row-idle
```

The pointer stays where `mm hover` left it until the next hover, click or `mm unhover`, so take the screenshot right after the hover. Use these instead of `mm cdp Input.dispatchMouseEvent` with coordinates: they target the element, not a point that moves with the layout. A target that does not appear, or stays covered, fails with `MM_WAIT_TIMEOUT`; other failures return `MM_HOVER_FAILED`.

#### `mm set-viewport <width> <height>` / `mm reset-viewport`

`mm set-viewport` resizes the active page's viewport in CSS pixels (width 100–7680, height 100–4320), for example to check a layout at a narrow width. The size stays across reloads and navigations of that page, until `mm reset-viewport` restores the size the page had before the first `mm set-viewport`. It applies to the active page only: switch tabs, and the other tab keeps its own size. Browser only.

```
mm set-viewport 360 640
mm screenshot --name narrow
mm reset-viewport
```

Returns: `set-viewport` gives `width`, `height` and `original` (the size before the first change); `reset-viewport` gives `reset` (`false` when `set-viewport` was not used on the page, nothing changed) and `viewport`. Use these instead of `mm cdp Emulation.setDeviceMetricsOverride`. Failures return `MM_VIEWPORT_FAILED`.

#### `mm clipboard`

Reads from or writes to the system clipboard via Chrome DevTools Protocol. Useful for pasting seed phrases or copying addresses.

```
mm clipboard read
mm clipboard write "0x1234abcd..."
```

### Navigation

#### `mm navigate <url>`

Opens a new tab and navigates to the given URL.

```
mm navigate https://app.uniswap.org
```

#### `mm navigate --route <route>`

Changes the route of the Extension tab and makes it active (`home.html#<route>`, same page, no reload); a leading `/` is optional. Use it instead of `mm cdp Runtime.evaluate 'location.hash=...'`.

```
mm navigate --route /settings
```

#### `mm navigate-home`

Navigates the extension tab to the wallet home screen.

```
mm navigate-home
```

#### `mm navigate-settings`

Navigates the extension tab to the settings page.

```
mm navigate-settings
```

#### `mm reload`

Reloads the active page and keeps its URL (including the hash route), so you stay on the same screen. Use it after adding or changing a network mock: the Extension caches API data (e.g. Activity) in memory, and only a reload makes it fetch again. `mm navigate-home` does not clear that cache, because going to `home.html` from `home.html#/...` only changes the hash. Refs from before the reload are stale; use the observation in the response or run `mm describe-screen`.

```
mm reload
```

#### `mm switch-to-tab`

Switches the active page to a tab matching a given role or URL prefix. Supports a positional role as the first argument.

```
mm switch-to-tab dapp
mm switch-to-tab --role extension
mm switch-to-tab --url https://app.uniswap.org
```

#### `mm close-tab`

Closes a browser tab matching a given role or URL. Falls back to the extension tab if the active tab is closed.

```
mm close-tab --role dapp
mm close-tab --url https://app.uniswap.org
```

### State & Context

#### `mm get-state`

Returns extension state and tracked tabs without the full a11y tree.

```
mm get-state
```

Returns: `state` (extension state) and `tabs` (active + tracked tabs with roles and URLs). This is the only way to read app state — observations do not include it.

On mobile, the app's state capability reads the state from the running app (`source: "app"`): `isUnlocked`, `currentScreen`, the selected account (shortened) and `chainId`; it never returns balances. `describe-screen` reads the same `state`. To answer "unlocked? which screen? which account or chain?", use `mm get-state`: it is much cheaper than `describe-screen` or a `mm cdp` script. When the app cannot be read (JS still loading after launch or reload, Metro stopped, app not attached), the state is partial (`source: "stub"`) with a `hint`: fields that were not read are omitted, not guessed. `launch` on iOS usually returns `source: "stub"` because the JS is still loading; run `mm get-state` once the app is up.

#### `mm get-context`

Returns the current environment context (`e2e` or `prod`), session status, available capabilities, and whether context switching is allowed.

```
mm get-context
```

#### `mm set-context`

Switches the session environment between `e2e` and `prod` modes. Blocked while a session is active — run `mm cleanup` first.

```
mm set-context <e2e|prod>
```

### Contracts (E2E only)

#### `mm seed-contract <name>`

Deploys a single smart contract to the local Anvil chain by name. Requires `ContractSeedingCapability`.

```
mm seed-contract hst
mm seed-contract piggybank --hardfork london
```

| Flag                | Description                        |
| ------------------- | ---------------------------------- |
| `--hardfork <fork>` | EVM hardfork to use for deployment |

#### `mm seed-contracts <names...>`

Deploys multiple smart contracts in sequence.

```
mm seed-contracts hst nfts piggybank
```

#### `mm get-contract-address <name>`

Looks up the deployed address of a contract by name.

```
mm get-contract-address hst
```

#### `mm list-contracts`

Lists all contracts deployed in the current session with addresses and timestamps.

```
mm list-contracts
```

### Batch Execution

#### `mm run-steps <json>`

Executes multiple tool invocations in sequence from a JSON array. Each step specifies a tool name and arguments.

```
mm run-steps '{"steps":[{"tool":"click","args":{"a11yRef":"e3"}},{"tool":"wait_for","args":{"a11yRef":"e5"}}]}'
```

Supports `stopOnError` (halt on first failure) and returns per-step results with timing. A top-level `observe` (`none` / `diff` / `full`, default `diff`) sets the observation collected after the batch; see `run_steps` and `observe` above. Use `batchTimeoutMs` (1000–30000 ms) to set an overall deadline — it is checked between steps, so the step in progress always finishes with its own timeout; when the deadline is exceeded, remaining steps are marked as skipped and partial results are returned. The daemon queue and the CLI wait for the deadline plus the slowest step's own timeout, so the call never aborts mid-step with `MM_QUEUE_TIMEOUT`; without `batchTimeoutMs` it keeps the daemon queue default (30 s, or 180 s when the host sets it). The summary includes a `skipped` count alongside `succeeded` and `failed`.

Tool aliases are supported in steps: `navigate_home` / `navigate-home`, `navigate_settings` / `navigate-settings`, and `navigate_notification` / `navigate-notification` resolve to `navigate` with the appropriate `screen` argument. You can also use `ref` as shorthand for `a11yRef` in step args and within targets.

### Advanced

#### `mm mock-network add '<json-rule-or-config>'`

Adds targeted route mocks during an active session. Each rule specifies an HTTP method, URL pattern (exact or glob), and either a mocked response or a `record` opt-in.

```bash
mm mock-network add '{"id":"mock-balance","method":"GET","url":"https://api.example.com/v1/balance","response":{"json":{"balance":"100"}}}'
```

A rule object requires `id`, `method` and `url`, plus at least one of `response` or `record`:

| Field              | Description                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | Stable identifier — adding a rule with an existing id replaces it                                                                |
| `method`           | HTTP method to match (e.g., `GET`, `POST`)                                                                                       |
| `url`              | Absolute URL or URL glob (e.g., `https://api.example.com/**`)                                                                    |
| `response`         | Mocked response. Omit it to forward the real request unchanged and only record it; `record` is then required                     |
| `response.status`  | HTTP status code (default: 200)                                                                                                  |
| `response.json`    | JSON response body (mutually exclusive with `body`)                                                                              |
| `response.body`    | Text response body (mutually exclusive with `json`)                                                                              |
| `response.headers` | Additional response headers (optional; keys are normalized to lowercase and can override defaults like `content-type`)           |
| `record`           | Optional. Records details of the requests this rule matches. Off by default. See [Record request bodies](#record-request-bodies) |

Response header names must be HTTP tokens such as `x-note`, and values must not contain CR, LF or NUL.

You can also pass an array of rules or an object with a `routes` array:

```bash
mm mock-network add '[{"id":"r1","method":"GET","url":"https://a.com/x","response":{"json":{}}},{"id":"r2","method":"POST","url":"https://a.com/y","response":{"json":{}}}]'
mm mock-network add '{"routes":[...]}'
```

Unmatched same-origin requests are continued unchanged. A rule with `record` and no `response` matches the real request, records it, and forwards it unchanged with the real response. `matched: true` means a rule matched, whether it mocked the response or forwarded it. The record gets the real `status` once the response arrives (within 5 seconds); otherwise `status` is left out. A forwarded request of the offscreen document or a snap never gets a `status`: read it with `mm network`. This is the way to capture real traffic such as Segment batches, quotes or RPC calls without inventing a response:

```bash
mm mock-network add '{"id":"token-list","method":"GET","url":"https://token.api.cx.metamask.io/**","record":{"body":true}}'
```

A mock only affects requests made after it is added. Data the Extension already fetched stays cached in memory, and waiting or going Home and back does not fetch it again. So:

- Add mocks before you first open the screen that uses them.
- After you add, change or clear a rule for data that is already loaded, run `mm reload`, then check `mm mock-network requests` for a hit.

Rules apply to requests from four contexts: pages (`page`: tabs, popup, dapps), the Extension service worker (`sw`), the MV3 offscreen document (`offscreen`), and the iframes it runs snaps in (`iframe`: each snap job, such as a Tron or Solana snap calling the security alerts API, runs in its own `snaps/index.html` iframe). `add` and `list` report where the rules intercept requests now:

```json
{ "contexts": ["page", "sw", "offscreen"], "pending": ["iframe"] }
```

- `pending: ["iframe"]` is normal while no snap runs. Each new snaps iframe is intercepted before its first request, so a rule added before the snap starts covers it. Check `list` again after the flow: `iframe` is in `contexts` while a snap iframe is open.
- `offscreen` in `pending` means the offscreen document is not running or could not be attached; its requests and its snaps' requests are then not mocked. The offscreen document is recreated when the service worker restarts, and the rules apply to the new one.
- Both lists are empty when there are no rules.
- The JSON `POST` of a snap is preceded by a CORS preflight (`OPTIONS`). For a rule with a `response`, the preflight is answered for you; preflights are never recorded. In every context, an `OPTIONS` rule never sees a preflight, only plain `OPTIONS` requests.
- If the mocked response of an offscreen document or snap request cannot be sent, the request goes to the real server. Its record keeps `matched: true` but has no `status`, and `mockError` gives the reason.

##### Record request bodies

Add `record` to a rule to keep the body (and optionally the headers) of each request the rule matches. Keep `response` when the flow needs a mocked response; leave it out to record the real request and forward it unchanged. Use it to check what the Extension sent, for example which analytics events went to Segment:

```bash
# Mock the response and record what the Extension sent.
mm mock-network add '{"id":"segment","method":"POST","url":"https://api.segment.io/**","response":{"json":{"success":true}},"record":{"body":true}}'
# Record the real request and response without mocking them (quotes, token API, RPC).
mm mock-network add '{"id":"quotes","method":"GET","url":"https://bridge.api.cx.metamask.io/getQuote**","record":{"body":true,"headers":true}}'
# ...do the flow that should send the events...
mm mock-network requests --url api.segment.io --bodies
```

| Field                 | Description                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record.body`         | Record the request body. JSON is parsed. Other text is kept as text. Binary bodies record only their size                                                         |
| `record.headers`      | Record request headers. The values of `authorization`, `cookie` and any header with `token`, `secret`, `key` or `auth` in the name are replaced with `[REDACTED]` |
| `record.maxBodyBytes` | Bytes to keep per body (default 65536, max 524288). A longer body is cut and marked `"truncated": true`                                                           |

Secrets in bodies, such as Segment's `writeKey`, `password` or `apiKey`, are replaced with `[REDACTED]`, whatever the value type (string, array, object or number). A JSON body cut by `maxBodyBytes` keeps no value: it is recorded as `{"type":"json","size":N,"truncated":true}`. Raise `maxBodyBytes` to read it. JSON-like text that does not parse is recorded as `{"type":"text","size":N,"redacted":true}` with no value. Only matched requests are recorded with bodies. Misses never store a body. Each record has `context` (`page`, `sw`, `offscreen` or `iframe`), and `"serviceWorker": true` when the Extension's background service worker sent the request.

Segment sends events in batches, and production builds wait up to about 5 seconds before they send. If no batch shows up, wait and check again.

#### `mm mock-network clear`

Clears all route mocks and recorded requests.

```bash
mm mock-network clear
```

#### `mm mock-network list`

Lists currently active route mocks, with `contexts` and `pending` like `add`.

```bash
mm mock-network list
```

#### `mm mock-network requests`

Shows recorded matched and missed requests. URLs are redacted the same way as `mm network` records: credentials, key-like path segments (such as an Infura project ID) and sensitive query values are replaced with `[REDACTED]`, so a key never reaches the output.

```bash
mm mock-network requests [--limit <n>] [--url <glob-or-text>] [--bodies]
```

| Flag                   | Description                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `--limit <n>`          | Maximum number of recent records to return (applied after `--url`)                               |
| `--url <glob-or-text>` | Only return requests whose URL matches this glob (`*`, `**`) or, without `*`, contains this text |
| `--bodies`             | Include recorded bodies and headers. Only rules with `record` store them                         |

`--url` matches against the recorded (redacted) URL, as `mm network --url` does, so filter on a non-secret part of the URL (for example `esplora`); a filter that names a secret does not match. Without `--bodies` the output is the same as before: no bodies or headers. Each record has `context` (`page`, `sw`, `offscreen` or `iframe`: where the request came from), and `"serviceWorker": true` when the Extension's background service worker sent the request.

#### `mm cdp <method> [params-json] [--timeout <ms>] [--target page|sw|hermes|android-webview] [--fresh] [--url-filter <substr>] [--metro-port <p>] [--app-id <id>]`

Sends a raw Chrome DevTools Protocol command against the active session. This is an escape hatch for cases where structured tools are insufficient — e.g., evaluating JavaScript, enabling network tracking, or inspecting the DOM tree. For pointer hover use `mm hover` / `mm unhover`, and for the viewport size `mm set-viewport` / `mm reset-viewport`, not `Input.dispatchMouseEvent` or `Emulation.setDeviceMetricsOverride`. It dispatches through the active platform driver, so it works on **both** browser and mobile sessions — but the target runtime and available methods differ (see the table below). On mobile, `--target` selects between the React Native JS runtime (`hermes`, default) and a debuggable in-app Android WebView (`android-webview`). On the browser, `--target` selects the active page (`page`, default) or the Extension service worker (`sw`); browser commands share a persistent CDP session per target, and `--fresh` uses a one-shot session detached after the command.

```bash
# Browser — page (default)
mm cdp Runtime.evaluate '{"expression":"document.title"}'
mm cdp Network.enable
mm cdp DOM.getDocument '{"depth":2}' --timeout 5000

# Browser — Extension service worker (the background where state lives)
mm cdp Runtime.evaluate '{"expression":"typeof globalThis.stateHooks","returnByValue":true}' --target sw

# Browser — one-shot session, detached after the command
mm cdp Runtime.evaluate '{"expression":"1+1","returnByValue":true}' --fresh

# Mobile (Hermes, default) — the session keeps the launch Metro port
mm launch --platform ios --metro-port 8085
mm cdp Runtime.evaluate '{"expression":"1+1","returnByValue":true}'

# Mobile (Hermes) — override the port for this call only
mm cdp Runtime.evaluate '{"expression":"1+1","returnByValue":true}' --app-id io.metamask --metro-port 8081

# Mobile (Android WebView) — drive the DOM of the in-app browser
mm cdp Runtime.evaluate '{"expression":"document.querySelector(\'#personalSign\').click()"}' --target android-webview
```

| Argument        | Description                                                                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<method>`      | CDP method name (e.g., `Runtime.evaluate`, `DOM.getDocument` on browser; `Runtime.evaluate`, `Debugger.enable` on mobile)                                                                                             |
| `[params-json]` | Optional JSON object with method-specific parameters                                                                                                                                                                  |
| `--timeout`     | Per-command timeout in ms (default: 30 000, max: 30 000)                                                                                                                                                              |
| `--target`      | Browser: `page` (default) or `sw` (Extension service worker). Mobile: `hermes` (default, RN JS runtime) or `android-webview` (in-app WebView DOM). Each platform rejects the other's targets with `MM_INVALID_INPUT`. |
| `--fresh`       | **Browser only** — run the command on a one-shot CDP session and detach it afterwards instead of the persistent session.                                                                                              |
| `--url-filter`  | **`--target android-webview` only** — select the WebView page whose URL contains this substring.                                                                                                                      |
| `--metro-port`  | **Mobile (Hermes) only** — override the Metro inspector proxy port for this call. Defaults to the launch `--metro-port`, then `HERMES_METRO_PORT`, then 8081. Ignored on browser.                                     |
| `--app-id`      | **Mobile (Hermes) only** — override the expected app bundle identifier for this call. Ignored on browser.                                                                                                             |

**Three CDP targets:** the same command reaches different runtimes.

| Aspect            | Browser (Playwright)                                                                             | Mobile — Hermes (`--target hermes`, default)                                                     | Mobile — Android WebView (`--target android-webview`)                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Target            | The active page or the Extension service worker (`--target sw`), each on a persistent session    | The app's Hermes JS engine, via Metro's inspector proxy (needs a DEBUG build with Metro running) | The web page inside a debuggable in-app Android WebView, via adb (needs `setWebContentsDebuggingEnabled(true)`) |
| Available domains | Full Chrome surface (`Runtime`, `DOM`, `Network`, `Page`, …)                                     | JS-engine subset only (`Runtime`, `Debugger`, `Log`, `HeapProfiler`) — no `DOM`/`Page`/`Network` | Full Chrome surface (`Runtime`, `DOM`, `Network`, `Page`, `Input`)                                              |
| Use it for        | Web page DOM in the browser                                                                      | The React Native app's own JavaScript                                                            | The web page DOM inside the app's in-app browser                                                                |
| Blocked methods   | `Browser.close`, `Target.closeTarget`, `Target.disposeBrowserContext`, `Browser.crashGpuProcess` | `Runtime.terminateExecution`, `Inspector.detached`                                               | `Browser.close`, `Target.closeTarget`, `Target.disposeBrowserContext`, `Browser.crashGpuProcess`                |
| Result shape      | Standard CDP response                                                                            | `Runtime.evaluate` nests the value at `result.result.value`                                      | `Runtime.evaluate` nests the value at `result.result.value`                                                     |

Browser commands share one persistent CDP session per target, so a domain enabled by one call (e.g. `Network.enable`) stays enabled for the next calls on the same target. An event subscription owns the domains it enables on a target. While it holds one, `<Domain>.enable` with no params (or the subscription's own params) succeeds without sending anything, since the domain is already enabled, and returns `{}`; `<Domain>.enable` with other params and `<Domain>.disable` are refused with `MM_CDP_BLOCKED`, because they would change or stop the subscription's events. Use `--fresh` for a command that must run on its own session, detached afterwards. After an Extension service-worker restart the stale session is dropped and the next call re-attaches.

On mobile, `cdp` and `hermes-targets` use the Metro port the session was launched with (`mm launch --metro-port`, else the port the consumer's launch resolved), then the `HERMES_METRO_PORT` env var, then 8081. A per-call `--metro-port` / `--app-id` overrides it for that call only. The session keeps one Hermes connection for its Metro port and app id and reuses it across calls. A mobile failure names the Metro port it used.

Blocked methods return `MM_CDP_BLOCKED` on either platform; other failures return `MM_CDP_FAILED` (on mobile the underlying `HERMES_*` code is preserved in the message). Each platform rejects the other platform's `--target` values with `MM_INVALID_INPUT`. The tool returns no observation by default — pass `--observe full` (or run `describe-screen`) to re-sync if the call changed runtime/page state.

#### `mm hermes-targets [--all] [--metro-port <p>] [--app-id <id>]`

**Mobile only.** Lists and diagnoses the debuggable Hermes targets Metro currently exposes, reporting which target would be chosen or why selection is ambiguous. Use it to confirm Metro is running and the app is registered. Pass `--all` to bypass the appId filter and discover the real appId. It uses the session's Metro port (the launch `--metro-port` or the consumer's) unless `--metro-port` overrides it, and reports `sessionMetroPort`, the pinned `logicalDeviceId` (`pinnedDeviceId`), whether the persistent connection is open (`connected`), and the session `deviceId`.

```bash
mm hermes-targets
mm hermes-targets --all
```

### Session events

From `mm launch` on, the daemon records events from every page, the Extension's background service worker, the MV3 offscreen document and its snaps iframes into one buffer per session. `mm logs` and `mm network` read it. All kinds share one cursor (`seq`), so one `mark` covers both. Traffic during `mm launch` itself (for example self-onboarding) is not recorded. On mobile, `mm events` and `mm logs` read the console of the app's Hermes runtime (see [`mm logs` on mobile](#mm-logs-on-mobile)); `mm network` returns `MM_TOOL_NOT_SUPPORTED_ON_PLATFORM`.

#### `mm events mark`

Returns `{ cursor, summary }`. Take it at the start of a flow.

#### `mm events clear [--kind console|network]`

Empties the buffer (one kind or all). The cursor keeps counting, so older cursors stay valid.

`summary` is `{ startedAt, seq, counts: { console, network }, dropped: { console, network }, captureErrors, lastCaptureError? }`. `startedAt` (epoch ms) changes when the session is relaunched; `seq` then starts at 1 again. Every appended record and every settled network request (a request that ended) takes the next `seq`, so `seq` can skip values. The buffer keeps the newest 1000 console and 2000 network records; older ones are dropped and counted. `captureErrors` counts the times the session could not listen to a page or the service worker (for example a target that did not answer within 5 s, or a domain that could not be enabled); `lastCaptureError` is the newest one, redacted. On mobile it also counts a lost Hermes connection and an uncaught-error wrapper that could not be installed within 60 s of a reload. When it grows during a flow, events of that target can be missing. A call that starts the recording waits at most 5 s for a target that does not answer.

#### `mm logs [--cursor <n> | --since <iso|epoch-ms>] [--limit <n>] [--grep <regex>]`

Console errors and uncaught exceptions of every page, the Extension service worker, the offscreen document and its snaps iframes. Returns `{ records, cursor, hasMore, gap, summary }`, oldest first (default 500, max 2000 per read). While `hasMore` is true, read again with the returned `cursor`. `gap: true` means records after your cursor were dropped (buffer full), or your cursor is from an earlier session (it is above the newest `seq` of this one; the read then starts from the oldest record). `--grep` is a case-sensitive JavaScript regular expression of at most 256 characters. The pattern runs in the daemon, so avoid patterns with nested quantifiers such as `(a+)+`. A value that starts with `--` is read as a missing flag value; escape it, for example `--grep '\-\-x'`.

```json
{
  "seq": 14,
  "t": 1795430400123,
  "target": {
    "kind": "sw",
    "id": "A51F9577…",
    "url": "chrome-extension://…/scripts/app-init.js"
  },
  "level": "error",
  "text": "Fetch failed: https://mainnet.infura.io/v3/[REDACTED]",
  "location": "chrome-extension://…/scripts/app-init.js:10:5"
}
```

`target.kind` is `page`, `sw`, `offscreen` (the MV3 offscreen document), `iframe` (a snaps iframe of the offscreen document; its `url` is empty until the iframe loads) or `hermes` (mobile). Uncaught exceptions have `"uncaught": true`. `text` (console arguments, error messages and stacks, uncaught exceptions) is cut at 2000 characters and redacted only for URLs, JWTs, `Bearer` values and sensitive property names in object previews (`privateKey`, `mnemonic`, `password`, …); a secret in free text, such as `new Error('… password hunter2')`, is not detected. `t` is the CDP time of the message (epoch ms).

Only `error` (including `console.assert` and uncaught exceptions) is recorded by default. `mm logs configure --levels error,warning` records more levels from then on, for this session (`warn` is accepted as `warning`). Non-error objects and arrays are rendered from their CDP preview (`{message: 'User rejected', chainId: 1}`, `[1, 2]`); a named property of an array prints as `name: value`, and a sensitive property name prints `[REDACTED]`. A leading format string fills `%s`, `%d`, `%i`, `%f`, `%o`, `%O`, `%c` from its arguments. `mm logs configure` accepts only `--levels <list>`: any other flag or a second `--levels` is a usage error.

#### `mm logs` on mobile

On iOS and Android dev builds (with Metro), `mm logs` records `console.*` calls of the app's Hermes runtime from `mm launch` on, using the same output shape, levels, limits, `--grep` and redaction as the browser, with `target: { kind: "hermes", id: <Metro target id>, url: "" }`.

- **Uncaught errors:** an observe-only wrapper of `ErrorUtils` reports each error to the daemon and calls the app's handler unchanged, producing one record with `"uncaught": true` (and `"fatal": true` when React Native passed `isFatal`; the app's own handler may still swallow the error, as MetaMask does for Ledger and Keystone errors, so `fatal` does not always mean a red box).
- **Reloads and reconnects:** recording continues across JS reloads (`DevSettings.reload()`, Metro reload) with no reload marker, and the wrapper reinstalls once the new bundle runs (errors before then still appear from `console.error` without `uncaught`). Lost Metro connections reconnect and increment `summary.captureErrors`.
- **Overhead and `Runtime`:** while a session is open, the app serializes every `console.*` call with previews, like an open DevTools; `mm cdp Runtime.disable` on the session connection is refused with `MM_CDP_BLOCKED`.
- **Not captured:** native crashes and native logs (use `mm device-logs`), pre-connect Hermes replays, messages sent while disconnected, and release builds without Metro.

#### `mm network [--cursor <n> | --since <iso|epoch-ms>] [--limit <n>] [--url <glob|text>] [--errors] [--settled]`

HTTP(S) requests of every page, the Extension service worker (gas, security alerts, bridge, RPC: most Extension traffic comes from the worker), the offscreen document and its snaps iframes (`target.kind` as in `mm logs`). It only listens: it never mocks, blocks or changes a request, and it stores no bodies (use `mm mock-network` for that). One record per request, created when it starts and updated in place when it ends; it keeps its first `seq` and gets a `settledSeq` when it ends. Same paging as `mm logs`, plus `stats: { pending, ignored, rpcErrorsSkipped }`. A request whose page, worker, offscreen document or iframe goes away before it ends (the offscreen document goes away when it is recreated) is finalized with `failure: "target closed"`; one dropped from the pending limit is finalized with `failure: "abandoned"`.

```json
{
  "seq": 6,
  "settledSeq": 11,
  "t": 1795430400608,
  "target": {
    "kind": "sw",
    "id": "A51F9577…",
    "url": "chrome-extension://…/scripts/app-init.js"
  },
  "method": "POST",
  "url": "https://mainnet.infura.io/v3/[REDACTED]",
  "type": "fetch",
  "status": 200,
  "ms": 42,
  "rpcMethods": ["eth_call"],
  "rpcError": { "code": -32000, "message": "execution reverted" }
}
```

| Field        | Description                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `settledSeq` | Position when the request became final: it ended, with its `rpcError` read when configured. Absent while pending                                                                     |
| `t`          | Request start, epoch ms                                                                                                                                                              |
| `url`        | Redacted: API keys in the host or path (such as Infura IDs), credentials, and `key`/`token`/`apiKey`-like params                                                                     |
| `type`       | `fetch`, `xhr`, `document`, `script`, …                                                                                                                                              |
| `status`     | HTTP status. Absent while pending and when the request failed before a response; a request that fails after its response keeps it                                                    |
| `ms`         | Start to end of the response or the failure. Absent while pending                                                                                                                    |
| `failure`    | Set when the request fails, before or after its response: for example `net::ERR_ABORTED`, `net::ERR_NAME_NOT_RESOLVED`, `net::ERR_FAILED (cors: …)`, `target closed`, or `abandoned` |
| `rpcMethods` | JSON-RPC methods of the request body; always an array (a batch lists its methods in order)                                                                                           |
| `rpcError`   | `{ code, message }` of a JSON-RPC error response. Only after `mm network configure --rpc-errors`                                                                                     |

`--url` takes a glob (`*`, `**`) or plain text the URL must contain. `--errors` keeps status >= 400, `failure` and `rpcError`. Only `http(s)` requests are recorded (`stats.ignored` counts the rest). A redirect gives one record per hop.

An unfiltered read returns every record in start order (`seq`), pending requests included, and the cursor moves past all of them. A filtered read (`--url`, `--errors`) returns only **settled** requests, in `settledSeq` order: a request may become a match only when it ends (a 404, a failure, an `rpcError`), so it is returned by the read that follows its end, once, even when it started before the cursor. `--settled` asks for that same settle-order read without a filter: at the end of a step, read `--settled --cursor <mark>` to get the final status of every request that finished since the mark, including ones started earlier; requests still open are not returned yet. An unsettled request is never returned by a filtered or `--settled` read, so a request that never ends never matches one. In every case `--since` compares the request start (`t`), not when it ended. A cursor from a filtered or `--settled` read continues reads of the same mode; for an unfiltered read, use a cursor from `mm events mark` or an unfiltered read.

`mm network configure --rpc-errors` reads the body of each JSON-RPC response (up to 64 KiB decoded, at most 8 at a time) and records its `error`; `stats.rpcErrorsSkipped` counts the bodies that were too large, too many at once or gone. The decoded size comes from `Network.dataReceived` when Chrome reports it; without those events the compressed `encodedDataLength` is used, which can undercount. `Network.enable` gets small response-buffer limits, since no bodies are kept otherwise. `--no-rpc-errors` turns it off.

The session holds `Network` and `Runtime` enabled on every page and on the service worker from `mm launch` on. `mm cdp Network.enable` (no params) still succeeds and sends nothing; `mm cdp Network.disable`, or a `Network.enable` with other params, is refused with `MM_CDP_BLOCKED`, because it would stop or change what `mm network` records. Use `--fresh` for those.

#### Per-flow recipe

```bash
mm events mark                          # {"cursor":120,"summary":{"startedAt":1795430400000,...}}
# ...run the flow...
mm network --settled --cursor 120       # final status of every request that ended since the mark
mm network --cursor 120                 # repeat with the returned cursor while hasMore is true
mm logs --cursor 120
```

Compare `summary.startedAt` of each read with the one from `mark`. If it changed, the session was relaunched: read again from `--cursor 0` and record a capture gap for the flow. Also record a gap when a read returns `gap: true`. Requests sent during `mm launch` itself are not recorded.

### Mobile device actions (iOS/Android only)

These commands require a mobile session (`mm launch --platform ios|android`). On a browser
session they return `MM_TOOL_NOT_SUPPORTED_ON_PLATFORM`. Element-targeting commands accept
the same `<ref>` / `--testid` / `--selector` targeting as `mm click`.

`mm scroll-to-element` also works on mobile; see Element Interaction.

#### `mm device-swipe --direction <up|down|left|right> [--startX <n>] [--startY <n>] [--distance <n>]`

Swipes the screen. Without coordinates, swipes from the screen center.

#### `mm long-press <ref> [--duration <ms>]`

Long-presses the target element (default press duration is the driver's default).

#### `mm tap-coordinates <x> <y>`

Taps raw screen coordinates, in `bounds` units (iOS points, Android pixels). Prefer element targeting when possible. For a position read from a screenshot, divide it by the screenshot's `scale` first (see `mm screenshot`).

#### `mm dismiss-keyboard`

Dismisses the on-screen keyboard. On Android it then checks that the keyboard is gone, and fails with `MM_DEVICE_ACTION_FAILED` when it is still shown.

#### `mm dismiss-alert [--accept]`

Dismisses a native OS alert. Pass `--accept` to accept it; omit to dismiss/cancel.

#### `mm get-alert-text`

Returns the text of a visible native alert (read-only).

#### `mm open-app <bundleId>` / `mm close-app <bundleId>`

Launches/foregrounds or terminates an app by bundle identifier (e.g. `io.metamask`).

#### `mm press-button <home|back|enter|lock>`

Presses a hardware/system button. Only `home`, `back`, `enter`, and `lock` are accepted.

#### `mm device-context list` / `mm device-context switch <name>`

Lists available native/webview contexts, or switches the active context. On **iOS** WebView contexts look like `WEBVIEW_1` (Appium backend). On **Android** a single `WEBVIEW` context appears whenever a debuggable in-app WebView is open; to drive that page's DOM use `mm cdp --target android-webview` (see [`mm cdp`](#mm-cdp-method-params-json---timeout-ms---target-hermesandroid-webview---url-filter-substr---metro-port-p---app-id-id)).

#### `mm device-clipboard read` / `mm device-clipboard write <text>`

Reads or writes the device clipboard. Distinct from `mm clipboard` (browser CDP).

#### `mm screen-recording start [--output <path>]` / `mm screen-recording stop`

Starts or stops an on-device screen recording. `stop` returns the recording path. When
`--output` is supplied it is sandboxed to the configured `artifactsDir`; paths that escape
it (absolute paths, `..` traversal) are rejected with `MM_INVALID_INPUT`.

#### `mm device-logs [--duration <seconds>] [--filter <text>]`

Fetches recent device logs, optionally scoped by duration and a text filter.

#### `mm generate-locators`

Returns ranked locator suggestions (identifier > label > text > type, with confidence)
for every interactive element on the current screen. Read-only — useful when authoring
mobile automation to pick stable selectors.

```bash
mm scroll-to-element e12
mm device-swipe --direction up --distance 400
mm open-app io.metamask
mm device-context switch WEBVIEW_1
mm device-logs --filter MetaMask --duration 30
```

## Element Targeting

Every interaction command (`click`, `type`, `get-text`, `inspect`, `wait-for`) needs a target. You must provide exactly ONE of:

| Method           | Format              | Stability                       | When to use                                          |
| ---------------- | ------------------- | ------------------------------- | ---------------------------------------------------- |
| **a11y ref**     | `e1`, `f1e2`, ...   | Ephemeral (per describe-screen) | Default — use refs from the latest `describe-screen` |
| **testId**       | `data-testid` value | Stable across sessions          | When you know the testId from earlier output         |
| **CSS selector** | Any CSS selector    | Fragile                         | Last resort fallback                                 |

**Prefer a11y refs.** They come directly from the accessibility tree and map to ARIA selectors, making them the most reliable for the current screen state.

## Error Codes

When a command fails, `mm` prints one JSON line on **stdout** and exits non-zero:

```json
{
  "ok": false,
  "error": {
    "code": "MM_TARGET_NOT_FOUND",
    "message": "...",
    "hint": "Run `mm describe-screen` to get fresh refs.",
    "retryable": false
  },
  "meta": { "totalMs": 512 }
}
```

`hint` (optional) says what to do next. `retryable: true` means you can run the same command again unchanged. It is never true for a click, type or request timeout: the action state is unknown, so check the screen first.

| Exit | Meaning                                                | Do                                                                    |
| ---- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| 0    | ok                                                     |                                                                       |
| 1    | anything else (internal, tool failure)                 | Read `error.message`                                                  |
| 2    | usage or validation; nothing ran                       | Fix the command                                                       |
| 3    | no session, daemon not running, daemon connection lost | `mm launch`; after `MM_DAEMON_CONNECTION_LOST` check the screen first |
| 4    | target not found or not actionable                     | `mm describe-screen`, then re-target / scroll / dismiss the keyboard  |
| 5    | timeout (click/type/request: action state unknown)     | `mm describe-screen` before any retry                                 |
| 6    | platform, device, Metro or Hermes not available        | Check the device, Metro and the build                                 |
| 7    | daemon version mismatch (reserved)                     |                                                                       |

Use `error.code` to decide what to do:

| Code                                | Meaning                                                                                  | Recovery                                                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `MM_NO_ACTIVE_SESSION`              | No browser session running                                                               | Run `mm launch` first                                                                                     |
| `MM_SESSION_ALREADY_RUNNING`        | Session already exists                                                                   | Run `mm cleanup` first, or use `--force`                                                                  |
| `MM_LAUNCH_FAILED`                  | Browser session launch failed                                                            | Check extension path and config; retry                                                                    |
| `MM_PAGE_CLOSED`                    | Page was closed unexpectedly                                                             | Normal after some confirmations; run describe-screen                                                      |
| `MM_BUILD_FAILED`                   | Extension build failed                                                                   | Check build logs; fix build errors and retry                                                              |
| `MM_DEPENDENCIES_MISSING`           | Required build dependencies not installed                                                | Run dependency install (npm/yarn) and retry build                                                         |
| `MM_TARGET_NOT_FOUND`               | Element ref/testId/selector not found                                                    | Run `mm describe-screen` to get fresh refs                                                                |
| `MM_WAIT_TIMEOUT`                   | Element didn't appear in time                                                            | Increase timeout or verify you're on the right screen                                                     |
| `MM_CLICK_FAILED`                   | Click failed after finding element                                                       | Element may be obscured; try waiting or scrolling                                                         |
| `MM_TARGET_OBSCURED`                | Mobile: another element (keyboard, sheet, overlay) covers the target; nothing was tapped | Keyboard: `mm dismiss-keyboard` or `mm click ... --dismiss-keyboard`. Overlay: close it first             |
| `MM_TARGET_NOT_VISIBLE`             | Mobile: target found but outside the screen                                              | `mm scroll-to-element <ref>`, then click                                                                  |
| `MM_CLICK_TIMEOUT`                  | Click action timed out (element found, click hung); state unknown                        | Run `mm describe-screen` to check if the click ran before you retry                                       |
| `MM_TYPE_FAILED`                    | Type failed after finding element                                                        | Element may not be an input; verify with describe-screen                                                  |
| `MM_TYPE_TIMEOUT`                   | Fill action timed out                                                                    | Run `mm describe-screen` to verify state; retry with `--timeout`                                          |
| `MM_ELEMENT_NOT_EDITABLE`           | Type target is read-only or disabled (browser; fails at once)                            | Expected when verifying a read-only field; otherwise check the target with `mm inspect`                   |
| `MM_INSPECT_FAILED`                 | inspect could not read the element (non-timeout)                                         | Run `mm describe-screen` and re-target; fall back to `mm cdp` only if it persists                         |
| `MM_HOVER_FAILED`                   | hover or unhover failed (non-timeout)                                                    | Run `mm describe-screen` and re-target                                                                    |
| `MM_VIEWPORT_FAILED`                | set-viewport or reset-viewport could not resize the page                                 | Run `mm describe-screen` to check the session; retry once                                                 |
| `MM_GETTEXT_FAILED`                 | getText operational failure (non-timeout)                                                | Element may be detached; run `mm describe-screen` and re-target                                           |
| `MM_GETTEXT_TIMEOUT`                | textContent action timed out                                                             | Retry with `--timeout`                                                                                    |
| `MM_CLIPBOARD_PERMISSION_DENIED`    | Clipboard permission denied by browser                                                   | Check browser permissions; try CDP approach                                                               |
| `MM_CLIPBOARD_LAVAMOAT_BLOCKED`     | Clipboard blocked by LavaMoat policy                                                     | Extension security policy blocks clipboard; use alternative input method                                  |
| `MM_CLIPBOARD_FAILED`               | Clipboard operation failed                                                               | Retry; check if page is still active                                                                      |
| `MM_NAVIGATION_FAILED`              | Navigation error or network failure                                                      | Check URL validity; retry once                                                                            |
| `MM_NOTIFICATION_TIMEOUT`           | Extension notification popup didn't appear                                               | Action may not have triggered a notification; check state                                                 |
| `MM_TAB_NOT_FOUND`                  | Tab role/URL not found                                                                   | Run `mm get-state` to see available tabs                                                                  |
| `MM_DISCOVERY_FAILED`               | Discovery tool failure                                                                   | Page may be loading; wait and retry                                                                       |
| `MM_SCREENSHOT_FAILED`              | Screenshot capture failure                                                               | Page may be in unstable state; retry after describe-screen                                                |
| `MM_STATE_FAILED`                   | State retrieval failed                                                                   | Session may be unstable; run `mm describe-screen`                                                         |
| `MM_CONTRACT_NOT_FOUND`             | Unknown contract name for seeding                                                        | See available contracts below                                                                             |
| `MM_SEED_FAILED`                    | Contract deployment failure                                                              | Check Anvil chain is running; verify contract name                                                        |
| `MM_CAPABILITY_NOT_AVAILABLE`       | Feature requires a capability not configured                                             | Check environment mode (e2e vs prod)                                                                      |
| `MM_CONTEXT_SWITCH_BLOCKED`         | Can't switch context with active session                                                 | Run `mm cleanup` first                                                                                    |
| `MM_SET_CONTEXT_FAILED`             | Context switch operation failed                                                          | Retry; check session state                                                                                |
| `MM_INVALID_INPUT`                  | Bad parameters                                                                           | Fix input and retry                                                                                       |
| `MM_INVALID_CONFIG`                 | Invalid configuration                                                                    | Check config file format and required fields                                                              |
| `MM_PORT_IN_USE`                    | Port already in use                                                                      | Stop conflicting process or let the daemon auto-allocate                                                  |
| `MM_UNKNOWN_TOOL`                   | Unknown tool name                                                                        | Check tool name spelling                                                                                  |
| `MM_INTERNAL_ERROR`                 | Internal server error                                                                    | Retry; if persistent, restart daemon with `mm stop && mm serve`                                           |
| `MM_BATCH_TIMEOUT`                  | `batchTimeoutMs` deadline exceeded                                                       | Remaining steps were skipped; check partial results                                                       |
| `MM_CDP_BLOCKED`                    | CDP method is blocked (destructive)                                                      | Use a different CDP method; blocked list differs by platform (see `cdp`)                                  |
| `MM_CDP_FAILED`                     | CDP command failed or timed out (mobile: `HERMES_*` code in message)                     | Check method/params; on mobile ensure a DEBUG build with Metro is running, then `mm hermes-targets --all` |
| `MM_HERMES_FAILED`                  | `hermes_targets` discovery failed (`HERMES_*` code in message)                           | Ensure a DEBUG build with Metro is running; run `mm hermes-targets --all` to diagnose                     |
| `MM_HERMES_NOT_AVAILABLE`           | `hermes_targets` used outside a mobile session                                           | Launch a mobile (iOS/Android) session first                                                               |
| `MM_DEVICE_ACTION_FAILED`           | A mobile device action failed                                                            | Check the target/args; ensure the device/emulator is responsive                                           |
| `MM_DEVICE_NOT_AVAILABLE`           | Mobile-only tool invoked without a mobile driver                                         | Launch a mobile (iOS/Android) session first                                                               |
| `MM_TOOL_NOT_SUPPORTED_ON_PLATFORM` | Tool gated off the active platform                                                       | Use the tool on its supported platform (browser vs mobile)                                                |
| `MM_DAEMON_NOT_RUNNING`             | No daemon, or it refused the connection                                                  | Run `mm launch`                                                                                           |
| `MM_DAEMON_CONNECTION_LOST`         | Connection failed after the request was sent (never resent by `mm`)                      | The action may have run: `mm describe-screen` before you retry                                            |
| `MM_REQUEST_TIMEOUT`                | The CLI stopped waiting for the daemon                                                   | Action state unknown: `mm describe-screen` before you retry                                               |
| `MM_QUEUE_TIMEOUT`                  | The daemon stopped the request before it finished; the action may have run               | Action state unknown: `mm describe-screen` before you retry                                               |
| `VALIDATION_ERROR`                  | Input failed the tool schema                                                             | Fix the arguments (exit 2)                                                                                |

## Available Contracts (E2E only)

These contracts can be deployed to the local Anvil chain via `seed_contract` / `seed_contracts`:

| Name                   | Type                                                |
| ---------------------- | --------------------------------------------------- |
| `hst`                  | ERC-20 token                                        |
| `nfts`                 | ERC-721 NFT                                         |
| `erc1155`              | ERC-1155 multi-token                                |
| `piggybank`            | Simple deposit contract                             |
| `failing`              | Contract that always reverts (for testing failures) |
| `multisig`             | Multi-signature wallet                              |
| `entrypoint`           | ERC-4337 EntryPoint                                 |
| `simpleAccountFactory` | ERC-4337 account factory                            |
| `verifyingPaymaster`   | ERC-4337 paymaster                                  |

## Daemon Model

- Daemon runs per project, state tracked in `.mm-server` at the project root
- Auto-starts on `mm launch` if not running
- Shuts down after 30 minutes of inactivity
- Logs to `.mm-daemon.log`. Each request line has the outcome and what the call acted on, for example `POST /tool/click 200 ok=false code=MM_CLICK_TIMEOUT testid=confirm-btn 15080ms` (a failed tool call still has status 200). `grep ok=false .mm-daemon.log` lists the failed calls of a run
- One tool executes at a time (requests are queued)
- Project resolution: `--project` flag → `MM_PROJECT` env var → current git worktree

## Workflow Examples

### Basic Interaction

```bash
mm launch --state default
mm describe-screen
# Response includes a11y nodes: [{ ref: "e1", role: "button", name: "Send" }, ...]
mm click e1
mm describe-screen
# Now on send screen — get new refs
mm type e3 "0.01"
mm click e5
mm cleanup --shutdown
```

### Transaction with Notification

```bash
mm launch --state default
mm navigate https://app.uniswap.org
mm describe-screen
# Interact with dApp...
mm click e4                    # triggers wallet popup
mm wait-for e2 --timeout 10000 # wait for confirm button in notification
mm click e2                    # confirm
mm describe-screen             # check result
mm cleanup --shutdown
```

### Running From a Parent Folder

```bash
# Set once — all subsequent mm commands target this project
export MM_PROJECT=/path/to/metamask-extension

mm launch --state default
mm describe-screen
mm click e1
mm cleanup --shutdown

# Or use --project per command
mm --project ../metamask-extension launch
mm --project ../metamask-extension describe-screen
```

## Project-Specific Commands

<!-- Consumer repos extend this section -->

## Project-Specific Workflow Examples

<!-- Consumer repos add examples here -->
