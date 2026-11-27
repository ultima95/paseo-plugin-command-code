import type { PluginClientContext } from "@getpaseo/plugin/client";

import { ImageReadRow } from "./client/image-read-row";
import {
  attachedImagePath,
  IMAGE_READ_KIND,
  IMAGE_READ_VERSION,
  imageMimeType,
  imageReadDataSchema,
} from "./shared/image-read";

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
  return () => {
    disposeTransformer();
    disposeRenderer();
  };
}
