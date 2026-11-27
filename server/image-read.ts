import { readFile, stat } from "node:fs/promises";
import type { RpcInput } from "@getpaseo/plugin";
import { imageMimeType, imageReadRpc } from "../shared/image-read";

/**
 * Base64 costs a third more than the file, and a phone closes a single send
 * above 16 MiB. An image the agent could attach is capped lower than this; the
 * limit only keeps a rendering request from moving an unreasonable payload.
 */
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Re-read one image a Read call attached. The path comes from the tool call
 * rather than a picker, so the extension allowlist is what keeps this from
 * being a general-purpose file read for the client.
 */
export async function readImage({ path }: RpcInput<typeof imageReadRpc>) {
  const mimeType = imageMimeType(path);
  if (!mimeType) throw new Error(`Not an image Command Code attaches: ${path}`);
  const info = await stat(path);
  if (!info.isFile()) throw new Error(`Not a file: ${path}`);
  if (info.size > MAX_BYTES) {
    throw new Error(`Image too large to display (${info.size} bytes, max ${MAX_BYTES}): ${path}`);
  }
  const bytes = await readFile(path);
  return { base64: bytes.toString("base64"), mimeType };
}
