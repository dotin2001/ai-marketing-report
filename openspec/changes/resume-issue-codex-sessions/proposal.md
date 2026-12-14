## Why

Issue conversations must remain reachable after closing a terminal or rebooting. The existing partial launcher lacks complete registration metadata, shared-checkout recovery and working-tree conflict checks.

## What Changes

- Complete the reusable `npm run ai` launcher for short issue aliases, exact change IDs, listing and explicit new conversations.
- Install the same launcher globally as `ai-issue`, usable from any Git repository without project setup or a dependency on this checkout. Keep the npm alias compatible.
- Provide an idempotent standalone installer, shell PATH setup and managed registration guidance for the installed global ai-worktree skill, preserving unrelated files and existing session mappings.
- Preserve existing private Git-common-directory mappings and native Codex history, adding issue titles, creation and activity timestamps with concurrent atomic updates.
- Recover older conversations using native local metadata and explicit candidate selection, including planning in the main checkout.
- Verify checkout and branch identities, block unresolved conflicts and unsafe branch switches, and preserve interactive terminal streams.
- Integrate registration with existing ai-worktree instructions and legacy streamed thread registration; document independent-process persistence verification.

## Capabilities

### New Capabilities

- `issue-codex-sessions`: Persistent issue-to-conversation registration, recovery and interactive native resumption.

### Modified Capabilities

None.

## Impact

Node.js workflow scripts, tests, repository instructions, documentation and the explicitly requested user-level global installation/ai-worktree integration. No application behavior, new dependencies, GitHub writes, new worktrees or changes to existing Codex conversation history. This change implements the user's explicit implementation and global follow-up requests and reuses the existing change directory.
