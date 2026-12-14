# Verification

Verified on macOS with Node.js 22.23.2 and Codex CLI 0.171.0.

- Inspected `codex --version`, `codex resume --help`, `codex app-server --help`, its generated JSON schemas, existing registry/registration code, and current native protocol documentation.
- `npm test`: initial run had 318 passes, one optional native test skipped and one failure from existing bootstrap template drift. Synchronized the affected bundled Codex/planning modules and added their session-registry dependency plus parity coverage. The identical full target suite, `node --test --test-reporter=dot scripts/ai-local/__tests__/*.test.mjs`, then exited 0.
- `AI_SESSION_NATIVE_SMOKE=1 node --test --test-name-pattern='installed native|unclassified|issue/change disagreement' scripts/ai-local/__tests__/sessions.test.mjs`: 3 passed, 0 failed. Isolated native history survives app-server exit; independent processes register and resolve the same UUID with real native metadata and a prompt-free captured handoff. The fixture history remains on disk afterward. No model turn or real-account history mutation was performed.
- Separate-process and concurrent-registration tests verify persistent records, stable creation timestamps, monotonic activity, repository isolation and unchanged OpenSpec content. Recovery tests cover shared/planning checkouts, archived metadata, ambiguity, explicit adoption and exclusions. Checkout tests verify clean branch restoration, dirty-tree preservation and unresolved-conflict rejection. Existing tests cover streamed registration, cancellation, UUID-only terminal handoff, inherited streams, exit codes and signals.
- Template parity test passed after synchronization.
- `npm run check`: 73 modules passed syntax checks.
- `git diff --check`: passed.
- `openspec validate resume-issue-codex-sessions --strict --json`: passed with no issues.

No live issue #33 planning conversation was started, no existing issue folder or worktree was moved/deleted, and no application business logic changed. Physical reboot, manual Terminal history inspection and Linux execution were not performed. The automated persistence checks deliberately use independent processes and an isolated Codex home rather than depend on the original shell's environment or lifetime.

Mappings stay in the existing Git-common-directory registry. Both that local directory and the original Codex home must remain available. Activity timestamps reflect registration/launch/normal exit and can lag native history after abrupt termination. A process killed during a registry update may leave a per-thread lock requiring verified manual recovery; published mappings and native history remain intact. Protocol incompatibility stops without a replacement-session fallback.

## Global follow-up verification

- `node --test --test-reporter=spec scripts/ai-local/__tests__/global-install.test.mjs`: 6 passed. The global runtime works with the copied source checkout made unavailable; unchanged reinstallation reuses the release; updates retain prior releases; unrelated executables, malformed blocks and symlink conflicts are rejected. Managed blocks preserve surrounding text/modes and safely quote a prefix containing spaces, quotes and command-substitution syntax.
- Global registration and resume tests execute the installed command through separate processes against deterministic native-protocol fakes. Two plain Git repositories reuse issue #33 and the same fixture UUID while preserving independent titles and registries. Captured handoffs contain only `resume UUID --cd <correct-repo>`, with no prompt. Neither repository receives package.json, OpenSpec artifacts or other project files.
- `npm test`: 328 tests, 327 passed, 0 failed, 1 optional native smoke skipped. The native CLI persistence smoke passed during the initial implementation above; the global follow-up adds no model calls.
- The managed-profile test passed again after enforcing exact existing file modes on atomic replacement.
- `npm run check`: 75 modules passed. `git diff --check` and strict OpenSpec validation passed.
- Installed standalone release `8fdddca583818fc20b6931652b258c2f676bcdfa2853db5084b95ddff41efa34` under `/Users/macbookpro/.local/share/codex-issue/releases/`, with `/Users/macbookpro/.local/bin/codex-issue` pointing to its entry point. This contains the nine runtime modules and has no source-checkout or node_modules dependency.
- Added idempotent managed PATH blocks to `~/.zshrc` and `~/.zprofile`, plus registration guidance to the existing `~/.codex/skills/ai-worktree/SKILL.md`. A subsequent installer preview reports all three files unchanged.
- Fresh `/bin/zsh -lic` processes resolve the installed executable and successfully run `codex-issue list` in this project and a second disposable plain Git repository. The latter remains empty except for `.git`. The restricted verification shell printed existing pyenv rehash warnings; the tested global commands exited 0.

The global command is installed per user, available to new shells in every Git working repository. Current shells/agents whose PATH predates installation can invoke its absolute path. Linux execution, a physical reboot and manual interactive TUI history inspection remain untested. Node.js, Git, Codex and the original native history must remain installed/available. The completed change is ready for optional archival; no Project synchronization or GitHub mutation was performed.

## Requested command rename

- Renamed the public command/help/documentation and managed shell/ai-worktree guidance to `ai-issue`. The current guide is `docs/ai-issue.md`. The npm alias and Git-private session schema/location are unchanged.
- Installer tests: 8 passed, including migration of legacy blocks without duplication, removal of only the owned old symlink, preservation of old runtime files, retention of unrelated legacy executables/links, repeated-install idempotence and per-repository registration/resume.
- `npm test`: 330 tests, 329 passed, 0 failed, 1 optional native smoke skipped. `npm run check`: 75 modules passed. `git diff --check` and strict OpenSpec validation passed.
- Installed `/Users/macbookpro/.local/bin/ai-issue`, backed by standalone release `e8a0955d0b54e640dfb4407a61826ad7802819033679eb447e6b012f9cfb3ba7` under `~/.local/share/ai-issue/releases/`. Updated the existing shell and global skill managed blocks in place. Removed only the verified `~/.local/bin/codex-issue` symlink; verified its old runtime entry remains available under `~/.local/share/codex-issue/releases/`.
- A repeat installation preview reports the new release and all three managed files unchanged. Fresh-login-shell command resolution and listing were checked for `ai-issue`. No native history or session mapping migration/deletion was needed.
