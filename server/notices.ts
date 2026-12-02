import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type {
  ProviderConnection,
  ProviderEvent,
  ProviderPersistence,
} from "@getpaseo/plugin/server/provider";

type JsonRecord = Record<string, unknown>;

export interface NoticeRecord {
  id: string;
  sessionId?: string;
  severity: "info" | "warning" | "error";
  message: string;
}

/**
 * Command Code's ACP layer forwards a `notice` event only when its level is
 * `warning` (`translateAgentEvent`), so every info notice is dropped before
 * Paseo sees it. That includes `jev-nudge`'s "unfinished work found, continuing"
 * line, and any other first-party mod that speaks through `cmd.ui.notify`.
 *
 * The staged mod observes the event and writes each notice to a per-child
 * folder; this bridge reads them back and publishes them as Paseo's own notice
 * rows. The folder is drained synchronously when the child closes, so the last
 * notice written before exit is still delivered.
 */
export class NoticeBridge {
  private readonly dirs = new Set<string>();
  private readonly seen = new Set<string>();
  private readonly listeners = new Set<(event: ProviderEvent) => void>();
  private readonly sessionByNative = new Map<string, string>();
  private timer?: NodeJS.Timeout;
  private draining = false;
  private disposed = false;

  register(dir: string): void {
    if (this.disposed) return;
    this.dirs.add(dir);
    this.drain(dir);
  }

  unregister(dir: string): void {
    this.drain(dir);
    this.dirs.delete(dir);
  }

  start(): void {
    if (this.disposed || this.timer) return;
    this.timer = setInterval(() => {
      for (const dir of this.dirs) this.drain(dir);
    }, 200);
    this.timer.unref?.();
  }

  wrap(
    connection: ProviderConnection,
    run: <T>(operation: () => Promise<T>) => Promise<T>,
  ): ProviderConnection {
    connection.onEvent((event) => {
      if (this.disposed) return;
      if (event.type === "session.opened") {
        const nativeId = nativeSessionId(event.persistence);
        if (nativeId) this.sessionByNative.set(nativeId, event.sessionId);
      }
      this.publish(event);
    });
    return {
      version: connection.version,
      capabilities: connection.capabilities,
      send: (input) => run(() => connection.send(input)),
      onEvent: (listener) => {
        this.listeners.add(listener);
        return () => {
          this.listeners.delete(listener);
        };
      },
      close: async () => {
        this.disposed = true;
        if (this.timer) clearInterval(this.timer);
        this.listeners.clear();
        this.dirs.clear();
        this.seen.clear();
        this.sessionByNative.clear();
        await connection.close();
      },
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.dirs.clear();
    this.seen.clear();
    this.listeners.clear();
    this.sessionByNative.clear();
  }

  /**
   * Read every notice record that has not been delivered yet. Synchronous on
   * purpose: the connector calls it while tearing a child down, so the final
   * record reaches Paseo before the folder is removed.
   */
  private drain(dir: string): void {
    if (this.disposed || this.draining) return;
    this.draining = true;
    try {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return;
      }
      names.sort();
      for (const name of names) {
        if (!name.startsWith("notice-") || !name.endsWith(".json")) continue;
        const file = join(dir, name);
        if (this.seen.has(file)) continue;
        this.seen.add(file);
        let raw: string;
        try {
          raw = readFileSync(file, "utf8");
        } catch {
          this.seen.delete(file);
          continue;
        }
        this.accept(raw);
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
    const id = asString(record.id);
    const message = asString(record.message);
    if (!id || !message) return;
    const sessionId = this.sessionFor(asString(record.sessionId));
    if (!sessionId) return;
    const event: ProviderEvent = {
      type: "session.notice",
      sessionId,
      notice: {
        id,
        severity: severityOf(record.level),
        title: message,
      },
    };
    this.publish(event);
  }

  private publish(event: ProviderEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // A listener must never stop the others from seeing an event.
      }
    }
  }

  private sessionFor(nativeId: string | undefined): string | undefined {
    if (!nativeId) return undefined;
    return this.sessionByNative.get(nativeId);
  }
}

function nativeSessionId(persistence: ProviderPersistence | undefined): string | undefined {
  const data = asRecord(persistence?.data);
  return asString(data?.sessionId);
}

function asRecord(value: unknown): JsonRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as JsonRecord;
}

function severityOf(level: unknown): NoticeRecord["severity"] {
  if (level === "warning" || level === "error") return level;
  return "info";
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

