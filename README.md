# DockBar usage mod for Claude Code

This mod feeds the AI usage widget in [DockBar](https://limedot.io/dockbar/), a Mac app that puts widgets beside your Dock. It works in every Claude Code session, the desktop app included.

After each reply it writes your context, 5 hour and weekly figures to DockBar's folder on this Mac. It sends nothing anywhere: no network, no model calls, no other programs. It writes only after DockBar's AI usage has been set up.

## Install

In Claude Code, run these two commands:

```
/plugin marketplace add pjotrs-osnovskis/dockbar-mod
/plugin install dockbar-usage@limedot
```

Then send any message. DockBar shows your numbers within a few seconds.

## Remove

```
/plugin uninstall dockbar-usage@limedot
```

## What it writes

One small JSON file per session in `~/Library/Application Support/io.limedot.DockBar/claude/`. Files older than a week are deleted when a new session starts. The code is in `dockbar-usage/hooks`.

DockBar and this mod are made by LIMEDOT. They are not made or endorsed by Anthropic.

MIT licence.
