# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.18.0]

### Added

- feat: read the mobile app state through the consumer state capability in get_state, describe_screen and launch ([#152](https://github.com/MetaMask/client-mcp-core/pull/152))
- feat: add wait-for --gone to wait until a target is absent ([#148](https://github.com/MetaMask/client-mcp-core/pull/148))
- feat: add mm navigate --route for in-tab Extension route changes ([#151](https://github.com/MetaMask/client-mcp-core/pull/151))
- feat: report the mobile screenshot coordinate space (pointWidth, pointHeight, scale) ([#146](https://github.com/MetaMask/client-mcp-core/pull/146))
- feat: accept the cancun, osaka and amsterdam hardforks when seeding contracts ([#135](https://github.com/MetaMask/client-mcp-core/pull/135))

### Changed

- chore: bump @metamask/device-mcp to ^0.12.0 ([#153](https://github.com/MetaMask/client-mcp-core/pull/153))
- ci: migrate npm publishing to v8 ([#150](https://github.com/MetaMask/client-mcp-core/pull/150))

### Fixed

- fix: fail fast on an absent mobile target, and collect no observation after a failed call ([#147](https://github.com/MetaMask/client-mcp-core/pull/147))

## [0.17.0]

### Changed

- feat: mm logs on mobile (Hermes console errors and uncaught exceptions) ([#142](https://github.com/MetaMask/client-mcp-core/pull/142))
- feat: report truncated mobile trees as warnings ([#141](https://github.com/MetaMask/client-mcp-core/pull/141))

### Fixed

- fix: match mobile test IDs and refs exactly ([#143](https://github.com/MetaMask/client-mcp-core/pull/143))

## [0.16.1]

### Changed

- chore: bump @metamask/device-mcp to ^0.10.0 ([#134](https://github.com/MetaMask/client-mcp-core/pull/134))

### Fixed

- fix: stamp browser refs and read the new route after a navigation ([#131](https://github.com/MetaMask/client-mcp-core/pull/131))
- fix: wait up to --timeout for a missing screenshot selector ([#139](https://github.com/MetaMask/client-mcp-core/pull/139))
- docs: fix the chart iframe examples in SKILL.md ([#138](https://github.com/MetaMask/client-mcp-core/pull/138))
- fix: print help for mm <command> --help instead of running the command ([#137](https://github.com/MetaMask/client-mcp-core/pull/137))

## [0.16.0]

### Added

- feat: log what each tool call acted on in .mm-daemon.log ([#133](https://github.com/MetaMask/client-mcp-core/pull/133))

### Fixed

- fix: resolve --frame to the one iframe inside a wrapper element ([#130](https://github.com/MetaMask/client-mcp-core/pull/130))
- refactor: sort the routed CLI commands alphabetically ([#132](https://github.com/MetaMask/client-mcp-core/pull/132))
- fix: fail fast when a screenshot selector matches nothing ([#129](https://github.com/MetaMask/client-mcp-core/pull/129))
- fix: keep the Metro port the consumer resolved for cdp ([#128](https://github.com/MetaMask/client-mcp-core/pull/128))
- fix: reject bad CLI input before starting the daemon ([#126](https://github.com/MetaMask/client-mcp-core/pull/126))
- fix: refuse ambiguous mobile refs; tap unnamed and ambiguous refs by their bounds ([#127](https://github.com/MetaMask/client-mcp-core/pull/127))
- fix: redact URLs in mock-network request records ([#125](https://github.com/MetaMask/client-mcp-core/pull/125))

## [0.15.0]

### Added

- feat: `mm` sees and acts inside iframes on the browser, including cross-origin ones such as the candlestick chart ([#99](https://github.com/MetaMask/client-mcp-core/pull/99))
- feat: mock requests from snaps and the offscreen document in mm mock-network ([#117](https://github.com/MetaMask/client-mcp-core/pull/117))
- feat: add mm network, a passive request log for pages and the service worker ([#111](https://github.com/MetaMask/client-mcp-core/pull/111))
- feat: add mm logs for console errors from pages and the service worker ([#110](https://github.com/MetaMask/client-mcp-core/pull/110))
- feat: add a session event buffer with one cursor and mm events mark ([#109](https://github.com/MetaMask/client-mcp-core/pull/109))
- feat: deliver CDP events from pages and the service worker ([#107](https://github.com/MetaMask/client-mcp-core/pull/107))
- feat: persistent CDP sessions per target and mm cdp --target sw ([#90](https://github.com/MetaMask/client-mcp-core/pull/90))
- feat: one timeout budget for CLI, queue and action ([#89](https://github.com/MetaMask/client-mcp-core/pull/89))
- feat: record request bodies in mock-network ([#93](https://github.com/MetaMask/client-mcp-core/pull/93))

### Changed

- docs: wait for a slow first screen after a navigating tap on Android ([#112](https://github.com/MetaMask/client-mcp-core/pull/112))
- chore: bump @metamask/device-mcp to ^0.9.0 ([#116](https://github.com/MetaMask/client-mcp-core/pull/116))

### Fixed

- fix: accept the ref shorthand in run_steps for every target tool ([#114](https://github.com/MetaMask/client-mcp-core/pull/114))
- fix: mobile visible follows the tap rule for zero-height frames ([#115](https://github.com/MetaMask/client-mcp-core/pull/115))
- fix: mm click on a visually hidden checkbox or radio clicks its label instead of timing out ([#108](https://github.com/MetaMask/client-mcp-core/pull/108))
- fix: keep the launch Metro port for mobile cdp; persistent Hermes connection ([#91](https://github.com/MetaMask/client-mcp-core/pull/91))
- fix: retry a mobile observation while the screen is still tearing down ([#88](https://github.com/MetaMask/client-mcp-core/pull/88))

## [0.14.0]

### Added

- feat: add mm hover/unhover and mm set-viewport/reset-viewport ([#96](https://github.com/MetaMask/client-mcp-core/pull/96))
- feat: support mm scroll-to-element on the browser ([#87](https://github.com/MetaMask/client-mcp-core/pull/87))
- feat: report animationsSettled in observations and document mm wait-for instead of sleep ([#86](https://github.com/MetaMask/client-mcp-core/pull/86))
- feat: add mm reload ([#85](https://github.com/MetaMask/client-mcp-core/pull/85))
- feat: add mm inspect ([#84](https://github.com/MetaMask/client-mcp-core/pull/84))
- feat: let hosts set the artifacts directory via MM_ARTIFACTS_DIR ([#83](https://github.com/MetaMask/client-mcp-core/pull/83))
- feat: MM_TARGET_OBSCURED, click --dismiss-keyboard and screenChanged ([#77](https://github.com/MetaMask/client-mcp-core/pull/77))

### Changed

- chore: use fixed coverage floors instead of autoUpdate ([#101](https://github.com/MetaMask/client-mcp-core/pull/101))
- feat: structured CLI errors with distinct exit codes ([#78](https://github.com/MetaMask/client-mcp-core/pull/78))

### Fixed

- fix: say why a browser click failed instead of only "Click timed out" ([#95](https://github.com/MetaMask/client-mcp-core/pull/95))
- fix: tie describe-screen refs to their DOM node instead of role and name ([#94](https://github.com/MetaMask/client-mcp-core/pull/94))
- fix: log the outcome of each tool call in .mm-daemon.log ([#97](https://github.com/MetaMask/client-mcp-core/pull/97))
- fix: resend a CLI request only when the daemon refused the connection ([#79](https://github.com/MetaMask/client-mcp-core/pull/79))
- fix: scroll_to_element reports swipes and fails unless in the viewport ([#76](https://github.com/MetaMask/client-mcp-core/pull/76))
- fix: one device snapshot per mobile tap; parallel describe_screen reads ([#74](https://github.com/MetaMask/client-mcp-core/pull/74))
- fix: start the CLI faster; load device-mcp on first mobile use ([#73](https://github.com/MetaMask/client-mcp-core/pull/73))

## [0.13.1]

### Fixed

- ci: pin Node.js to 24.22.1 in .nvmrc ([#81](https://github.com/MetaMask/client-mcp-core/pull/81))

## [0.13.0]

### Added

- chore: bump @metamask/device-mcp to ^0.7.0 ([#72](https://github.com/MetaMask/client-mcp-core/pull/72))
- feat: dispose session-owned platform drivers on teardown ([#70](https://github.com/MetaMask/client-mcp-core/pull/70))
- chore: bump @metamask/device-mcp to ^0.6.0 ([#69](https://github.com/MetaMask/client-mcp-core/pull/69))
- feat: print one-line JSON by default; add --pretty ([#68](https://github.com/MetaMask/client-mcp-core/pull/68))
- feat: flat mobile a11y tree without layout-only nodes ([#44](https://github.com/MetaMask/client-mcp-core/pull/44))
- feat: filter mobile status/nav bars and dev overlay; viewport from snapshot ([#67](https://github.com/MetaMask/client-mcp-core/pull/67))
- perf: settle only on visible finite animations; collect testIds in one call ([#65](https://github.com/MetaMask/client-mcp-core/pull/65))
- feat: cancel timed-out tasks; late ref writes cannot overwrite newer refs ([#64](https://github.com/MetaMask/client-mcp-core/pull/64))
- feat: per-call observe level; no state in observations ([#62](https://github.com/MetaMask/client-mcp-core/pull/62))
- feat: collect observations only for mutating and batch tools ([#61](https://github.com/MetaMask/client-mcp-core/pull/61))
- feat: remove the knowledge store ([#60](https://github.com/MetaMask/client-mcp-core/pull/60))
- feat: drop priorKnowledge from describe_screen ([#59](https://github.com/MetaMask/client-mcp-core/pull/59))
- feat: add meta.timing to every daemon response ([#57](https://github.com/MetaMask/client-mcp-core/pull/57))

### Fixed

- fix: review follow-ups: off-screen animations, no late clicks, batchTimeoutMs cap ([#71](https://github.com/MetaMask/client-mcp-core/pull/71))
- fix: make each Extension ref resolve to exactly one element ([#66](https://github.com/MetaMask/client-mcp-core/pull/66))

## [0.12.0]

### Added

- feat: accept a vault password for self-onboarding ([#55](https://github.com/MetaMask/client-mcp-core/pull/55))

### Fixed

- fix: redact clipboard and CDP secrets in recorded steps (AIENG-228) ([#52](https://github.com/MetaMask/client-mcp-core/pull/52))
- fix: flaky test due to clock assertion ([#53](https://github.com/MetaMask/client-mcp-core/pull/53))

## [0.11.0]

### Added

- feat: add support for self onboarding ([#51](https://github.com/MetaMask/client-mcp-core/pull/51))

## [0.10.0]

### Fixed

- fix(cli): support Windows project daemon launches ([#48](https://github.com/MetaMask/client-mcp-core/pull/48))
- Support only runtime: 'tsx' and runtime: 'node'; reject unsupported runtime configuration with a clear error ([#48](https://github.com/MetaMask/client-mcp-core/pull/48))

## [0.9.0]

### Added

- chore: add android cdp ([#46](https://github.com/MetaMask/client-mcp-core/pull/46))

### Fixed

- fix: report mobile element geometry and viewport visibility ([#45](https://github.com/MetaMask/client-mcp-core/pull/45))

## [0.8.0]

### Added

- feat: forward mobile launch options and preserve consumer error codes ([#42](https://github.com/MetaMask/client-mcp-core/pull/42))
- Mobile launch options on `launch`: `appBundlePath`, `metroPort`, `reinstall`, `resetAppData`, and `allowFoxCodeMismatch`, exposed as `--app-bundle`, `--metro-port`, `--reinstall`, `--reset-app-data`, and `--allow-fox-code-mismatch`. The core validates and forwards them to the consumer's `ISessionManager.launch()`; consumers own the install/reset behavior.

### Changed

- `launch` now preserves a consumer-thrown error `code` when it is a known `ErrorCode`, instead of collapsing every failure into `MM_LAUNCH_FAILED`. This lets consumers surface precise device and prerequisite failures to agents.
- `launchInputSchema.platform` now defaults to `'browser'` instead of being left `undefined`, so consumers no longer need to infer the default themselves.

## [0.7.0]

### Added

- chore: add mobile-only device tools and cli commands

## [0.6.0]

### Added

- feat: add mobile Hermes CDP support and hermes_targets tool ([#37](https://github.com/MetaMask/client-mcp-core/pull/37))
- chore: add mobile platform driver ([#36](https://github.com/MetaMask/client-mcp-core/pull/36))
- ci: migrate npm publishing to OIDC trusted publishing ([#38](https://github.com/MetaMask/client-mcp-core/pull/38))
- chore: add platform and tool orchestrator ([#31](https://github.com/MetaMask/client-mcp-core/pull/31))
- chore: format readme ([#34](https://github.com/MetaMask/client-mcp-core/pull/34))

## [0.5.0]

### Added

- feat: add mock-network tool for intercepting and stubbing browser requests ([#32](https://github.com/MetaMask/client-mcp-core/pull/32))

## [0.4.0]

### Added

- feat: expose raw CDP command as escape-hatch tool ([#28](https://github.com/MetaMask/client-mcp-core/pull/28))

### Fixed

- feat: deadline-based timeout budgets ([#29](https://github.com/MetaMask/client-mcp-core/pull/29))

## [0.3.0]

### Added

- feat: add `mm stop` command and extract `daemonFetch` transport helper ([#23](https://github.com/MetaMask/client-mcp-core/pull/23))

### Changed

- feat: replace playwright area snapshot with cdp ax tree ([#24](https://github.com/MetaMask/client-mcp-core/pull/24))

## [0.2.0]

### Changed

- feat: move from mcp to cli ([#20](https://github.com/MetaMask/client-mcp-core/pull/20))

## [0.1.1]

### Uncategorized

- chore: extension decoupling ([#11](https://github.com/MetaMask/client-mcp-core/pull/11))

## [0.1.0]

### Added

- feat: initial release

[Unreleased]: https://github.com/MetaMask/client-mcp-core/compare/v0.18.0...HEAD
[0.18.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.16.1...v0.17.0
[0.16.1]: https://github.com/MetaMask/client-mcp-core/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/MetaMask/client-mcp-core/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/MetaMask/client-mcp-core/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/MetaMask/client-mcp-core/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/MetaMask/client-mcp-core/releases/tag/v0.1.0
