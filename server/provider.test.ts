import { describe, expect, it } from "vitest";
import type { AcpContext, AcpToolCallSnapshot } from "@getpaseo/plugin/server/acp";
import { nameActivatedSkill } from "./provider";

const context = {} as AcpContext;

function snapshot(overrides: Partial<AcpToolCallSnapshot>): AcpToolCallSnapshot {
  return {
    id: "call-1",
    title: "Activate skill",
    status: "completed",
    input: { name: "caveman" },
    output: null,
    locations: [],
    ...overrides,
  };
}

describe("nameActivatedSkill", () => {
  it("puts the skill name in the title", () => {
    const result = nameActivatedSkill.toolCall!(snapshot({}), context);
    expect(result.title).toBe("Activate skill: caveman");
  });

  it("renames an explicit tool name too", () => {
    const result = nameActivatedSkill.toolCall!(snapshot({ name: "Activate skill" }), context);
    expect(result.name).toBe("Activate skill: caveman");
  });

  it("leaves other calls and nameless skill calls alone", () => {
    const read = snapshot({ title: "Read: a.ts" });
    expect(nameActivatedSkill.toolCall!(read, context)).toBe(read);
    const bare = snapshot({ input: {} });
    expect(nameActivatedSkill.toolCall!(bare, context)).toBe(bare);
  });
});
