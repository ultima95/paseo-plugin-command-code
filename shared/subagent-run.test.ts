import { describe, expect, it } from "vitest";
import { subagentRunData, type SubAgentRowShape } from "./subagent-run";

function row(overrides: Partial<SubAgentRowShape> = {}): SubAgentRowShape {
  return {
    type: "tool_call",
    name: "Agent",
    callId: "call-1",
    status: "running",
    detail: {
      type: "sub_agent",
      subAgentType: "explore",
      description: "Explore the bridge",
      actions: [{ index: 1, toolName: "grep", summary: "subagent|bridge" }],
    },
    ...overrides,
  };
}

describe("subagentRunData", () => {
  it("carries the task, the model, and the child's actions", () => {
    const data = subagentRunData(
      row({ metadata: { model: "deepseek-v4-flash", background: true } }),
    );
    expect(data).toEqual({
      callId: "call-1",
      task: "Explore the bridge",
      subagentType: "explore",
      model: "deepseek-v4-flash",
      background: true,
      status: "running",
      actions: [{ index: 1, toolName: "grep", summary: "subagent|bridge" }],
    });
  });

  it("omits the model until the daemon resolves it", () => {
    const data = subagentRunData(row());
    expect(data?.model).toBeUndefined();
    expect(data?.background).toBe(false);
  });

  it("reports a failed child as failed", () => {
    expect(subagentRunData(row({ status: "failed" }))?.status).toBe("failed");
    expect(subagentRunData(row({ status: "canceled" }))?.status).toBe("canceled");
    expect(subagentRunData(row({ status: "completed" }))?.status).toBe("completed");
  });

  it("keeps matching once Paseo fills the row's name from the ACP title", () => {
    expect(subagentRunData(row({ name: "Agent: explore" }))?.callId).toBe("call-1");
    expect(subagentRunData(row({ name: "task" }))?.callId).toBe("call-1");
  });

  it("ignores rows that are not Command Code delegations", () => {
    expect(
      subagentRunData(row({ detail: { type: "read" } })),
    ).toBeNull();
    expect(subagentRunData(row({ callId: "" }))).toBeNull();
    expect(subagentRunData(row({ detail: undefined }))).toBeNull();
  });

  it("numbers actions that arrive without an index", () => {
    const data = subagentRunData(
      row({
        detail: {
          type: "sub_agent",
          actions: [{ toolName: "read_file" }, { toolName: "edit_file", summary: "a.ts" }],
        },
      }),
    );
    expect(data?.actions).toEqual([
      { index: 1, toolName: "read_file" },
      { index: 2, toolName: "edit_file", summary: "a.ts" },
    ]);
  });
});
