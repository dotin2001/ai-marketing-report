# Global Codex issue sessions

Install once per user, then run from any Git repository, including a subdirectory:

```sh
ai-issue list
ai-issue gh-33
ai-issue gh-33-production-readiness-review
ai-issue gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42
ai-issue gh-33 --new
```

No package.json, npm script, OpenSpec directory or application dependencies are
required in the target repository. Node.js 22+, Git and Codex CLI must be available
on PATH. A GitHub CLI title lookup is optional when registering without `--title`.
Existing `npm run ai` aliases remain compatible and use the same session records.

The command always resumes an explicit UUID with inherited terminal streams and no
initial prompt. It waits for your next message. Recovery/adoption choices remain
interactive; missing history is never replaced without your choice. `--new`
explicitly creates a distinct conversation. See the [session behavior and recovery
guide](ai-local-workflow.md#persistent-ai-issue-conversations) for branch/conflict
checks, native-history prerequisites and timestamp semantics.

## Install or update

From this source checkout on macOS/zsh, preview the exact installation first:

```sh
node scripts/ai-local/install-global.mjs \
  --profile "$HOME/.zshrc" \
  --profile "$HOME/.zprofile" \
  --skill "$HOME/.codex/skills/ai-worktree/SKILL.md" \
  --dry-run
```

Run the same command without `--dry-run` to install. `--prefix <path>` overrides
the default `~/.local`. The `--profile` and `--skill` options are optional and
explicit: a missing requested skill or conflicting configuration stops installation.
For bash on Linux, choose `--profile "$HOME/.bashrc"` and your actual login profile
(`~/.bash_profile` if present, otherwise `~/.profile`). Without profile integration,
add `<prefix>/bin` to PATH yourself or invoke its absolute executable path.

The installer copies a complete standalone runtime to
`<prefix>/share/ai-issue/releases/<content-hash>/` and atomically publishes
`<prefix>/bin/ai-issue`. It installs no npm dependencies and keeps previous
releases. The source checkout can be moved, switched or deleted after installation.
Re-run installation from the updated source when upgrading; identical releases and
managed blocks are reused. Unrelated executables and symlinks are never overwritten.
Changed/incomplete installed releases are reported instead of silently repaired.

Upgrading from the previous `codex-issue` name migrates its managed shell/skill
blocks in place and removes only the installer-owned old executable symlink after
publishing `ai-issue`. Existing release files, session mappings and native history
are retained. Unrelated executables using the old name are left untouched.

Open a new terminal after shell setup, or run the installed absolute path in the
current shell. The shell PATH block uses literal quoting and avoids duplicate PATH
entries. Managed shell/skill blocks preserve surrounding content and file modes.

## ai-worktree registration

The installer adds a bounded registration section to the existing global ai-worktree
skill. During planning the skill first inspects `ai-issue list`, then follows
repository-specific registration instructions when present; otherwise it runs the
global command from the verified planning root:

```text
ai-issue register gh-33-production-readiness-review --worktree <absolute-code-checkout> --planning-root <absolute-planning-root> --change gh-33-production-readiness-review --title <actual-issue-title>
```

Each placeholder must be passed as one argv argument. Registration reads the actual
active `CODEX_THREAD_ID`. If unavailable, an explicitly verified UUID can be supplied
with `--session`; there is no `--last` fallback. The code and planning roots normally
match. An existing external worktree is supported; registration never creates one.
The skill integration includes the absolute installed path for agents whose current
PATH predates shell setup. New Codex conversations load the updated global skill;
already open conversations may need to read it again.

Mappings stay in each repository's `<git-common-dir>/ai-sessions/`, shared with its
linked worktrees and isolated from other repositories, even with the same issue
number or UUID. There is no global conversation-history copy. Retain both this
private registry and the original `CODEX_HOME` (default `~/.codex`) when backing up.

## Verification and removal

```sh
node --test scripts/ai-local/__tests__/global-install.test.mjs
npm test
npm run check
```

Tests install into disposable prefixes, remove access to the source copy, register
through native-protocol fakes in two plain Git repositories, and resume the same
UUID from separate processes. They cover unchanged reinstallation, release updates,
conflicting destinations, preservation of user configuration and shell injection
resistance. No real conversation or GitHub mutation is needed for these checks.

To disable the global command, remove only its verified executable symlink and the
`ai-issue:path` / `ai-issue:registration` managed blocks from the shell/skill
files you selected. Old runtime releases can be retained for rollback. Session
mappings and native Codex history are independent and must be preserved.
