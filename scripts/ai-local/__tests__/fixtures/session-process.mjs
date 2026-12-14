// Independent process used by persistence tests. No model turns are started.
import { readFile } from "node:fs/promises";
import { connectCodex } from "../../session-codex.mjs";
import { discoverRepository, readBindings, registerSession } from "../../session-registry.mjs";
import { runSessionCommand } from "../../sessions-cli.mjs";

const [mode, root, encoded] = process.argv.slice(2);
const values = JSON.parse(encoded ?? "{}");
if (mode === "native-read") {
  const api = await connectCodex({ cwd: root });
  try {
    const thread = await api.read(values.sessionId);
    // Only this isolated test's own fixture rollout is inspected. Production
    // discovery uses native metadata and never reads/copies rollout contents.
    const history = await readFile(thread.path, "utf8");
    process.stdout.write(JSON.stringify({ id: thread.id, cwd: thread.cwd, historyPresent: history.includes(values.marker) }));
  } finally { await api.close(); }
} else if (mode === "register") {
  const repository = await discoverRepository(root);
  process.stdout.write(JSON.stringify(await registerSession(repository, values)));
} else if (["resume", "native-resume"].includes(mode)) {
  const records = await readBindings(await discoverRepository(root));
  await runSessionCommand([values.issueName], {
    cwd: root, input: { isTTY: true }, output: { isTTY: true, write() {} },
    prompt: { ask: async () => String(records.findIndex((record) => record.sessionId === values.sessionId) + 1) },
    ...(mode === "native-resume" ? {} : { inspectCodex: async () => "fixture", connectCodex: async () => ({
      read: async (id) => ({ id, cwd: values.worktreePath }),
      close: async () => {},
      start: async () => { throw new Error("Creating a substitute thread is forbidden"); },
    }) }),
    resumeInteractive: async ({ sessionId, cwd, prompt }) => {
      process.stdout.write(JSON.stringify({ sessionId, cwd, prompt: prompt ?? null }));
      return { exitCode: 0 };
    },
  });
} else throw new Error("Unsupported persistence test mode");
