import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, readdir, realpath, unlink } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import path from "node:path";

import { WorkflowError } from "./errors.mjs";
import { runProcess } from "./process.mjs";
import { atomicWriteJson } from "./runtime.mjs";
import { normalizeGitHubRepository } from "./preflight.mjs";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const sessionError = (code, message) => new WorkflowError(code, message);
const recordFile = Symbol("registryFile");

export function parseIssueName(value) {
  const match = /^gh-([1-9]\d*)(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?$/.exec(value ?? "");
  if (!match || !Number.isSafeInteger(Number(match[1]))) {
    throw sessionError("invalid_issue_name", "Use gh-<positive-number> or gh-<number>-<kebab-case-name>.");
  }
  return { issueName: value, issueNumber: Number(match[1]) };
}

export async function git(args, cwd, runCommand = runProcess) {
  const result = await runCommand("git", args, { cwd, timeoutMs: 10_000, maxOutputBytes: 1024 * 1024 });
  if (result.exitCode !== 0 || result.timedOut || result.outputTruncated) {
    throw sessionError("git_resolution_failed", `Git could not resolve ${args[0]} in ${cwd}.`);
  }
  return result.stdout.trimEnd();
}

export function parseWorktrees(output) {
  const records = [];
  let record = null;
  for (const field of output.split("\0")) {
    if (field.startsWith("worktree ")) {
      record = { path: field.slice(9), branch: null };
      records.push(record);
    } else if (field.startsWith("branch ") && record) {
      record.branch = field.slice(7).replace(/^refs\/heads\//, "");
    } else if (field === "bare" && record) record.bare = true;
  }
  return records.filter((record) => !record.bare);
}

export async function discoverRepository(cwd, { runCommand = runProcess } = {}) {
  const root = await realpath(await git(["rev-parse", "--show-toplevel"], cwd, runCommand));
  const commonDir = await realpath(path.resolve(root, await git(["rev-parse", "--git-common-dir"], root, runCommand)));
  const worktrees = parseWorktrees(await git(["worktree", "list", "--porcelain", "-z"], root, runCommand));
  return { root, commonDir, worktrees, registry: path.join(commonDir, "ai-sessions"), runCommand };
}

export async function assertWorktree(repository, directory, branch) {
  const canonical = await realpath(directory).catch(() => {
    throw sessionError("worktree_missing", `Worktree directory is missing: ${directory}`);
  });
  const actual = await discoverRepository(canonical, repository);
  const actualBranch = await git(["branch", "--show-current"], canonical, repository.runCommand);
  if (actual.commonDir !== repository.commonDir || actual.root !== canonical || !actualBranch || (branch && actualBranch !== branch)) {
    throw sessionError("worktree_identity_conflict", `Checkout ${directory} does not match the recorded repository/branch${branch ? ` ${branch}` : ""}.`);
  }
  return { path: canonical, branch: actualBranch };
}

function validateBinding(record) {
  if (![1, 2].includes(record?.schemaVersion) || !UUID.test(record.sessionId ?? "")) throw new Error("Invalid schema or UUID");
  if (parseIssueName(record.issueName).issueNumber !== record.issueNumber) throw new Error("Issue number mismatch");
  for (const field of ["worktreePath", "planningRoot", "codexHome"]) {
    if (typeof record[field] !== "string" || !path.isAbsolute(record[field])) throw new Error(`Invalid ${field}`);
  }
  if (typeof record.branch !== "string" || !record.branch || /[\x00-\x1f\x7f]/.test(record.branch)) throw new Error("Invalid branch");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.changeId ?? "")) throw new Error("Invalid change ID");
  if (typeof record.registeredAt !== "string" || !Number.isFinite(Date.parse(record.registeredAt))) throw new Error("Invalid registration timestamp");
  if (record.schemaVersion === 2) {
    if (typeof record.issueTitle !== "string" || !record.issueTitle.trim() || record.issueTitle.length > 1024 || /[\x00-\x1f\x7f]/.test(record.issueTitle)) throw new Error("Invalid issue title");
    for (const field of ["createdAt", "lastActivityAt"]) {
      if (typeof record[field] !== "string" || !Number.isFinite(Date.parse(record[field]))) throw new Error(`Invalid ${field}`);
    }
  }
  return record;
}

async function checkRegistry(directory) {
  try {
    if (!(await lstat(directory)).isDirectory()) throw new Error("not a plain directory");
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw sessionError("session_registry_invalid", `Session registry is not a plain directory: ${directory}`);
  }
}

export async function readBindings(repository) {
  if (!(await checkRegistry(repository.registry))) return [];
  const records = [];
  for (const entry of (await readdir(repository.registry, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.name.endsWith(".json")) continue;
    try {
      if (!entry.isFile()) throw new Error("not a plain file");
      const record = validateBinding(JSON.parse(await readFile(path.join(repository.registry, entry.name), "utf8")));
      record[recordFile] = path.join(repository.registry, entry.name);
      records.push(record);
    } catch {
      throw sessionError("session_registry_invalid", `Invalid session mapping: ${path.join(repository.registry, entry.name)}. Inspect it before retrying; it was not overwritten.`);
    }
  }
  return records;
}

export async function registerSession(repository, values, { environment = process.env } = {}) {
  const issue = parseIssueName(values.issueName);
  const worktree = await assertWorktree(repository, values.worktreePath, values.branch);
  const planning = await assertWorktree(repository, values.planningRoot);
  const record = {
    schemaVersion: 2,
    ...issue,
    branch: worktree.branch,
    worktreePath: worktree.path,
    planningRoot: planning.path,
    changeId: values.changeId,
    sessionId: values.sessionId,
    issueTitle: values.issueTitle,
    codexHome: path.resolve(environment.CODEX_HOME || path.join(os.homedir(), ".codex")),
    registeredAt: new Date().toISOString(),
    createdAt: values.createdAt ?? new Date().toISOString(),
    lastActivityAt: new Date(Math.max(Date.now(), Date.parse(values.lastActivityAt ?? new Date().toISOString()))).toISOString(),
  };
  try { validateBinding(record); } catch {
    throw sessionError("session_registration_invalid", "Registration requires a valid UUID, change ID and verified issue/worktree identities.");
  }
  await mkdir(repository.registry, { recursive: true, mode: 0o700 });
  await checkRegistry(repository.registry);
  await chmod(repository.registry, 0o700);
  // Per-thread lock: different conversations never share a read/modify/write cycle.
  const lockKey = createHash("sha256").update(record.sessionId).digest("hex");
  const lockPath = path.join(repository.registry, `${lockKey}.lock`);
  let lock;
  for (let attempt = 0; !lock; attempt += 1) {
    try { lock = await open(lockPath, "wx", 0o600); } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (attempt >= 100) throw sessionError("session_registry_busy", `Session update is locked: ${lockPath}. If an interrupted process left it behind, verify its owner is stopped before removing this lock only.`);
      await delay(50);
    }
  }
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, hostname: os.hostname(), startedAt: new Date().toISOString() }));
    const bindings = await readBindings(repository); // Never conceal corruption.
    const previous = bindings.find((item) => item.issueNumber === record.issueNumber && item.changeId === record.changeId && item.sessionId === record.sessionId);
    // Keep the existing key, aliases and original creation/registration times.
    if (previous) {
      record.issueName = previous.issueName;
      record.registeredAt = previous.registeredAt;
      record.createdAt = previous.createdAt ?? values.createdAt ?? previous.registeredAt;
      record.lastActivityAt = new Date(Math.max(Date.parse(record.lastActivityAt), Date.parse(previous.lastActivityAt ?? previous.registeredAt))).toISOString();
    }
    const key = createHash("sha256").update(JSON.stringify([record.issueNumber, record.changeId, record.sessionId])).digest("hex");
    await atomicWriteJson(previous?.[recordFile] ?? path.join(repository.registry, `${key}.json`), record);
    return record;
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

export function nativeTimestamp(value) {
  const milliseconds = typeof value === "number" ? value * 1000 : Date.parse(value);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : undefined;
}

export async function resolveIssueTitle(repository, number, { runCommand = repository.runCommand, environment = process.env } = {}) {
  try {
    const origin = normalizeGitHubRepository(await git(["remote", "get-url", "origin"], repository.root, runCommand));
    const result = await runCommand("gh", ["issue", "view", String(number), "--repo", origin, "--json", "number,title"], {
      cwd: repository.root, env: environment, timeoutMs: 10_000, maxOutputBytes: 16_384,
    });
    if (result.exitCode || result.timedOut || result.outputTruncated) return null;
    const issue = JSON.parse(result.stdout);
    return issue.number === number && typeof issue.title === "string" ? issue.title : null;
  } catch { return null; }
}

export async function verifyResumeCheckout(repository, directory, branch, { write = () => {} } = {}) {
  const actual = await assertWorktree(repository, directory);
  const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=normal"], actual.path, repository.runCommand);
  const unmerged = await git(["ls-files", "--unmerged", "-z"], actual.path, repository.runCommand);
  if (unmerged) throw sessionError("worktree_conflict", `Resolve unmerged files in ${actual.path} before resuming. No changes were made.`);
  if (actual.branch !== branch) {
    if (status) throw sessionError("worktree_dirty", `Checkout ${actual.path} is on ${actual.branch}, but the session uses ${branch}. Commit or set aside changes yourself before switching; no changes were made.`);
    // Existing local branch only; never allow Git's remote branch guessing.
    await git(["show-ref", "--verify", `refs/heads/${branch}`], actual.path, repository.runCommand);
    await git(["switch", "--no-guess", "--", branch], actual.path, repository.runCommand);
  } else if (status) write(`Uncommitted changes remain in ${actual.path}; resuming on the recorded branch.\n`);
  return assertWorktree(repository, actual.path, branch);
}

export function matchesIssue(record, requested) {
  return record.issueNumber === requested.issueNumber &&
    (requested.issueName === `gh-${requested.issueNumber}` || record.issueName === requested.issueName || record.changeId === requested.issueName);
}

export function worktreeMatchesIssue(worktree, number) {
  const branch = worktree.branch ?? "";
  return new RegExp(`(?:^|/)(?:gh-|issue[-/])?${number}(?:-|/|$)`).test(branch) ||
    new RegExp(`^(?:gh|issue)-${number}(?:-|$)`).test(path.basename(worktree.path));
}

export async function findChanges(repository, requested) {
  const changes = [];
  for (const worktree of repository.worktrees) {
    const directory = path.join(worktree.path, "openspec", "changes");
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith(`gh-${requested.issueNumber}-`)) continue;
      if (requested.issueName !== `gh-${requested.issueNumber}` && entry.name !== requested.issueName) continue;
      changes.push({ changeId: entry.name, planningRoot: worktree.path });
    }
  }
  // The original checkout is first in Git's inventory and owns staged ai-worktree planning.
  const unique = new Map();
  for (const change of changes) if (!unique.has(change.changeId)) unique.set(change.changeId, change);
  return [...unique.values()];
}
