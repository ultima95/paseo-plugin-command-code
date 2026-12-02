import type { PluginClientContext } from "@getpaseo/plugin/client";

import { ImageReadRow } from "./client/image-read-row";
import { SubagentRunRow } from "./client/subagent-run-row";
import {
  attachedImagePath,
  IMAGE_READ_KIND,
  IMAGE_READ_VERSION,
  imageMimeType,
  imageReadDataSchema,
} from "./shared/image-read";
import {
  subagentRunData,
  subagentRunDataSchema,
  SUBAGENT_KIND,
  SUBAGENT_VERSION,
} from "./shared/subagent-run";

/**
 * Command Code's image read, drawn as the image. Paseo's `read` detail carries
 * text only, so the row is replaced with a plugin row that fetches the bytes
 * back through the plugin RPC.
 */
export default function contribute(client: PluginClientContext): () => void {
  const disposeTransformer = client.addTimelineTransformer({
    id: "image-read",
    query: { itemType: "tool_call" },
    transform({ item }) {
      const path = attachedImagePath(item.detail);
      if (path === null) return undefined;
      return {
        items: [
          {
            type: "plugin" as const,
            kind: IMAGE_READ_KIND,
            version: IMAGE_READ_VERSION,
            data: { path, mimeType: imageMimeType(path) ?? "image/png" },
          },
        ],
      };
    },
  });
  const disposeRenderer = client.addTimelineRenderer({
    kind: IMAGE_READ_KIND,
    version: IMAGE_READ_VERSION,
    schema: imageReadDataSchema,
    Component: ImageReadRow,
  });

  // A delegated agent's core card has no body and no way into the child, so it
  // becomes a row that names the model and lists the child's tool calls.
  const disposeSubagentTransformer = client.addTimelineTransformer({
    id: "subagent-run",
    query: { itemType: "tool_call" },
    transform({ item }) {
      const data = subagentRunData(item);
      if (data === null) return undefined;
      return {
        items: [
          { type: "plugin" as const, kind: SUBAGENT_KIND, version: SUBAGENT_VERSION, data },
        ],
      };
    },
  });
  const disposeSubagentRenderer = client.addTimelineRenderer({
    kind: SUBAGENT_KIND,
    version: SUBAGENT_VERSION,
    schema: subagentRunDataSchema,
    Component: SubagentRunRow,
  });

  return () => {
    disposeTransformer();
    disposeRenderer();
    disposeSubagentTransformer();
    disposeSubagentRenderer();
  };
}
