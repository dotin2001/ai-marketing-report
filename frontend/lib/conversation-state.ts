import { invalidResponse } from "./api-client";
import type { Command, Conversation, FrozenCommand, Turn } from "./conversation-api";

function deepFreeze(value: object): void {
  for (const child of Object.values(value)) if (child && typeof child === "object") deepFreeze(child);
  Object.freeze(value);
}

export function freezeConversation(reportId: string, datasetId: string, command: Command): FrozenCommand {
  const frozen = { reportId, datasetId, command: structuredClone(command), key: crypto.randomUUID() };
  deepFreeze(frozen);
  return frozen;
}

export function mergeConversation(previous: Conversation | null, next: Conversation): Conversation {
  if (previous && previous.report_id !== next.report_id) throw invalidResponse();
  return previous && previous.revision > next.revision ? previous : next;
}

export function mergeTurn(previous: Turn | undefined, next: Turn): Turn {
  if (!previous) return next;
  if (previous.id !== next.id || previous.report_id !== next.report_id || previous.dataset_id !== next.dataset_id) throw invalidResponse();
  if (previous.revision > next.revision) return previous;
  const before = previous.steps.at(-1)?.job, after = next.steps.at(-1)?.job;
  const order = { queued: 0, running: 1, failed: 2, succeeded: 2 };
  if (before && after && before.id === after.id && (before.attempt_count > after.attempt_count || (before.attempt_count === after.attempt_count && order[before.state] > order[after.state]))) return previous;
  return next;
}
