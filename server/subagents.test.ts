import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpStreamMessage } from "@getpaseo/plugin/server/acp";
import type {
  ProviderConnection,
  ProviderEvent,
  ProviderInput,
  ProviderTimelineItem,
} from "@getpaseo/plugin/server/provider";
import { afterEach, describe, expect, it } from "vitest";
import { SubagentBridge } from "./subagents";
import { SubagentModels } from "./subagent-models";

const scratch: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "paseo-subagent-bridge-"));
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

function taskCall(toolCallId: string): AcpStreamMessage {
  return {
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "native-session",
      update: {
        sessionUpdate: "tool_call",
        toolCallId,
        title: "Agent: explore",
        rawInput: {
          description: "Explore the bridge",
          prompt: "Look at the bridge",
          subagent_type: "explore",
        },
      },
    },
  } as AcpStreamMessage;
}

function taskUpdate(toolCallId: string, text: string): AcpStreamMessage {
  return {
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "native-session",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId,
        content: [{ type: "content", content: { type: "text", text } }],
      },
    },
  } as AcpStreamMessage;
}

function setup() {
  const bridge = new SubagentBridge();
  const { connection, emit } = fakeConnection();
  const events: ProviderEvent[] = [];
  const wrapped = bridge.wrap(connection, (operation) => operation());
  wrapped.onEvent((event) => events.push(event));
  emit(opened);
  return { bridge, wrapped, events };
}

type ToolCallItem = Extract<ProviderTimelineItem, { type: "tool_call" }>;

function toolCallCards(events: ProviderEvent[]): ToolCallItem[] {
  const items: ToolCallItem[] = [];
  for (const event of events) {
    if (event.type !== "timeline.item") continue;
    const item = event.item;
    if (item.type !== "tool_call" || item.detail.type !== "sub_agent") continue;
    items.push(item);
  }
  return items;
}

function cardModel(events: ProviderEvent[]): unknown {
  const last = toolCallCards(events).at(-1);
  return last?.metadata?.model;
}

async function waitFor(check: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("condition not met before timeout");
}

describe("SubagentBridge models", () => {
  it("redraws the card when the model lands after the call started", async () => {
    const dir = await makeDir();
    const models = new SubagentModels();
    models.start();
    const { bridge, events } = setup();
    bridge.attachModels(models);
    models.register(dir);

    bridge.observe(taskCall("call-1"));
    expect(toolCallCards(events)).toHaveLength(1);
    expect(cardModel(events)).toBeUndefined();

    await writeFile(
      join(dir, "subagent-call-1.json"),
      JSON.stringify({ toolCallId: "call-1", model: "deepseek-v4-flash" }),
      "utf8",
    );

    await waitFor(() => cardModel(events) === "deepseek-v4-flash");
    models.dispose();
  });

  it("carries the subagent type on the card", () => {
    const { bridge, events } = setup();
    bridge.observe(taskCall("call-2"));
    expect(toolCallCards(events).at(-1)?.metadata).toMatchObject({
      subAgentType: "explore",
    });
  });

  it("keeps the child's actions on the card", () => {
    const { bridge, events } = setup();
    bridge.observe(taskCall("call-3"));
    bridge.observe(taskUpdate("call-3", "grep(subagent|bridge)"));
    const detail = toolCallCards(events).at(-1)?.detail;
    expect(detail?.type === "sub_agent" ? detail.actions : undefined).toEqual([
      { index: 1, toolName: "grep", summary: "subagent|bridge" },
    ]);
  });
});
