## 1. Registry and integration

- [x] 1.1 Complete private registration metadata and concurrent atomic updates with v1 compatibility; verify registry and separate-process concurrency tests.
- [x] 1.2 Capture actual issue titles in ai-worktree registration and legacy planning; verify registration tests and workflow regression suite, keeping bundled legacy planning modules in parity.

## 2. Recovery and handoff

- [x] 2.1 Recover native sessions from code/planning checkouts using issue and Git metadata with explicit adoption; verify ambiguous, unrelated, archived and shared-checkout tests.
- [x] 2.2 Verify branches and uncommitted conflicts before prompt-free interactive handoff; verify clean-switch, dirty/conflict and inherited-terminal tests.

## 3. Verification and documentation

- [x] 3.1 Test persistence from independent processes, safe new-session creation and installed CLI metadata compatibility; record results and any physical-reboot/interactive limitations.
- [x] 3.2 Update workflow documentation and run `npm test`, `npm run check`, `git diff --check`, and strict OpenSpec validation. The initial npm run exposed stale bundled modules; after synchronization the identical Node workflow suite passed (see verification.md).

## 4. Global follow-up

- [x] 4.1 Package the existing entry point and dependencies in an idempotent standalone global installer; verify installed commands run without source-checkout access and reject conflicting destinations.
- [x] 4.2 Add managed shell PATH and global ai-worktree registration guidance; verify repeated setup preserves surrounding files and uses the actual active UUID.
- [x] 4.3 Verify global registration/resume and repository isolation in separate plain Git repositories with no npm/OpenSpec setup, run the workflow regression suite and syntax/OpenSpec checks, and update documentation.
- [x] 4.4 Install the verified command and skill/shell integration for this user, then verify the installed command from a fresh login shell and another repository; record results and limitations.

## 5. Command rename

- [x] 5.1 Rename the public command, help, docs and managed skill/PATH guidance to `ai-issue`; verify installer and resume tests.
- [x] 5.2 Migrate legacy managed blocks and remove only the verified installer-owned `codex-issue` link after installing `ai-issue`, preserving legacy releases and session mappings; verify migration/reinstallation tests.
- [x] 5.3 Install and verify `ai-issue` in a fresh shell, run relevant regression/syntax/OpenSpec checks, and record evidence.
