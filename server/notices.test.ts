import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ProviderConnection,
  ProviderEvent,
  ProviderInput,
} from "@getpaseo/plugin/server/provider";
import { afterEach, describe, expect, it } from "vitest";
import { NoticeBridge } from "./notices";

const scratch: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "paseo-notices-"));
  scratch.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function fakeConnection() {
  let listener: (event: ProviderEvent) => void = () => undefined;
  const connection: ProviderConnection = {
    version: 1,
    capabilities: [],
    send: async (_input: ProviderInput) => undefined,
    onEvent: (next) => {
      listener = next;
      return () => undefined;
    },
    close: async () => undefined,
  };
  return { connection, emit: (event: ProviderEvent) => listener(event) };
}

const opened = {
  type: "session.opened",
  sessionId: "paseo-session",
  capabilities: [],
  restoration: "core",
  cwd: "/tmp",
  persistence: { version: 1, data: { sessionId: "native-session" } },
} as ProviderEvent;

function setup() {
  const bridge = new NoticeBridge();
  const { connection, emit } = fakeConnection();
  const events: ProviderEvent[] = [];
  const wrapped = bridge.wrap(connection, (operation) => operation());
  wrapped.onEvent((event) => events.push(event));
  emit(opened);
  return { bridge, events };
}

function noticeFile(dir: string, name: string, payload: unknown): Promise<void> {
  return writeFile(join(dir, name), JSON.stringify(payload), "utf8");
}

function notices(events: ProviderEvent[]) {
  return events.filter(
    (event): event is Extract<ProviderEvent, { type: "session.notice" }> =>
      event.type === "session.notice",
  );
}

describe("NoticeBridge", () => {
  it("passes every provider event through to its listeners", () => {
    const { events } = setup();

    expect(events).toEqual([opened]);
  });

  it("publishes an info notice the ACP layer drops, on the opened session", async () => {
    const dir = await makeDir();
    const { bridge, events } = setup();

    await noticeFile(dir, "notice-1-1.json", {
      id: "notice-1-1",
      sessionId: "native-session",
      level: "info",
      message: "jev nudge 1: unfinished work found (79%), continuing",
    });

    bridge.register(dir);

    expect(notices(events)).toHaveLength(1);
    expect(notices(events)[0]).toMatchObject({
      sessionId: "paseo-session",
      notice: {
        id: "notice-1-1",
        severity: "info",
        title: "jev nudge 1: unfinished work found (79%), continuing",
      },
    });
  });

  it("delivers a notice written before the folder is unregistered", async () => {
    const dir = await makeDir();
    const { bridge, events } = setup();
    bridge.register(dir);

    await noticeFile(dir, "notice-2-2.json", {
      id: "notice-2-2",
      sessionId: "native-session",
      level: "warning",
      message: "Stop hook retry cap reached",
    });
    bridge.unregister(dir);

    expect(notices(events)).toHaveLength(1);
    expect(notices(events)[0]).toMatchObject({
      notice: { severity: "warning", title: "Stop hook retry cap reached" },
    });
  });

  it("drops a record for a session it never saw opened", async () => {
    const dir = await makeDir();
    const { bridge, events } = setup();
    bridge.register(dir);

    await noticeFile(dir, "notice-3-3.json", {
      id: "notice-3-3",
      sessionId: "other-session",
      level: "info",
      message: "unrelated",
    });
    bridge.unregister(dir);

    expect(notices(events)).toHaveLength(0);
  });

  it("delivers each record once", async () => {
    const dir = await makeDir();
    const { bridge, events } = setup();
    bridge.register(dir);

    await noticeFile(dir, "notice-4-4.json", {
      id: "notice-4-4",
      sessionId: "native-session",
      level: "info",
      message: "once",
    });
    bridge.register(dir);
    bridge.unregister(dir);

    expect(notices(events)).toHaveLength(1);
  });
});
