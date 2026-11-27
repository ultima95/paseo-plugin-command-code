import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { attachedImagePath, imageMimeType } from "../shared/image-read";
import { readImage } from "./image-read";

const scratch: string[] = [];

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function imageFile(name: string, bytes: Buffer | string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "paseo-command-code-image-"));
  scratch.push(dir);
  const path = join(dir, name);
  await writeFile(path, bytes);
  return path;
}

describe("imageMimeType", () => {
  it("recognises the extensions Command Code attaches", () => {
    expect(imageMimeType("/tmp/shot.png")).toBe("image/png");
    expect(imageMimeType("/tmp/shot.JPG")).toBe("image/jpeg");
    expect(imageMimeType("/tmp/shot.jpeg")).toBe("image/jpeg");
    expect(imageMimeType("/tmp/shot.gif")).toBe("image/gif");
    expect(imageMimeType("/tmp/shot.webp")).toBe("image/webp");
    expect(imageMimeType("/tmp/shot.bmp")).toBe("image/bmp");
  });

  it("leaves text reads and relative paths alone", () => {
    expect(imageMimeType("/tmp/notes.md")).toBeUndefined();
    expect(imageMimeType("/tmp/scan.tiff")).toBeUndefined();
    // Command Code declines a relative path before it attaches an image, so a
    // relative one is never a picture the agent saw.
    expect(imageMimeType("shot.png")).toBeUndefined();
    expect(imageMimeType("/tmp/no-extension")).toBeUndefined();
    expect(imageMimeType("/tmp/.png")).toBeUndefined();
  });
});

describe("attachedImagePath", () => {
  // The exact row Command Code's ACP server sends for an attached image.
  const attached = {
    type: "read",
    filePath: "/tmp/probe.png",
    content: "Read image probe.png and attached it below for viewing (642 B, image/jpeg).",
  };

  it("returns the path of an attached image", () => {
    expect(attachedImagePath(attached)).toBe("/tmp/probe.png");
  });

  it("ignores an ordinary read of an image", () => {
    const text = { ...attached, content: "Read 1/1 file\nBinary file: image/png" };
    expect(attachedImagePath(text)).toBeNull();
  });

  it("ignores an oversized image Command Code declined to attach", () => {
    const tooLarge = {
      ...attached,
      content: "Image too large to attach (40000000 bytes, max 33554432): /tmp/probe.png",
    };
    expect(attachedImagePath(tooLarge)).toBeNull();
  });

  it("ignores rows that are not reads", () => {
    expect(attachedImagePath({ ...attached, type: "shell" })).toBeNull();
    expect(attachedImagePath({ type: "read", content: attached.content })).toBeNull();
  });
});

describe("readImage", () => {
  it("returns the bytes and the media type the extension names", async () => {
    const path = await imageFile("pixel.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await expect(readImage({ path })).resolves.toEqual({
      base64: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64"),
      mimeType: "image/png",
    });
  });

  it("refuses a path that is not an image Command Code attaches", async () => {
    const path = await imageFile("notes.md", "hello");
    await expect(readImage({ path })).rejects.toThrow("Not an image Command Code attaches");
  });

  it("refuses a path that does not exist", async () => {
    await expect(readImage({ path: "/tmp/definitely-missing-shot.png" })).rejects.toThrow();
  });
});
