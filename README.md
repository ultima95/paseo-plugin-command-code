# Paseo Command Code provider

Adds [Command Code](https://commandcode.ai) as a provider in [Paseo](https://paseo.sh).

Command Code's CLI ships an Agent Client Protocol server (`cmd acp`), and Paseo has a
first-class ACP shim (`runAcpProvider`). This plugin is a thin registration: Paseo owns the
process, session lifecycle, permissions, and timeline conversion, and Command Code supplies
the models, modes, and tools.

## Requirements

- Paseo 0.12.0 or later on the daemon.
- The Command Code CLI on the daemon machine, signed in:

  ```bash
  npm i -g command-code
  cmd login
  ```

  For unattended daemons, set `COMMAND_CODE_API_KEY` instead of running `cmd login`.

## Install

```bash
paseo plugin install /absolute/path/to/command-code-provider
paseo plugin ls
```

The provider id is `command-code`. Pick it in the model picker, or set it as a default via
`agents.providers`.

## What you get

- **Models and effort**: Command Code's catalog and reasoning-effort options appear in the
  composer. The list is discovered from the running CLI, so it stays current with your plan.
- **Modes**: Standard, Accept Edits, Plan, Don't Ask, and Bypass Permissions.
- **Persistence**: the ACP server supports session load and resume, so agents reopen where
  they left off.
- **Permissions**: file edits and shell commands surface as normal Paseo permission prompts.
- **Questions**: `ask_user_question` opens Paseo's question form instead of a fixed button row,
  so you can pick a suggested option, type an answer of your own, skip the question, or step
  through several questions before submitting.
- **Slash commands**: `/help`, `/init`, `/review [PR]`, and `/btw <question>` appear in the
  composer alongside Command Code's skills and custom commands. Command Code's terminal-only
  commands stay in the TUI; Paseo's own controls cover models, modes, usage, and sessions.
- **Subagents**: each `agent`/`task` call becomes a Paseo subagent with its own timeline, live
  inner tool steps, and final result. The parent's "Agent" row becomes an expandable card that
  names the model the child ran and lists the tool calls it made — Paseo's own `sub_agent` card
  is a launch marker with no body, so the plugin draws its own. The run also shows up in Paseo's
  Subagents panel.
- **Images**: image prompts are supported; audio is not. When the agent reads an image
  file, the timeline draws the picture instead of the "attached it below" line, because
  Command Code's ACP layer keeps only the text of a tool result and drops the image.
- **Notices**: info notices reach the timeline even though Command Code's ACP layer forwards
  only warnings. So a mod that speaks through `cmd.ui.notify` — such as `jev-nudge`'s
  "unfinished work found, continuing" — shows as a notice row instead of disappearing.
- **Usage**: Paseo's usage view shows the plan, 5-hour and weekly limits, credit balance,
  cloud minutes, and billing period, read from the same endpoints as the CLI's `/usage`
  overlay. See it with `paseo usage ls` or in the app's usage view.

## Configuration

Override the launch command or environment in `~/.paseo/config.json`, then run `paseo reload`:

```json
{
  "agents": {
    "providers": {
      "command-code": {
        "command": ["cmd", "acp"],
        "env": { "COMMAND_CODE_API_KEY": "..." }
      }
    }
  }
}
```

The usage view reads the same login. It uses `COMMAND_CODE_API_KEY` from the daemon
environment or the provider's configured `env`, and falls back to `~/.commandcode/auth.json`.

## Development

```bash
npm install --include=dev   # dev dependencies are needed for typechecking
npm run typecheck
paseo plugin install /absolute/path/to/command-code-provider
paseo plugin reload command-code
paseo plugin logs command-code
```

Paseo supplies the runtime modules (`@getpaseo/plugin`, `zod`); they are development
dependencies here only so the plugin typechecks locally.

## Layout

```
paseo-plugin.json     plugin manifest
index.client.tsx      client entry, replaces image reads and subagent cards with plugin rows
index.server.ts       server entry, registers the provider, usage source, and image RPC
client/image-read-row.tsx  draws the image an agent read
client/subagent-run-row.tsx  draws a delegated agent with its model and tool calls
server/provider.ts    the ACP provider registration and status probe
server/acp-connector.ts  owns the ACP transport so provider updates are observable
server/subagents.ts   projects `agent`/`task` calls into Paseo child sessions
server/subagent-models.ts  reads the model each child ran from the staged mod
server/notices.ts     replays the info notices Command Code's ACP layer drops
server/image-read.ts  re-reads one attached image for the client
server/usage.ts       the Command Code usage source
server/system-prompt-mod.ts  the staged mod: system prompt, questions, subagent models, notices
shared/image-read.ts  the image RPC contract and the attached-read test
shared/subagent-run.ts  the subagent row contract and the transformer's test
icon.svg              provider icon
```
