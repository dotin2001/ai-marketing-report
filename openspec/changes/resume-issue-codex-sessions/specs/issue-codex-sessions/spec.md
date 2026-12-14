## Purpose

Keep issue conversations discoverable and resumable through Codex's native history after shell exit or computer restart, without duplicating planning or implementation work.

## ADDED Requirements

### Requirement: Durable issue registration

The workflow SHALL persist issue number, actual title, change ID, branch, project/planning root, working directory, native session UUID, creation timestamp and last activity timestamp outside tracked project files. It SHALL reuse existing mappings, isolate repositories, support concurrent atomic updates, and store neither credentials nor conversation history.

#### Scenario: Reopen from another process
- **WHEN** ai-worktree registers its actual active UUID and the registering shell exits
- **THEN** a separate process can list and resume the same issue, change and UUID without creating a folder, worktree or conversation

#### Scenario: Concurrent registrations
- **WHEN** separate processes register sessions or update the same mapping concurrently
- **THEN** complete mappings remain readable, all UUIDs are retained, creation times are preserved and activity timestamps do not move backward

### Requirement: Explicit native resume

The reusable `ai-issue` command and compatible project npm alias SHALL accept `gh-N` and full change IDs, resolve the verified repository/checkout/branch and invoke native `codex resume UUID` with inherited stdin, stdout and stderr and no initial prompt. They MUST NOT use `--last`, start model turns, recreate artifacts or worktrees, or silently replace a conversation.

#### Scenario: Resume registered issue
- **WHEN** the user invokes either alias for a registered issue
- **THEN** the original explicit UUID is opened from its verified checkout and Codex waits for the user's next message

#### Scenario: Dirty checkout on another branch
- **WHEN** the recorded checkout is on another branch with uncommitted changes or contains unresolved merge conflicts
- **THEN** resumption stops without switching, stashing, committing or discarding changes

#### Scenario: Clean checkout on another branch
- **WHEN** the recorded branch exists and its checkout is clean on another branch
- **THEN** the command restores the saved branch before resuming and never creates a branch or worktree

### Requirement: Safe historical recovery

When no mapping exists, the command SHALL inspect local native metadata using repository, cwd, issue, branch and change identity, including the main planning checkout. It SHALL ask for candidate adoption and selection when ambiguous, persist the choice, and ask whether to create a conversation if none exists. Metadata failures MUST NOT be treated as absence.

#### Scenario: Shared planning checkout
- **WHEN** older issue conversations used the main checkout instead of a dedicated worktree
- **THEN** matching issue/change or branch metadata identifies candidates and unrelated shared-checkout conversations are not silently selected

#### Scenario: Cancellation or missing history
- **WHEN** selection is cancelled or no stored history exists and creation is declined
- **THEN** no conversation, worktree or planning artifacts are created

### Requirement: Listing and explicit new sessions

`npm run ai list` SHALL list registered sessions without requiring an interactive terminal. `npm run ai -- gh-N --new` SHALL explicitly create and register a distinct native persistent conversation while preserving previous records and waiting for user direction.

#### Scenario: Explicit new conversation
- **WHEN** the user requests `--new`
- **THEN** the new UUID is persisted before interactive handoff and all previous mappings and native history remain intact

### Requirement: Global installation and workflow registration

The launcher SHALL be installable once per user on macOS and Linux and usable from any Git repository without adding project scripts, OpenSpec artifacts or dependencies. The installation SHALL be independent of the source checkout, idempotent, preserve unrelated executables and configuration, retain previous releases, and support explicit shell PATH and global ai-worktree registration integration. Repositories SHALL retain isolated mappings even when issue numbers coincide. The global skill SHALL register the actual active conversation using repository-specific instructions when present and the global command otherwise.

#### Scenario: Independent repositories and fresh shells
- **WHEN** the installed global command is invoked from two repositories with the same issue number in separate processes, including a repository without package.json or OpenSpec
- **THEN** each resolves only its own persistent mapping without needing the original source checkout or creating project setup files

#### Scenario: Repeat installation and conflicts
- **WHEN** installation is repeated or the destination contains an unrelated executable/configuration
- **THEN** identical installed content is reused, surrounding configuration is preserved, and conflicts stop before replacing unrelated files

#### Scenario: Rename an existing global installation
- **WHEN** an existing `codex-issue` installation is upgraded to the requested `ai-issue` name
- **THEN** its managed shell and skill guidance is updated in place, the new executable is published before the owned legacy link is removed, and all session records, native history, legacy release files and unrelated executables remain intact
