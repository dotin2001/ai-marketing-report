import path from "node:path";
import { access, realpath } from "node:fs/promises";
import os from "node:os";

import { WorkflowError } from "./errors.mjs";
import { redact } from "./process.mjs";
import { createTerminalPrompt } from "./selector.mjs";
import { connectCodex, inspectCodex, resumeInteractive } from "./session-codex.mjs";
import { normalizeGitHubRepository } from "./preflight.mjs";
import {
  assertWorktree, discoverRepository, findChanges, git, matchesIssue, parseIssueName,
  nativeTimestamp, readBindings, registerSession, resolveIssueTitle, sessionError, UUID,
  verifyResumeCheckout, worktreeMatchesIssue,
} from "./session-registry.mjs";

export const SESSION_HELP = `Usage:
  ai-issue list
  ai-issue gh-33
  ai-issue gh-33-production-readiness-review
  ai-issue gh-33 --new
  ai-issue register <issue-name> --worktree <path> --change <change-id>
      [--planning-root <path>] [--session <UUID>] [--title <issue-title>]

Project npm aliases (when installed in this repository):
  npm run ai -- list
  npm run ai -- gh-33
  npm run ai -- gh-33-production-readiness-review
  npm run ai -- gh-33 --new
  npm run ai -- register <issue-name> --worktree <path> --change <change-id>
      [--planning-root <path>] [--session <UUID>] [--title <issue-title>]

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
    const fields = { "--worktree": "worktreePath", "--planning-root": "planningRoot", "--change": "changeId", "--session": "sessionId", "--title": "issueTitle" };
    if (mode !== "register" || !fields[arg] || !argv[index + 1] || argv[index + 1].startsWith("--")) {
      throw sessionError("invalid_arguments", `Unsupported or incomplete argument: ${arg}. Run ai-issue --help (or npm run ai -- --help).`);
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
      write(`${safeDisplay(record.issueName)} (#${record.issueNumber}) | ${safeDisplay(record.issueTitle ?? "title not yet recorded")} | ${safeDisplay(record.branch)} | ${record.sessionId} | ${status}\n  code: ${safeDisplay(record.worktreePath)}\n  planning: ${safeDisplay(path.join(record.planningRoot, "openspec", "changes", record.changeId))}\n  created: ${record.createdAt ?? record.registeredAt} | last activity: ${record.lastActivityAt ?? record.registeredAt}\n`);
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
  const titleFor = async (record) => {
    const title = options.issueTitle ?? record?.issueTitle ?? bindings.find((item) => item.issueNumber === options.issueNumber && item.issueTitle)?.issueTitle ??
      await (dependencies.resolveIssueTitle ?? resolveIssueTitle)(repository, options.issueNumber, { environment });
    if (title) return title;
    const answer = await ask(`Issue #${options.issueNumber} title is unavailable locally/from GitHub. Enter its actual title (empty cancels): `);
    if (!String(answer ?? "").trim()) throw sessionError("issue_title_missing", "Registration cancelled: an actual issue title is required. Supply --title when registering offline.");
    return String(answer).trim();
  };
  try {
    if (options.mode === "register") {
      const sessionId = options.sessionId ?? environment.CODEX_THREAD_ID;
      if (!UUID.test(sessionId ?? "")) throw sessionError("invalid_session_id", "No active CODEX_THREAD_ID. Supply an explicit UUID with --session; --last is never used.");
      const worktree = await assertWorktree(repository, path.resolve(cwd, options.worktreePath));
      const planning = await assertWorktree(repository, path.resolve(cwd, options.planningRoot ?? repository.worktrees[0].path));
      const thread = await (await getMetadata()).read(sessionId);
      const threadCwd = await realpath(thread.cwd).catch(() => thread.cwd);
      if (![worktree.path, planning.path].includes(threadCwd)) throw sessionError("session_identity_conflict", "The supplied thread belongs to neither this code worktree nor its planning checkout.");
      if (thread.parentThreadId) throw sessionError("session_identity_conflict", "Register the main conversation, not a subagent.");
      if (parseIssueName(options.changeId).issueNumber !== options.issueNumber) throw sessionError("session_identity_conflict", "Issue and OpenSpec change number do not agree.");
      const record = await save({ ...options, issueTitle: await titleFor(), worktreePath: worktree.path, planningRoot: planning.path, sessionId,
        createdAt: nativeTimestamp(thread.createdAt), lastActivityAt: nativeTimestamp(thread.updatedAt) });
      write(`Registered ${record.issueName}: ${record.sessionId}\n`);
      return { exitCode: 0, record };
    }

    if (!dependencies.prompt && (!input.isTTY || !output.isTTY)) throw sessionError("terminal_required", "Interactive resumption requires a terminal. Run ai-issue list (or npm run ai list) to inspect mappings.");
    const matching = bindings.filter((record) => matchesIssue(record, options));
    let candidates = matching.length
      ? unique(matching.map((record) => ({ path: record.worktreePath, branch: record.branch })), (item) => `${item.path}\0${item.branch}`)
      : repository.worktrees.filter((item) => worktreeMatchesIssue(item, options.issueNumber));
    if (!candidates.length) {
      // Staged ai-worktree planning normally uses the existing checkout, whose
      // current branch need not contain an issue number.
      const existing = await assertWorktree(repository, repository.root);
      candidates = [{ path: existing.path, branch: existing.branch }];
    }
    let selected = await choose("Matching worktrees", candidates, (item) => `${item.branch} — ${item.path}`);
    if (!selected) return { exitCode: 0, kind: "cancelled" };
    let worktree;
    try { worktree = await verifyResumeCheckout(repository, selected.path, selected.branch, { write }); } catch (error) {
      if (error.code !== "worktree_missing") throw error;
      write(`${error.message}\n`);
      const relocated = repository.worktrees.filter((item) => item.path !== selected.path && item.branch === selected.branch);
      if (relocated.length && yes(await ask(`The same branch is registered at ${safeDisplay(relocated[0].path)}. Use that relocated worktree? [y/N] `))) {
        worktree = await verifyResumeCheckout(repository, relocated[0].path, selected.branch, { write });
      } else {
        if (yes(await ask("Show worktree recovery instructions? [y/N] "))) {
          write(`If the checkout moved, run git worktree repair <actual-path>. If deleted, inspect git worktree prune --dry-run, explicitly repair/prune stale metadata yourself, then git worktree add <path> ${safeDisplay(selected.branch)}. Never delete or replace an existing branch. Rerun this command afterward; mappings were retained.\n`);
        }
        return { exitCode: 1, kind: "worktree_missing" };
      }
    }
    const localBindings = matching.filter((record) => record.branch === worktree.branch && record.worktreePath === selected.path);
    let changes = localBindings.length
      ? unique(localBindings.map(({ changeId, planningRoot }) => ({ changeId, planningRoot })), (item) => `${item.planningRoot}\0${item.changeId}`)
      : await findChanges(repository, options);
    if (!changes.length) changes = [{ changeId: options.issueName, planningRoot: repository.worktrees[0].path }];
    const change = await choose("Matching OpenSpec changes", changes, (item) => path.join(item.planningRoot, "openspec", "changes", item.changeId));
    if (!change) return { exitCode: 0, kind: "cancelled" };
    await assertWorktree(repository, change.planningRoot);
    const changePath = path.join(change.planningRoot, "openspec", "changes", change.changeId);
    try { await access(changePath); } catch { write(`Planning artifacts are not present at the recorded path: ${safeDisplay(changePath)}. The original planning conversation can still be resumed.\n`); }
    const api = await getMetadata();
    let record;
    let sessionId;
    let sessionThread;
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
          const threadCwd = await realpath(thread.cwd).catch(() => thread.cwd);
          if (![record.worktreePath, record.planningRoot, worktree.path].includes(threadCwd)) throw sessionError("session_identity_conflict", "The recorded conversation now identifies a different directory. No conversation was resumed.");
          if (thread.parentThreadId) throw sessionError("session_identity_conflict", "The recorded UUID identifies a subagent.");
          sessionId = record.sessionId;
          sessionThread = thread;
        }
      } else {
        const threads = [], unclassified = [];
        for (const directory of new Set([worktree.path, change.planningRoot, ...repository.worktrees.map((item) => item.path)])) {
          const local = [...await api.list(directory), ...await api.list(directory, { archived: true })];
          for (const thread of local) {
            if (!UUID.test(thread.id ?? "") || thread.cwd !== directory || thread.parentThreadId) continue;
            // Native metadata can include previews. Use these only in memory to
            // identify an issue; never copy them into our registry or logs.
            const text = `${thread.name ?? ""}\n${thread.preview ?? ""}`.slice(0, 32_768);
            const issueSignal = new RegExp(`(?:\\bgh-${options.issueNumber}(?![0-9])|\\bissues/${options.issueNumber}(?![0-9])|\\bissue\\s*#?\\s*${options.issueNumber}(?![0-9]))`, "i").test(text);
            const mentionedChanges = text.match(new RegExp(`\\bgh-${options.issueNumber}-[a-z0-9]+(?:-[a-z0-9]+)*`, "g")) ?? [];
            if (options.issueName !== `gh-${options.issueNumber}` && mentionedChanges.length && !mentionedChanges.includes(change.changeId)) continue;
            const branch = thread.gitInfo?.branch;
            const branchSignal = branch && worktreeMatchesIssue({ path: directory, branch }, options.issueNumber);
            const dedicated = worktreeMatchesIssue(worktree, options.issueNumber) && directory === worktree.path;
            const otherIssue = /\bgh-[1-9]\d*\b|\bissues\/[1-9]\d*\b|\bissue\s*#?\s*[1-9]\d*\b/i.test(text) && !issueSignal;
            if (otherIssue) continue;
            if (thread.gitInfo?.originUrl) {
              try {
                const origin = normalizeGitHubRepository(await git(["remote", "get-url", "origin"], repository.root, repository.runCommand));
                if (normalizeGitHubRepository(thread.gitInfo.originUrl).toLowerCase() !== origin.toLowerCase()) continue;
              } catch { continue; }
            }
            if (issueSignal || branchSignal || dedicated) threads.push(thread);
            else unclassified.push(thread);
          }
        }
        const recovered = unique(threads.length ? threads : unclassified, (thread) => thread.id);
        if (recovered.length) {
          if (!threads.length) write("Local checkout conversations have no issue marker. Identify the original conversation yourself; directory alone does not establish issue ownership.\n");
          const selectedThread = await choose("Unregistered issue conversations", recovered, (item) => `${item.id} — ${redact(item.name ?? "untitled").slice(0, 160)} — ${item.cwd} — ${item.gitInfo?.branch ?? "branch unavailable"} — created ${nativeTimestamp(item.createdAt) ?? "unknown"}`);
          if (!selectedThread) return { exitCode: 0, kind: "cancelled" };
          write(`Candidate: ${selectedThread.id}\nDirectory: ${safeDisplay(selectedThread.cwd)}\nBranch: ${safeDisplay(selectedThread.gitInfo?.branch ?? "unavailable")}\n`);
          if (yes(await ask(`Associate and resume ${selectedThread.id} for ${options.issueName}? [y/N] `))) {
            sessionId = selectedThread.id;
            sessionThread = selectedThread;
            // For in-place historical sessions, restore the captured local branch.
            const keepDedicatedCode = worktreeMatchesIssue(worktree, options.issueNumber) && selectedThread.cwd === change.planningRoot;
            if (!keepDedicatedCode) {
              const original = await assertWorktree(repository, selectedThread.cwd);
              worktree = await verifyResumeCheckout(repository, original.path, selectedThread.gitInfo?.branch ?? original.branch, { write });
            }
          }
          else return { exitCode: 0, kind: "cancelled" };
        }
      }
      if (!sessionId) fresh = yes(await ask(`No matching stored session is available for ${options.issueName}. Start a new conversation? [y/N] `));
      if (!sessionId && !fresh) return { exitCode: 0, kind: "cancelled" };
    }
    const issueTitle = await titleFor(record);
    await verifyResumeCheckout(repository, worktree.path, worktree.branch);
    if (fresh) {
      const context = `Issue #${options.issueNumber} (${options.issueName}). Code worktree: ${worktree.path}. Authoritative OpenSpec planning: ${changePath}. Read applicable AGENTS.md and existing planning artifacts when work resumes. Wait for my direction. Do not start implementation solely because this conversation was opened.`;
      sessionThread = await api.start(worktree.path, { context, name: change.changeId });
      sessionId = sessionThread.id;
    }
    record = await save({ issueName: record?.issueName ?? (options.issueName === `gh-${options.issueNumber}` ? change.changeId : options.issueName), issueTitle, ...change, worktreePath: worktree.path, branch: worktree.branch, sessionId,
      createdAt: nativeTimestamp(sessionThread?.createdAt), lastActivityAt: nativeTimestamp(sessionThread?.updatedAt) });
    await metadata.close();
    metadata = null;
    ownedPrompt?.close();
    ownedPrompt = null;
    // Recheck immediately before handoff in case the user changed branches during a prompt.
    await verifyResumeCheckout(repository, worktree.path, worktree.branch);
    write(`Resuming #${options.issueNumber}: ${sessionId}\nBranch: ${safeDisplay(worktree.branch)}\nCode: ${safeDisplay(worktree.path)}\nPlanning: ${safeDisplay(changePath)}\n`);
    const result = await (dependencies.resumeInteractive ?? resumeInteractive)({ sessionId, cwd: worktree.path, environment });
    try { await save({ ...record, lastActivityAt: new Date().toISOString() }); } catch (error) {
      write(`Session mapping retained; activity timestamp could not be refreshed (${safeDisplay(error.code ?? "update_failed")}).\n`);
    }
    return result;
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
