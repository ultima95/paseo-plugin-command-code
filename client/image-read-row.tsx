import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Text, View } from "react-native";

import { imageReadRpc, type ImageReadData } from "../shared/image-read";

type Loaded =
  | { status: "loading" }
  | { status: "ready"; uri: string }
  | { status: "error"; message: string };

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/**
 * The picture the agent looked at, instead of the "Read image … and attached it
 * below" line Paseo would otherwise show. Command Code puts the image only in
 * the tool result, and its ACP translator drops everything but text, so the
 * bytes are read again here from the path the call was made with.
 */
export function ImageReadRow(props: PluginTimelineItemProps<ImageReadData>) {
  const { theme, layout, item } = props;
  const readImage = useRpc(imageReadRpc);
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [aspectRatio, setAspectRatio] = useState(16 / 9);

  const { path, mimeType } = item.data;

  useEffect(() => {
    let active = true;
    setLoaded({ status: "loading" });
    readImage({ path })
      .then((result) => {
        if (active) {
          setLoaded({ status: "ready", uri: `data:${result.mimeType};base64,${result.base64}` });
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoaded({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      active = false;
    };
  }, [readImage, path]);

  // The `onLoad` event carries `nativeEvent.source` on native but a bare DOM
  // event on web, so the size is measured through `Image.getSize`, which
  // reports natural dimensions on both.
  const uri = loaded.status === "ready" ? loaded.uri : null;
  useEffect(() => {
    if (uri === null) return;
    let active = true;
    Image.getSize(
      uri,
      (width, height) => {
        if (active && width > 0 && height > 0) setAspectRatio(width / height);
      },
      () => {
        // The picture still draws at the fallback ratio.
      },
    );
    return () => {
      active = false;
    };
  }, [uri]);

  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
        {`Read image ${fileName(path)}`}
      </Text>
      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
          borderWidth: 1,
          borderRadius: 8,
          overflow: "hidden",
          minHeight: layout.compact ? 96 : 120,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {loaded.status === "ready" ? (
          <Image
            source={{ uri: loaded.uri }}
            accessibilityLabel={`Image read from ${path}`}
            resizeMode="contain"
            style={{ width: "100%", aspectRatio }}
          />
        ) : loaded.status === "error" ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12, padding: 12 }}>
            {loaded.message}
          </Text>
        ) : (
          <ActivityIndicator color={theme.colors.foregroundMuted} />
        )}
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
        {mimeType}
      </Text>
    </View>
  );
}
