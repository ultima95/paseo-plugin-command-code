import type { PluginServerContext } from "@getpaseo/plugin/server";
import { imageReadRpc } from "./shared/image-read";
import { readImage } from "./server/image-read";
import { createProvider } from "./server/provider";
import { createUsageSource } from "./server/usage";

export default function contribute(server: PluginServerContext) {
  server.registerProvider(createProvider());
  server.registerUsageSource(createUsageSource());
  server.handle(imageReadRpc, readImage);
  return () => {};
}
