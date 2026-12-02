import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import type { SubagentRunData } from "../shared/subagent-run";

const STATUS_COLORS = {
  running: "statusWarning",
  completed: "foregroundMuted",
  failed: "statusDanger",
  canceled: "foregroundMuted",
} as const;

/**
 * A delegated agent as its own expandable row. Paseo's own `sub_agent` card is
 * a launch marker with no body and no way into the child, so this row says what
 * the plugin knows: the task, the model the child ran, and every tool call it
 * made.
 */
export function SubagentRunRow(props: PluginTimelineItemProps<SubagentRunData>) {
  const { theme, layout, item } = props;
  const [expanded, setExpanded] = useState(false);

  const { task, subagentType, model, background, status, actions } = item.data;
  const statusColor = theme.colors[STATUS_COLORS[status]];
  const label = subagentType ?? "Subagent";
  const detail = [model, background ? "background" : undefined].filter(Boolean).join(" · ");

  return (
    <View style={{ gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? "Collapse" : "Expand"} ${label}: ${task}`}
        onPress={() => setExpanded((value) => !value)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingVertical: layout.compact ? 6 : 4,
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, width: 10 }}>
          {expanded ? "▾" : "▸"}
        </Text>
        <Text style={{ color: theme.colors.foreground, fontSize: 13 }} numberOfLines={1}>
          {label}
        </Text>
        <Text
          style={{ color: theme.colors.foregroundMuted, fontSize: 13, flexShrink: 1 }}
          numberOfLines={1}
        >
          {task}
        </Text>
        {detail ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: statusColor,
          }}
        />
      </Pressable>
      {expanded ? (
        <View style={{ gap: 3, paddingLeft: 20, paddingBottom: 4 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {`Model: ${model ?? "the session's model"}`}
          </Text>
          {actions.length > 0 ? (
            actions.map((action) => (
              <Text
                key={`${action.index}:${action.toolName}`}
                style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}
                numberOfLines={1}
              >
                {action.summary ? `${action.toolName} · ${action.summary}` : action.toolName}
              </Text>
            ))
          ) : (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              No tool calls reported.
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}
