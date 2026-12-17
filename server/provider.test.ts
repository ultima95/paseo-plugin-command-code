import { describe, expect, it } from "vitest";
import type { AcpContext, AcpToolCallSnapshot } from "@getpaseo/plugin/server/acp";
import { nameActivatedSkill, nameReadToolCall } from "./provider";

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

describe("nameReadToolCall", () => {
  it("names the paths of a multi-file read and gives the row a usable file path", () => {
    const result = nameReadToolCall.toolCall!(
      snapshot({ title: "Read: ", input: { paths: ["/a.ts", "/b.ts"] } }),
      context,
    );
    expect(result.title).toBe("Read: /a.ts, /b.ts");
    expect(result.input).toEqual({ paths: ["/a.ts", "/b.ts"], filePath: "/a.ts" });
  });

  it("repairs a one-file read that used the paths array", () => {
    const result = nameReadToolCall.toolCall!(
      snapshot({ title: "Read: ", input: { paths: ["/a.ts"] } }),
      context,
    );
    expect(result.title).toBe("Read: /a.ts");
    expect(result.input).toEqual({ paths: ["/a.ts"], filePath: "/a.ts" });
  });

  it("leaves other calls and pathless reads alone", () => {
    const list = snapshot({ title: "List: /src", input: { path: "/src" } });
    expect(nameReadToolCall.toolCall!(list, context)).toBe(list);
    const bare = snapshot({ title: "Read: ", input: {} });
    expect(nameReadToolCall.toolCall!(bare, context)).toBe(bare);
  });
});
