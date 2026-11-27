import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Command Code reads an image by base64-encoding it into the tool result, but
 * its ACP translator keeps only the `text` blocks, so Paseo receives the
 * "Read image … and attached it below for viewing" summary and nothing else.
 * The path survives in the call's raw input, so the client can ask the daemon
 * for the bytes again and draw the picture the agent saw.
 */
export const IMAGE_READ_KIND = "image-read";
export const IMAGE_READ_VERSION = 1;

/** The data the transformer hands the renderer. */
export type ImageReadData = {
  path: string;
  mimeType: string;
};

export const imageReadDataSchema: z.ZodType<ImageReadData> = z.object({
  path: z.string().min(1),
  mimeType: z.string().min(1),
});

/**
 * The extensions Command Code attaches for vision (`isVisionImagePath`). TIFF
 * is one of its types but no client decodes it, so it stays a plain text read.
 */
const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
};

/**
 * The media type for a path Command Code would attach, or `undefined` when the
 * read is an ordinary text read. An attached image always carries an absolute
 * path: `readImageForVision` declines a relative one.
 */
export function imageMimeType(path: string): string | undefined {
  if (!path.startsWith("/")) return undefined;
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return undefined;
  return MIME_BY_EXTENSION[name.slice(dot).toLowerCase()];
}

/**
 * The completed Read row's detail, as Paseo hands it to a client transformer.
 * `content` is the text Paseo received; everything but text was dropped by the
 * ACP translator.
 */
export type ReadDetailShape = {
  type: string;
  filePath?: string;
  content?: string;
};

/**
 * The path of an image Command Code attached to a Read call, or `null` for any
 * other row. An attached image is the only read whose result opens with
 * "Read image … and attached it below"; a read of a `.png` that Command Code
 * did not attach carries the file's text or a "too large" note instead, so this
 * test never replaces one.
 */
export function attachedImagePath(detail: ReadDetailShape): string | null {
  if (detail.type !== "read") return null;
  if (!detail.content?.startsWith("Read image ")) return null;
  const filePath = detail.filePath ?? "";
  return imageMimeType(filePath) ? filePath : null;
}

export const imageReadRpc = defineRpc({
  name: "image.read",
  input: z.object({ path: z.string().min(1) }),
  output: z.object({ base64: z.string(), mimeType: z.string() }),
});
