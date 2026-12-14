import path from "node:path";
import { access, realpath } from "node:fs/promises";
import os from "node:os";

import { WorkflowError } from "./errors.mjs";
import { redact } from "./process.mjs";
import { createTerminalPrompt } from "./selector.mjs";
import { connectCodex, inspectCodex, resumeInteractive } from "./session-codex.mjs";
import {
  assertWorktree, discoverRepository, findChanges, matchesIssue, parseIssueName,
  readBindings, registerSession, sessionError, UUID, worktreeMatchesIssue,
} from "./session-registry.mjs";

export const SESSION_HELP = `Usage:
  npm run ai -- list
  npm run ai -- gh-33
  npm run ai -- gh-33-production-readiness-review
  npm run ai -- gh-33 --new
  npm run ai -- register <issue-name> --worktree <path> --change <change-id>
      [--planning-root <path>] [--session <UUID>]

Resume uses an explicit UUID and inherits your terminal. No --last fallback.
Registration defaults to the active CODEX_THREAD_ID; no conversation text is stored.
Run list/help without a terminal. Choices and interactive Codex require a terminal.
`;

export function parseSessionArguments(argv) {
  if (argv.length === 0 || (argv.length === 1 && ["--help", "-h"].includes(argv[0]))) return { mode: "help" };
  if (argv[0] === "list" && argv.length === 1) return { mode: "list" };
  const mode = argv[0] === "register" ? "register" : "resume";
  const name = argv[mode === "register" ? 1 : 0];
  const issue = parseIssueName(name);
  const options = { mode, ...issue, newSession: false };
  const seen = new Set();
  for (let index = mode === "register" ? 2 : 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (seen.has(arg)) throw sessionError("invalid_arguments", `Duplicate argument: ${arg}`);
    seen.add(arg);
    if (arg === "--new" && mode === "resume") { options.newSession = true; continue; }
    const fields = { "--worktree": "worktreePath", "--planning-root": "planningRoot", "--change": "changeId", "--session": "sessionId" };
    if (mode !== "register" || !fields[arg] || !argv[index + 1] || argv[index + 1].startsWith("--")) {
      throw sessionError("invalid_arguments", `Unsupported or incomplete argument: ${arg}. Run npm run ai -- --help.`);
    }
    options[fields[arg]] = argv[++index];
  }
  if (mode === "register" && (!options.worktreePath || !options.changeId)) {
    throw sessionError("invalid_arguments", "register requires --worktree and --change; use --planning-root when planning elsewhere.");
  }
  return options;
}

const unique = (items, key) => [...new Map(items.map((item) => [key(item), item])).values()];
const yes = (answer) => /^(?:y|yes)$/i.test(String(answer ?? "").trim());
const safeDisplay = (value) => String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, "?");

export async function runSessionCommand(argv, dependencies = {}) {
  const options = parseSessionArguments(argv);
  const output = dependencies.output ?? process.stdout;
  const input = dependencies.input ?? process.stdin;
  const environment = dependencies.environment ?? process.env;
  const cwd = dependencies.cwd ?? process.cwd();
  const write = (text) => output.write(text);
  if (options.mode === "help") { write(SESSION_HELP); return { exitCode: 0 }; }
  const repository = await discoverRepository(cwd, dependencies);
  const bindings = await readBindings(repository);
  if (options.mode === "list") {
    write(`Local session registry: ${repository.registry}\n`);
    if (!bindings.length) write("No registered sessions. Use an issue name to discover an exact-worktree conversation, or register an active ai-worktree session.\n");
    for (const record of bindings) {
      let status = "available";
      try { await assertWorktree(repository, record.worktreePath, record.branch); } catch { status = "missing or changed worktree"; }
      write(`${safeDisplay(record.issueName)} (#${record.issueNumber}) | ${safeDisplay(record.branch)} | ${record.sessionId} | ${status}\n  code: ${safeDisplay(record.worktreePath)}\n  planning: ${safeDisplay(path.join(record.planningRoot, "openspec", "changes", record.changeId))}\n`);
    }
    return { exitCode: 0, bindings };
  }

  let ownedPrompt;
  let metadata;
  const ask = async (question) => {
    if (dependencies.prompt) return dependencies.prompt.ask(question);
    if (!input.isTTY || !output.isTTY) throw sessionError("terminal_required", "This decision requires an interactive terminal; no answer was assumed. Run the command in your terminal.");
    ownedPrompt ??= createTerminalPrompt({ input, output });
    return ownedPrompt.ask(question);
  };
  const choose = async (label, items, display) => {
    if (items.length === 1) return items[0];
    write(`${label}:\n`);
    items.forEach((item, index) => write(`${index + 1}. ${safeDisplay(display(item))}\n`));
    for (;;) {
      const answer = await ask("Select a number, or q to cancel: ");
      if (answer == null || /^(?:q|quit|cancel)?$/i.test(String(answer).trim())) return null;
      const index = Number(answer) - 1;
      if (/^[1-9]\d*$/.test(String(answer).trim()) && items[index]) return items[index];
      write("Invalid selection.\n");
    }
  };
  const getMetadata = async () => {
    if (!metadata) {
      await (dependencies.inspectCodex ?? inspectCodex)({ cwd: repository.root, environment, runCommand: dependencies.runCommand });
      metadata = await (dependencies.connectCodex ?? connectCodex)({ cwd: repository.root, environment });
    }
    return metadata;
  };
  const save = (values) => registerSession(repository, values, { environment });
  try {
    if (options.mode === "register") {
      const sessionId = options.sessionId ?? environment.CODEX_THREAD_ID;
      if (!UUID.test(sessionId ?? "")) throw sessionError("invalid_session_id", "No active CODEX_THREAD_ID. Supply an explicit UUID with --session; --last is never used.");
      const worktree = await assertWorktree(repository, path.resolve(cwd, options.worktreePath));
      const planning = await assertWorktree(repository, path.resolve(cwd, options.planningRoot ?? repository.worktrees[0].path));
      const thread = await (await getMetadata()).read(sessionId);
      const threadCwd = await realpath(thread.cwd).catch(() => thread.cwd);
      if (![worktree.path, planning.path].includes(threadCwd)) throw sessionError("session_identity_conflict", "The supplied thread belongs to neither this code worktree nor its planning checkout.");
      const record = await save({ ...options, worktreePath: worktree.path, planningRoot: planning.path, sessionId });
      write(`Registered ${record.issueName}: ${record.sessionId}\n`);
      return { exitCode: 0, record };
    }

    if (!dependencies.prompt && (!input.isTTY || !output.isTTY)) throw sessionError("terminal_required", "Interactive resumption requires a terminal. Run npm run ai -- list to inspect mappings.");
    const matching = bindings.filter((record) => matchesIssue(record, options));
    let candidates = matching.length
      ? unique(matching.map((record) => ({ path: record.worktreePath, branch: record.branch })), (item) => `${item.path}\0${item.branch}`)
      : repository.worktrees.filter((item) => worktreeMatchesIssue(item, options.issueNumber));
    if (!candidates.length) {
      write(`No registered worktree matches #${options.issueNumber}. Start its named worktree with $ai-worktree, then register its active thread. No checkout or conversation was created.\n`);
      return { exitCode: 1, kind: "worktree_missing" };
    }
    let selected = await choose("Matching worktrees", candidates, (item) => `${item.branch} — ${item.path}`);
    if (!selected) return { exitCode: 0, kind: "cancelled" };
    let worktree;
    try { worktree = await assertWorktree(repository, selected.path, selected.branch); } catch (error) {
      if (error.code !== "worktree_missing") throw error;
      write(`${error.message}\n`);
      const relocated = repository.worktrees.filter((item) => item.path !== selected.path && item.branch === selected.branch);
      if (relocated.length && yes(await ask(`The same branch is registered at ${safeDisplay(relocated[0].path)}. Use that relocated worktree? [y/N] `))) {
        worktree = await assertWorktree(repository, relocated[0].path, selected.branch);
      } else {
        if (yes(await ask("Show worktree recovery instructions? [y/N] "))) {
          write(`If the checkout moved, run git worktree repair <actual-path>. If deleted, inspect git worktree prune --dry-run, explicitly repair/prune stale metadata yourself, then git worktree add <path> ${safeDisplay(selected.branch)}. Never delete or replace an existing branch. Rerun this command afterward; mappings were retained.\n`);
        }
        return { exitCode: 1, kind: "worktree_missing" };
      }
    }
    const localBindings = matching.filter((record) => record.branch === worktree.branch && record.worktreePath === selected.path);
    const changes = localBindings.length
      ? unique(localBindings.map(({ changeId, planningRoot }) => ({ changeId, planningRoot })), (item) => `${item.planningRoot}\0${item.changeId}`)
      : await findChanges(repository, options);
    if (!changes.length) throw sessionError("change_missing", "No matching OpenSpec change exists. Register the explicit planning root/change after starting the issue workflow; no substitute was chosen.");
    const change = await choose("Matching OpenSpec changes", changes, (item) => path.join(item.planningRoot, "openspec", "changes", item.changeId));
    if (!change) return { exitCode: 0, kind: "cancelled" };
    await assertWorktree(repository, change.planningRoot);
    const changePath = path.join(change.planningRoot, "openspec", "changes", change.changeId);
    try { await access(changePath); } catch { write(`Planning artifacts are not present at the recorded path: ${safeDisplay(changePath)}. The original planning conversation can still be resumed.\n`); }
    const api = await getMetadata();
    let record;
    let sessionId;
    let fresh = options.newSession;
    if (!fresh) {
      const records = localBindings.filter((item) => item.changeId === change.changeId && item.planningRoot === change.planningRoot);
      if (records.length) {
        record = await choose("Registered Codex sessions", records, (item) => `${item.sessionId} — ${item.issueName} — ${item.registeredAt}`);
        if (!record) return { exitCode: 0, kind: "cancelled" };
        const codexHome = path.resolve(environment.CODEX_HOME || path.join(os.homedir(), ".codex"));
        if (record.codexHome !== codexHome) throw sessionError("codex_home_mismatch", `This mapping uses another CODEX_HOME: ${record.codexHome}. Select that Codex home explicitly before resuming.`);
        let thread;
        try { thread = await api.read(record.sessionId); } catch (error) {
          // Metadata transport/compatibility failures are not proof that a session is absent.
          if (error.code !== "codex_session_missing") throw error;
        }
        if (thread) {
          if (![record.worktreePath, record.planningRoot, worktree.path].includes(thread.cwd)) throw sessionError("session_identity_conflict", "The recorded conversation now identifies a different directory. No conversation was resumed.");
          sessionId = record.sessionId;
        }
      } else {
        const threads = await api.list(worktree.path);
        if (threads.length) {
          const selectedThread = await choose("Unregistered exact-worktree conversations", threads, (item) => `${item.id} — ${item.cwd} — created ${item.createdAt}`);
          if (!selectedThread) return { exitCode: 0, kind: "cancelled" };
          if (yes(await ask(`Associate and resume ${selectedThread.id} for ${options.issueName}? [y/N] `))) sessionId = selectedThread.id;
          else return { exitCode: 0, kind: "cancelled" };
        }
      }
      if (!sessionId) fresh = yes(await ask(`No matching stored session is available for ${options.issueName}. Start a new conversation? [y/N] `));
      if (!sessionId && !fresh) return { exitCode: 0, kind: "cancelled" };
    }
    if (fresh) {
      const context = `Issue #${options.issueNumber} (${options.issueName}). Code worktree: ${worktree.path}. Authoritative OpenSpec planning: ${changePath}. Read applicable AGENTS.md and existing planning artifacts when work resumes. Wait for my direction. Do not start implementation solely because this conversation was opened.`;
      sessionId = (await api.start(worktree.path, { context, name: change.changeId })).id;
    }
    record = await save({ issueName: record?.issueName ?? (options.issueName === `gh-${options.issueNumber}` ? change.changeId : options.issueName), ...change, worktreePath: worktree.path, branch: worktree.branch, sessionId });
    await metadata.close();
    metadata = null;
    ownedPrompt?.close();
    ownedPrompt = null;
    // Recheck immediately before handoff in case the user changed branches during a prompt.
    await assertWorktree(repository, worktree.path, worktree.branch);
    write(`Resuming #${options.issueNumber}: ${sessionId}\nBranch: ${safeDisplay(worktree.branch)}\nCode: ${safeDisplay(worktree.path)}\nPlanning: ${safeDisplay(changePath)}\n`);
    return await (dependencies.resumeInteractive ?? resumeInteractive)({ sessionId, cwd: worktree.path, environment });
  } finally {
    ownedPrompt?.close();
    await metadata?.close();
  }
}

export async function sessionsMain(argv, dependencies = {}) {
  try { return await runSessionCommand(argv, dependencies); } catch (error) {
    const output = dependencies.errorOutput ?? process.stderr;
    output.write(`[${error instanceof WorkflowError ? error.code : "session_command_failed"}] ${redact(error.message)}\n`);
    return { exitCode: error.exitCode ?? 1, code: error.code ?? "session_command_failed" };
  }
}
