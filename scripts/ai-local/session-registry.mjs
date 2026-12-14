import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readFile, readdir, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { WorkflowError } from "./errors.mjs";
import { runProcess } from "./process.mjs";
import { atomicWriteJson } from "./runtime.mjs";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const sessionError = (code, message) => new WorkflowError(code, message);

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
  if (record?.schemaVersion !== 1 || !UUID.test(record.sessionId ?? "")) throw new Error("Invalid schema or UUID");
  if (parseIssueName(record.issueName).issueNumber !== record.issueNumber) throw new Error("Issue number mismatch");
  for (const field of ["worktreePath", "planningRoot", "codexHome"]) {
    if (typeof record[field] !== "string" || !path.isAbsolute(record[field])) throw new Error(`Invalid ${field}`);
  }
  if (typeof record.branch !== "string" || !record.branch || /[\x00-\x1f\x7f]/.test(record.branch)) throw new Error("Invalid branch");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.changeId ?? "")) throw new Error("Invalid change ID");
  if (typeof record.registeredAt !== "string" || !Number.isFinite(Date.parse(record.registeredAt))) throw new Error("Invalid registration timestamp");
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
      records.push(validateBinding(JSON.parse(await readFile(path.join(repository.registry, entry.name), "utf8"))));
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
    schemaVersion: 1,
    ...issue,
    branch: worktree.branch,
    worktreePath: worktree.path,
    planningRoot: planning.path,
    changeId: values.changeId,
    sessionId: values.sessionId,
    codexHome: path.resolve(environment.CODEX_HOME || path.join(os.homedir(), ".codex")),
    registeredAt: new Date().toISOString(),
  };
  try { validateBinding(record); } catch {
    throw sessionError("session_registration_invalid", "Registration requires a valid UUID, change ID and verified issue/worktree identities.");
  }
  await readBindings(repository); // Never conceal corruption by overwriting it.
  await mkdir(repository.registry, { recursive: true, mode: 0o700 });
  await checkRegistry(repository.registry);
  await chmod(repository.registry, 0o700);
  const key = createHash("sha256").update(JSON.stringify([record.issueName, record.branch, record.sessionId])).digest("hex");
  await atomicWriteJson(path.join(repository.registry, `${key}.json`), record);
  return record;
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
