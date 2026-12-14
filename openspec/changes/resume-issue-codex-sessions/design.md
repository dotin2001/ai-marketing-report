## Context

See proposal.md. The checkout already has `scripts/ai.mjs`, native app-server JSON-RPC metadata access and one private JSON mapping per issue/branch/UUID in `<git-common-dir>/ai-sessions/`. Codex CLI 0.171.0 supports explicit `resume UUID --cd PATH`; its generated protocol describes thread creation/activity timestamps, working directory and Git metadata.

## Goals / Non-Goals

Complete the existing command while preserving its compatibility interfaces. Exclude application logic, conversation-history replication, automatic task execution and checkout creation.

## Decisions

- Keep the existing Git-private registry rather than migrate to the suggested global home directory. The common directory isolates repositories and shares mappings across worktrees. Store versioned metadata with private permissions; retain v1 reads and enrich records on registration/resume. Serialize updates to each record using an exclusive lock and publish through fsync plus atomic rename. Different UUIDs remain independent. Preserve creation timestamps and advance activity monotonically.
- Resolve actual issue titles from supplied ai-worktree metadata or a read-only GitHub CLI lookup using the verified origin; request a title when offline and unavailable. Never persist remote credentials or conversation previews.
- Reuse native `thread/read` and paginated `thread/list` for recovery. Search registered repository checkouts, including code and authoritative planning directories, compare issue/change tokens and captured Git branch, exclude foreign repositories and subagents, and require adoption even for one unregistered candidate. When no identifiable match exists, label checkout-only candidates as unclassified and require user identification and confirmation. Ambiguity always requires selection. Include archived local sessions. Exact registered UUIDs are never substituted by recency.
- Keep existing verified code checkout mappings. For historical in-place checkouts on a different branch, block dirty trees before any switch; switch only to an existing saved branch in the same checkout. Block unresolved merges even on the correct branch. Ordinary edits on the correct branch are reported and retained.
- Explicit new threads use the native persistent-thread API with a context-only seed, without a model turn. Close metadata and prompt handles before spawning `codex resume UUID --cd PATH` with inherited streams and shell disabled. No resume prompt is supplied.
- Package the same entry point and its local dependency closure into a content-addressed standalone release under `<prefix>/share/ai-issue/releases/`, with `<prefix>/bin/ai-issue` pointing to that release. Default prefix is `~/.local`. Never link back to this checkout or rely on its package.json/node_modules. Refuse conflicting executables and corrupt/incomplete releases; publish the executable link atomically and retain previous releases.
- The explicit installer can append/update bounded managed blocks in selected shell profiles and the installed global ai-worktree SKILL.md. Preserve all surrounding text and permissions, reject malformed markers/symlinks, and make repeat installation a no-op when content is unchanged. Preview validates destinations before user-level installation. Global skill registration uses the actual CODEX_THREAD_ID and the same Git-private registry; project-specific registration instructions remain authoritative.

## Risks / Trade-offs

- Registry travels with the local Git common directory, not a clone or remote. Native history must also remain in the same Codex home. Document both backup locations.
- Native app-server protocol evolves. Validate compatibility and fail without guessing; test against the installed CLI and deterministic protocol fixtures.
- Interrupted record updates can leave a lock. Fail with its path after bounded waiting; never automatically remove a potentially active lock. Already published mappings remain readable.
- Activity records registration, launch and normal launcher exit, incorporating native metadata when read; abrupt termination can leave the latest recorded timestamp behind native history.

## Migration Plan

Read v1 mappings without modification. Enrich only selected mappings when used. Preserve all prior UUID records on `--new`. No migration of native history or existing worktrees.

The user-level installation is authorized by the follow-up global request. Run the installer first against disposable prefixes and multiple repositories; then install the verified release and managed skill/shell additions. Removing the executable link and managed shell/skill blocks disables the global integration without touching session history or mappings. Node.js, Git and Codex must remain on PATH; Linux execution is separately reported if unavailable.

For the requested command rename, replace legacy `codex-issue` managed shell/skill blocks in place with `ai-issue` blocks. After the new executable and configuration are published, remove only a verified legacy executable symlink pointing into this prefix's old `share/codex-issue/releases/<hash>/scripts/ai.mjs` tree. Retain all legacy release files, unrelated executables, private session registries and native history. Detect conflicting/malformed managed blocks before writing, and recheck legacy link identity immediately before removal.
