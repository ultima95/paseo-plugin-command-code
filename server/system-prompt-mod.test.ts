import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { AcpStreamMessage } from "@getpaseo/plugin/server/acp";
import { afterEach, describe, expect, it } from "vitest";
import { createAcpConnector, PASEO_COMMANDS } from "./acp-connector";
import {
  SYSTEM_PROMPT_MOD_SOURCE,
  ensureModFile,
  extractSystemPrompt,
  type PromptChannel,
} from "./system-prompt-mod";

const scratch: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "paseo-system-prompt-"));
  scratch.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function request(method: string, params?: unknown): AcpStreamMessage {
  return { jsonrpc: "2.0", id: 1, method, params } as AcpStreamMessage;
}

function metaPrompt(prompt: unknown): unknown {
  return { cwd: "/tmp", mcpServers: [], _meta: { _paseo: { systemPrompt: prompt } } };
}

async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("condition not met before timeout");
}

describe("SYSTEM_PROMPT_MOD_SOURCE", () => {
  it("is a plain-JS mod that appends a prompt read from a flag", () => {
    expect(SYSTEM_PROMPT_MOD_SOURCE).toContain("appendSystemPrompt");
    expect(SYSTEM_PROMPT_MOD_SOURCE).toContain('addFlag("system-prompt-file"');
    expect(SYSTEM_PROMPT_MOD_SOURCE).toContain("system-prompt-file");
    expect(SYSTEM_PROMPT_MOD_SOURCE).toContain("export default function");
  });

  it("re-reads an empty cached prompt instead of pinning it", () => {
    expect(SYSTEM_PROMPT_MOD_SOURCE).toContain('if (cached === undefined || cached === "") {');
  });
});

describe("extractSystemPrompt", () => {
  it("reads the prompt a session/new request carries", () => {
    expect(extractSystemPrompt(request("session/new", metaPrompt("ROLE")))).toBe("ROLE");
  });

  it("reads the prompt a session/load request carries", () => {
    expect(extractSystemPrompt(request("session/load", metaPrompt("ROLE")))).toBe("ROLE");
  });

  it("ignores a session/prompt request", () => {
    expect(extractSystemPrompt(request("session/prompt", metaPrompt("ROLE")))).toBeUndefined();
  });

  it("ignores a response even when it carries the prompt shape", () => {
    expect(
      extractSystemPrompt({
        jsonrpc: "2.0",
        id: 1,
        result: metaPrompt("ROLE"),
      } as AcpStreamMessage),
    ).toBeUndefined();
  });

  it("ignores a session/new request without metadata", () => {
    expect(
      extractSystemPrompt(request("session/new", { cwd: "/tmp", mcpServers: [] })),
    ).toBeUndefined();
  });

  it("ignores a session/new request without the Paseo namespace", () => {
    expect(extractSystemPrompt(request("session/new", { _meta: {} }))).toBeUndefined();
  });

  it("ignores a non-string prompt", () => {
    expect(extractSystemPrompt(request("session/new", metaPrompt({ role: "x" })))).toBeUndefined();
    expect(extractSystemPrompt(request("session/new", metaPrompt(42)))).toBeUndefined();
  });

  it("ignores an empty prompt", () => {
    expect(extractSystemPrompt(request("session/new", metaPrompt("")))).toBeUndefined();
  });

  it("survives params that are not an object", () => {
    expect(extractSystemPrompt(request("session/new", "nope"))).toBeUndefined();
    expect(extractSystemPrompt(request("session/new"))).toBeUndefined();
  });
});

describe("ensureModFile", () => {
  it("writes the mod source and returns its path", async () => {
    const dir = await makeDir();
    const file = await ensureModFile(dir);
    expect(file).toBe(join(dir, "system-prompt-mod.mjs"));
    await expect(readFile(file, "utf8")).resolves.toBe(SYSTEM_PROMPT_MOD_SOURCE);
  });

  it("leaves an identical file untouched", async () => {
    const dir = await makeDir();
    const file = await ensureModFile(dir);
    const first = await stat(file);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await ensureModFile(dir);
    const second = await stat(file);
    expect(second.mtimeMs).toBe(first.mtimeMs);
  });

  it("rewrites a file whose content differs", async () => {
    const dir = await makeDir();
    const file = join(dir, "system-prompt-mod.mjs");
    await writeFile(file, "// stale mod\n", "utf8");
    expect(await ensureModFile(dir)).toBe(file);
    await expect(readFile(file, "utf8")).resolves.toBe(SYSTEM_PROMPT_MOD_SOURCE);
  });

  it("creates the directory when it is missing", async () => {
    const parent = await makeDir();
    const dir = join(parent, "plugin-data", "command-code");
    const file = await ensureModFile(dir);
    expect(existsSync(file)).toBe(true);
  });
});

describe("createAcpConnector prompt channel", () => {
  const describeUnix = process.platform === "win32" ? describe.skip : describe;

  async function startConnector(promptChannel?: PromptChannel) {
    const dir = await makeDir();
    const script = join(dir, "child.mjs");
    await writeFile(
      script,
      [
        'process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "child/argv", params: { argv: process.argv.slice(2) } }) + "\\n");',
        'let buffer = "";',
        "process.stdin.on(\"data\", (chunk) => {",
        "  buffer += chunk.toString();",
        '  let index = buffer.indexOf("\\n");',
        "  while (index >= 0) {",
        "    const line = buffer.slice(0, index);",
        "    buffer = buffer.slice(index + 1);",
        "    if (line.trim()) process.stdout.write(`${line}\\n`);",
        '    index = buffer.indexOf("\\n");',
        "  }",
        "});",
        "process.stdin.on(\"end\", () => process.exit(0));",
        "",
      ].join("\n"),
      "utf8",
    );
    const stream = createAcpConnector(
      { command: process.execPath, args: [script], env: { ...process.env } as Record<string, string> },
      ["cmd", "acp"],
      () => undefined,
      promptChannel,
    );
    const reader = stream.readable.getReader();
    const seen: AcpStreamMessage[] = [];
    const next = async (method: string): Promise<AcpStreamMessage> => {
      for (;;) {
        const existing = seen.find((message) => "method" in message && message.method === method);
        if (existing) return existing;
        const { value, done } = await reader.read();
        if (done) throw new Error(`stream ended before ${method}`);
        seen.push(value);
      }
    };
    return { stream, reader, next };
  }

  /** The `--mod-option system-prompt-file=…` value the child was started with. */
  function stagedFile(argv: string[]): string {
    const option = argv.find((arg) => arg.startsWith("system-prompt-file="));
    if (option === undefined) throw new Error(`no prompt flag in ${JSON.stringify(argv)}`);
    return option.slice("system-prompt-file=".length);
  }

  async function promotedChannel(dir: string, modPath: string) {
    const promptsDir = join(dir, "prompts");
    await mkdir(promptsDir, { recursive: true });
    const subagentDir = join(dir, "subagents");
    await mkdir(subagentDir, { recursive: true });
    return { modPath, promptsDir, subagentDir, noticeDir: join(dir, "notices") };
  }

  describeUnix("forwards the prompt it extracts", () => {
    it("allocates a per-child prompt file, writes it before forwarding, and cleans up", async () => {
      const dir = await makeDir();
      const modPath = join(dir, "system-prompt-mod.mjs");
      const channel = await promotedChannel(dir, modPath);
      const { stream, reader, next } = await startConnector(channel);

      const argv = (await next("child/argv") as { params: { argv: string[] } }).params.argv;
      const promptFile = stagedFile(argv);
      expect(argv).toEqual(["--mod", modPath, "--mod-option", `system-prompt-file=${promptFile}`]);
      // The file is the connector's, inside the directory the provider created.
      expect(promptFile.startsWith(`${channel.promptsDir}/`)).toBe(true);
      expect(promptFile.endsWith(".md")).toBe(true);

      const writer = stream.writable.getWriter();
      await writer.write(request("session/prompt", metaPrompt("IGNORED")) as AcpStreamMessage);
      expect(existsSync(promptFile)).toBe(false);

      await writer.write(request("session/new", metaPrompt("ROLE")) as AcpStreamMessage);
      expect(existsSync(promptFile)).toBe(true);
      await expect(readFile(promptFile, "utf8")).resolves.toBe("ROLE");

      // The child echoes the forwarded request, so the write reached it too.
      await next("session/new");

      await writer.close();
      await waitFor(() => !existsSync(promptFile));
      await reader.cancel().catch(() => undefined);
    });

    it("gives each child its own file and a closing child deletes only its own", async () => {
      const dir = await makeDir();
      const modPath = join(dir, "system-prompt-mod.mjs");
      const channel = await promotedChannel(dir, modPath);

      const session = await startConnector(channel);
      const catalog = await startConnector(channel);

      const sessionFile = stagedFile((await session.next("child/argv") as { params: { argv: string[] } }).params.argv);
      const catalogFile = stagedFile((await catalog.next("child/argv") as { params: { argv: string[] } }).params.argv);
      expect(catalogFile).not.toBe(sessionFile);

      // The session's prompt lands first; a catalog child closes before the mod
      // reads. That close must not take the session's staged prompt with it.
      const sessionWriter = session.stream.writable.getWriter();
      await sessionWriter.write(request("session/new", metaPrompt("SESSION ROLE")) as AcpStreamMessage);
      await expect(readFile(sessionFile, "utf8")).resolves.toBe("SESSION ROLE");

      const catalogWriter = catalog.stream.writable.getWriter();
      await catalogWriter.write(request("session/new", metaPrompt("CATALOG")) as AcpStreamMessage);
      await expect(readFile(catalogFile, "utf8")).resolves.toBe("CATALOG");

      await catalogWriter.close();
      await waitFor(() => !existsSync(catalogFile));
      await expect(readFile(sessionFile, "utf8")).resolves.toBe("SESSION ROLE");

      await sessionWriter.close();
      await waitFor(() => !existsSync(sessionFile));
      await session.reader.cancel().catch(() => undefined);
      await catalog.reader.cancel().catch(() => undefined);
    });

    it("spawns without mod flags when no prompt channel is given", async () => {
      const { stream, reader, next } = await startConnector();
      const argv = await next("child/argv");
      expect((argv as { params: { argv: string[] } }).params.argv).toEqual([]);
      await stream.writable.getWriter().close();
      await reader.cancel().catch(() => undefined);
    });
  });
});

interface FakeModCommand {
  name: string;
  description?: string;
  argumentHint?: string;
  handler(input: { args: string; cwd: string }): unknown;
}

interface FakeModCmd {
  addFlag(name: string, spec: unknown): void;
  getFlag(name: string): string | undefined;
  addCommand(command: FakeModCommand): void;
  getModel?(): string;
  on?(type: string, handler: (event: Record<string, unknown>) => void): () => void;
  hooks(hooks: {
    appendSystemPrompt(): string | undefined;
    beforeToolCall?(input: {
      toolCallId: string;
      toolName: string;
      input: Record<string, unknown>;
      signal?: AbortSignal;
    }): Promise<unknown>;
  }): void;
}

/** Load a freshly written mod file and wire it to a stand-in for Command Code's `cmd`. */
async function runMod(promptFile: string): Promise<() => string | undefined> {
  const dir = await makeDir();
  const file = await ensureModFile(dir);
  const mod = (await import(pathToFileURL(file).href)) as { default: (cmd: FakeModCmd) => void };
  const flags = new Map<string, string>([["system-prompt-file", promptFile]]);
  let append: (() => string | undefined) | undefined;
  mod.default({
    addFlag: (name, _spec) => {
      if (!flags.has(name)) flags.set(name, "");
    },
    getFlag: (name) => flags.get(name),
    addCommand: () => undefined,
    hooks: (hooks) => {
      append = hooks.appendSystemPrompt;
    },
  });
  if (!append) throw new Error("the mod registered no appendSystemPrompt hook");
  return append;
}

describe("the generated mod at runtime", () => {
  it("re-reads an empty read instead of caching the absence of a prompt", async () => {
    const dir = await makeDir();
    const promptFile = join(dir, "prompt.md");
    const append = await runMod(promptFile);

    // Nothing staged yet: the hook says "no prompt" and must not memoize it.
    expect(append()).toBeUndefined();

    await writeFile(promptFile, "ROLE", "utf8");
    expect(append()).toBe("ROLE");
  });

  it("keeps the prompt byte-stable once it has read one", async () => {
    const dir = await makeDir();
    const promptFile = join(dir, "prompt.md");
    await writeFile(promptFile, "ROLE", "utf8");
    const append = await runMod(promptFile);

    expect(append()).toBe("ROLE");
    await writeFile(promptFile, "CHANGED", "utf8");
    expect(append()).toBe("ROLE");
  });

  it("returns undefined when the flag names no file", async () => {
    const append = await runMod("");
    expect(append()).toBeUndefined();
  });
});

describe("the generated mod recording notices", () => {
  async function runModWithEvents(
    flags: Map<string, string>,
  ): Promise<{ emit: (type: string, event: Record<string, unknown>) => void }> {
    const dir = await makeDir();
    const file = await ensureModFile(dir);
    const mod = (await import(pathToFileURL(file).href)) as {
      default: (cmd: FakeModCmd) => void;
    };
    const handlers = new Map<string, (event: Record<string, unknown>) => void>();
    mod.default({
      addFlag: (name, _spec) => {
        if (!flags.has(name)) flags.set(name, "");
      },
      getFlag: (name) => flags.get(name),
      addCommand: () => undefined,
      getModel: () => "session-model",
      on: (type, handler) => {
        handlers.set(type, handler);
        return () => undefined;
      },
      hooks: () => undefined,
    });
    return {
      emit: (type, event) => {
        handlers.get(type)?.(event);
      },
    };
  }

  it("writes an info notice the ACP layer would drop", async () => {
    const dir = await makeDir();
    const noticeDir = join(dir, "notices");
    const flags = new Map<string, string>([
      ["notice-dir", noticeDir],
      ["subagent-dir", ""],
    ]);
    const { emit } = await runModWithEvents(flags);

    emit("run_start", { sessionId: "native-session" });
    emit("notice", {
      level: "info",
      message: "jev nudge 1: unfinished work found (79%), continuing",
    });

    const files = (await readdir(noticeDir)).filter((name) => name.endsWith(".json"));
    expect(files).toHaveLength(1);
    const record = JSON.parse(await readFile(join(noticeDir, files[0]!), "utf8")) as {
      id: string;
      sessionId: string;
      level: string;
      message: string;
    };
    expect(record).toMatchObject({
      sessionId: "native-session",
      level: "info",
      message: "jev nudge 1: unfinished work found (79%), continuing",
    });
    expect(record.id).toMatch(/^notice-/);
  });

  it("skips a warning (ACP already forwards it as agent text) and records error", async () => {
    const dir = await makeDir();
    const noticeDir = join(dir, "notices");
    const flags = new Map<string, string>([["notice-dir", noticeDir]]);
    const { emit } = await runModWithEvents(flags);
    emit("run_start", { sessionId: "native-session" });

    emit("notice", { level: "warning", message: "already shown" });
    emit("notice", { level: "error", message: "an error" });
    emit("notice", { message: "no level" });

    const files = (await readdir(noticeDir)).sort();
    expect(files).toHaveLength(2);
    const records = await Promise.all(
      files.map(async (name) => {
        const record = JSON.parse(await readFile(join(noticeDir, name), "utf8")) as {
          level: string;
          message: string;
        };
        return record;
      }),
    );
    expect(records.map((record) => record.level).sort()).toEqual(["error", "info"]);
    expect(records.map((record) => record.message)).toContain("an error");
    expect(records.map((record) => record.message)).not.toContain("already shown");
  });

  it("writes nothing when no notice folder is configured", async () => {
    const dir = await makeDir();
    const flags = new Map<string, string>([["notice-dir", ""]]);
    const { emit } = await runModWithEvents(flags);
    emit("notice", { level: "info", message: "drop me" });
    expect(existsSync(join(dir, "notices"))).toBe(false);
  });
});

async function runModWithQuestions(
  flags: Map<string, string>,
): Promise<
  (input: {
    toolCallId: string;
    toolName: string;
    input: Record<string, unknown>;
    signal?: AbortSignal;
  }) => Promise<unknown>
> {
  const dir = await makeDir();
  const file = await ensureModFile(dir);
  const mod = (await import(pathToFileURL(file).href)) as { default: (cmd: FakeModCmd) => void };
  let before:
    | ((input: {
        toolCallId: string;
        toolName: string;
        input: Record<string, unknown>;
        signal?: AbortSignal;
      }) => Promise<unknown>)
    | undefined;
  mod.default({
    addFlag: (name, _spec) => {
      if (!flags.has(name)) flags.set(name, "");
    },
    getFlag: (name) => flags.get(name),
    addCommand: () => undefined,
    hooks: (hooks) => {
      before = hooks.beforeToolCall;
    },
  });
  if (!before) throw new Error("the mod registered no beforeToolCall hook");
  return before;
}

describe("the generated mod answering questions", () => {
  it("hands the answered question back as the tool result", async () => {
    const dir = await makeDir();
    const questionDir = join(dir, "questions");
    const before = await runModWithQuestions(
      new Map([
        ["question-dir", questionDir],
        ["system-prompt-file", ""],
      ]),
    );

    const pending = before({
      toolCallId: "call-1",
      toolName: "ask_user_question",
      input: {
        questions: [{ header: "Approach", question: "Which one?", options: ["A", "B"] }],
      },
    });

    const requestFile = join(questionDir, "request-call-1.json");
    const deadline = Date.now() + 3_000;
    while (!existsSync(requestFile)) {
      if (Date.now() > deadline) throw new Error("the mod never wrote its request");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const request = JSON.parse(await readFile(requestFile, "utf8")) as {
      id: string;
      questions: unknown[];
    };
    expect(request.id).toBe("call-1");
    expect(request.questions).toHaveLength(1);

    await writeFile(
      join(questionDir, "answer-call-1.json"),
      JSON.stringify({ answers: { Approach: "Take the other path" } }),
      "utf8",
    );
    await expect(pending).resolves.toEqual({
      result: [{ type: "text", text: "Which one? \u2192 Take the other path" }],
    });
  });

  it("reports a dismissed question without failing the run", async () => {
    const dir = await makeDir();
    const questionDir = join(dir, "questions");
    const before = await runModWithQuestions(
      new Map([
        ["question-dir", questionDir],
        ["system-prompt-file", ""],
      ]),
    );
    const pending = before({
      toolCallId: "call-2",
      toolName: "ask_user_question",
      input: { questions: [{ header: "Approach", question: "Which one?", options: ["A"] }] },
    });
    const answerFile = join(questionDir, "answer-call-2.json");
    const deadline = Date.now() + 3_000;
    while (!existsSync(join(questionDir, "request-call-2.json"))) {
      if (Date.now() > deadline) throw new Error("the mod never wrote its request");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await writeFile(answerFile, JSON.stringify({ cancelled: true }), "utf8");
    await expect(pending).resolves.toEqual({
      result: [{ type: "text", text: "User declined to answer questions" }],
    });
  });

  it("leaves other tools untouched", async () => {
    const before = await runModWithQuestions(
      new Map([
        ["question-dir", ""],
        ["system-prompt-file", ""],
      ]),
    );
    await expect(
      before({ toolCallId: "call-3", toolName: "read_file", input: {} }),
    ).resolves.toBeUndefined();
  });
});

async function runModCommands(flags: Map<string, string>): Promise<Map<string, FakeModCommand>> {
  const dir = await makeDir();
  const file = await ensureModFile(dir);
  const mod = (await import(pathToFileURL(file).href)) as { default: (cmd: FakeModCmd) => void };
  const commands = new Map<string, FakeModCommand>();
  mod.default({
    addFlag: (name, _spec) => {
      if (!flags.has(name)) flags.set(name, "");
    },
    getFlag: (name) => flags.get(name),
    addCommand: (command) => {
      commands.set(command.name, command);
    },
    hooks: () => undefined,
  });
  return commands;
}

describe("the generated mod's slash commands", () => {
  const flags = () =>
    new Map([
      ["system-prompt-file", ""],
      ["question-dir", ""],
    ]);

  it("registers exactly the commands the connector advertises", async () => {
    const commands = await runModCommands(flags());
    expect([...commands.keys()].sort()).toEqual(
      PASEO_COMMANDS.map((command) => command.name).sort(),
    );
  });

  it("init asks the model to write AGENTS.md", async () => {
    const commands = await runModCommands(flags());
    const result = commands.get("init")?.handler({ args: "", cwd: "/tmp" }) as {
      prompt: string;
    };
    expect(result.prompt).toContain("AGENTS.md");
    expect(result.prompt).toContain("build, test, and typecheck");
  });

  it("review targets the PR it is given", async () => {
    const commands = await runModCommands(flags());
    const result = commands.get("review")?.handler({ args: "42", cwd: "/tmp" }) as {
      prompt: string;
    };
    expect(result.prompt).toContain("pull request 42");
    expect(result.prompt).toContain("gh pr diff 42");
  });

  it("btw explains its usage when there is no question", async () => {
    const commands = await runModCommands(flags());
    expect(commands.get("btw")?.handler({ args: "  ", cwd: "/tmp" })).toEqual({
      message: "Usage: /btw <question>",
    });
    expect(commands.get("btw")?.handler({ args: "why?", cwd: "/tmp" })).toEqual({
      prompt: "why?",
    });
  });

  it("help explains where the terminal-only commands went", async () => {
    const commands = await runModCommands(flags());
    const result = commands.get("help")?.handler({ args: "", cwd: "/tmp" }) as {
      message: string;
    };
    expect(result.message).toContain("terminal-only");
    expect(result.message).toContain("/compact");
  });
});
