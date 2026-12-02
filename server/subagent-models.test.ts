import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SubagentModels } from "./subagent-models";

const scratch: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "paseo-subagent-models-"));
  scratch.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function waitFor(check: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("condition not met before timeout");
}

function record(toolCallId: string, model: string): string {
  return JSON.stringify({ toolCallId, subagentType: "explore", model });
}

describe("SubagentModels", () => {
  it("reads the model the mod wrote for a call", async () => {
    const dir = await makeDir();
    const models = new SubagentModels();
    models.start();
    models.register(dir);

    await writeFile(join(dir, "subagent-call-1.json"), record("call-1", "alpha"), "utf8");

    await waitFor(() => models.model("call-1") === "alpha");
    models.dispose();
  });

  it("tells listeners which call resolved so its card can be redrawn", async () => {
    const dir = await makeDir();
    const models = new SubagentModels();
    const resolved: string[] = [];
    models.onResolve((toolCallId) => resolved.push(toolCallId));
    models.start();
    models.register(dir);

    await writeFile(join(dir, "subagent-call-2.json"), record("call-2", "beta"), "utf8");

    await waitFor(() => resolved.includes("call-2"));
    expect(models.model("call-2")).toBe("beta");
    models.dispose();
  });

  it("ignores records that name no model", async () => {
    const dir = await makeDir();
    const models = new SubagentModels();
    models.start();
    models.register(dir);

    await writeFile(join(dir, "subagent-call-3.json"), JSON.stringify({ toolCallId: "call-3" }));
    await writeFile(join(dir, "subagent-call-4.json"), "{ not json");
    await writeFile(join(dir, "unrelated.json"), record("call-5", "gamma"));

    await waitFor(() => models.model("call-5") === undefined);
    expect(models.model("call-3")).toBeUndefined();
    expect(models.model("call-5")).toBeUndefined();
    models.dispose();
  });

  it("stops reading once disposed", async () => {
    const dir = await makeDir();
    const models = new SubagentModels();
    models.start();
    models.register(dir);
    models.dispose();

    await writeFile(join(dir, "subagent-call-6.json"), record("call-6", "delta"), "utf8");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(models.model("call-6")).toBeUndefined();
  });
});
