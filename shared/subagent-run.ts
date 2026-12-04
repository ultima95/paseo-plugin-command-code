import { z } from "zod";

/**
 * The row that replaces a Command Code `sub_agent` launch marker. Paseo draws
 * that marker without a body and without a way into the child, so this plugin
 * draws its own row: the task, the model the child ran, and the tool calls it
 * made.
 */
export const SUBAGENT_KIND = "subagent-run";
export const SUBAGENT_VERSION = 1;

export type SubagentAction = {
  index: number;
  toolName: string;
  summary?: string;
};

export type SubagentRunData = {
  callId: string;
  task: string;
  subagentType?: string;
  model?: string;
  background: boolean;
  status: "running" | "completed" | "failed" | "canceled";
  actions: SubagentAction[];
};

export const subagentRunDataSchema: z.ZodType<SubagentRunData> = z.object({
  callId: z.string().min(1),
  task: z.string(),
  subagentType: z.string().optional(),
  model: z.string().optional(),
  background: z.boolean(),
  status: z.enum(["running", "completed", "failed", "canceled"]),
  actions: z.array(
    z.object({
      index: z.number(),
      toolName: z.string(),
      summary: z.string().optional(),
    }),
  ),
});

/**
 * The `sub_agent` detail as Paseo hands it to a client transformer. The model
 * rides on the row's metadata, because the detail has no field for it.
 */
export type SubAgentDetailShape = {
  type: string;
  subAgentType?: string;
  description?: string;
  actions?: Array<{ index?: number; toolName?: string; summary?: string }>;
};

export type SubAgentRowShape = {
  type: string;
  name?: string;
  callId?: string;
  status?: string;
  metadata?: Record<string, unknown>;
  detail?: SubAgentDetailShape;
};

/**
 * The data for a `subagent-run` row, or `null` for any other timeline item.
 *
 * The `sub_agent` detail is this bridge's own: Paseo's ACP row for the same
 * call carries `unknown`, and the merge keeps the richer detail. The row's
 * title cannot be matched on, because Paseo fills the name from the ACP title
 * ("Agent: explore") after the bridge's own "Agent" row arrives.
 */
export function subagentRunData(item: SubAgentRowShape): SubagentRunData | null {
  const detail = item.detail;
  if (!detail || detail.type !== "sub_agent") return null;
  const callId = item.callId ?? "";
  if (!callId) return null;
  const model = typeof item.metadata?.model === "string" ? item.metadata.model : undefined;
  const task = detail.description ?? "";
  const status = subagentStatus(item.status);
  return {
    callId,
    task,
    ...(detail.subAgentType ? { subagentType: detail.subAgentType } : {}),
    ...(model ? { model } : {}),
    background: item.metadata?.background === true,
    status,
    actions: (detail.actions ?? [])
      .filter((action) => typeof action.toolName === "string")
      .map((action, index) => ({
        index: typeof action.index === "number" ? action.index : index + 1,
        toolName: action.toolName ?? "",
        ...(action.summary ? { summary: action.summary } : {}),
      })),
  };
}

function subagentStatus(status: string | undefined): SubagentRunData["status"] {
  if (status === "failed") return "failed";
  if (status === "canceled") return "canceled";
  if (status === "completed") return "completed";
  return "running";
}
