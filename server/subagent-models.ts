import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

type JsonRecord = Record<string, unknown>;

/**
 * Command Code picks a sub-agent's model in the agent tool and reports it on
 * the `subagent_start` event. That event never reaches ACP: the translator only
 * forwards `subagent_progress`, as text on the parent's call. The staged mod
 * observes the event and writes the model to a per-child folder, and this
 * bridge reads it back so the timeline can say which model the child ran.
 *
 * A model the tool omitted is the session's own, because the CLI reports one
 * only when the child differs from the parent. The mod already resolves that
 * case, so every record it writes names a real model.
 */
export class SubagentModels {
  private readonly dirs = new Set<string>();
  private readonly models = new Map<string, string>();
  private readonly listeners = new Set<(toolCallId: string) => void>();
  private readonly seen = new Set<string>();
  private timer?: NodeJS.Timeout;
  private draining = false;
  private disposed = false;

  register(dir: string): void {
    if (this.disposed) return;
    this.dirs.add(dir);
    void this.drain();
  }

  unregister(dir: string): void {
    this.dirs.delete(dir);
  }

  /** The model the named call's sub-agent ran, once the mod has reported it. */
  model(toolCallId: string): string | undefined {
    return this.models.get(toolCallId);
  }

  onResolve(listener: (toolCallId: string) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    if (this.disposed || this.timer) return;
    this.timer = setInterval(() => void this.drain(), 200);
    this.timer.unref?.();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.dirs.clear();
    this.models.clear();
    this.listeners.clear();
    this.seen.clear();
  }

  private async drain(): Promise<void> {
    if (this.disposed || this.draining || this.dirs.size === 0) return;
    this.draining = true;
    try {
      for (const dir of this.dirs) {
        const names = await readdir(dir).catch(() => [] as string[]);
        for (const name of names) {
          if (!name.startsWith("subagent-") || !name.endsWith(".json")) continue;
          const file = join(dir, name);
          if (this.seen.has(file)) continue;
          this.seen.add(file);
          const raw = await readFile(file, "utf8").catch(() => undefined);
          if (raw === undefined) this.seen.delete(file);
          else this.accept(raw);
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private accept(raw: string): void {
    let record: JsonRecord;
    try {
      record = JSON.parse(raw) as JsonRecord;
    } catch {
      return;
    }
    const toolCallId = asString(record.toolCallId);
    const model = asString(record.model);
    if (!toolCallId || !model) return;
    if (this.models.get(toolCallId) === model) return;
    this.models.set(toolCallId, model);
    for (const listener of this.listeners) {
      try {
        listener(toolCallId);
      } catch {
        // A listener must never stop the others from learning the model.
      }
    }
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
