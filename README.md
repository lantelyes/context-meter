# context-meter

Two quiet rows under the Claude Code prompt that show what is filling the context window: a bar split by category, a compact legend, and the share used.

```
  ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁
  ■ system prompt 5k  ■ system tools 13k  ■ messages 412k    44% · 527k free
```

## Install

At the prompt of a terminal session:

```
/plugin install context-meter --marketplace lantelyes/context-meter
```

From a shell:

```
claude plugin install context-meter --marketplace lantelyes/context-meter
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `lantelyes/context-meter`, then Add plugin. The rows are drawn in terminal sessions only.

There is nothing to configure.

## Reading the rows

- **The bar** spans the whole context window. Coloured blocks are what is used, one colour per category; the dim line along the bottom is what is free, including the auto-compact reserve.
- **The legend** names the four largest categories and their size in tokens. Everything smaller is merged into `other`. A category keeps its colour for the whole session, even when the sizes change order. In a narrow terminal the smallest entries are dropped so the row never wraps.
- **The summary** on the right is the share of the window in use and the space left before auto-compaction. A leading `≈` means the figure is an estimate, which is the case before the first response and just after a compaction.
- **Colour** of the percentage turns amber at 75% of the space before auto-compaction and coral at 90%, where a `/compact` hint also appears.

## When it helps

1. Deciding when to run `/compact` or `/clear`, before auto-compaction decides for you.
2. Seeing what a session costs before you type anything: the system prompt, tools, skills and memory files that are loaded at the start.
3. Noticing which category is growing during a long task, for example messages after a run of large tool results.

## What it does on your machine

- Reads the session's context usage from Claude Code: token counts per category, the window size and the auto-compact threshold. It reads this when a session starts, after each turn, shortly after a tool call, a slash command or a compaction, and every 5 seconds in an interactive terminal session.
- Keeps two small values in the session's own state: the last reading and which colour each category was given. They are gone when the session ends. Nothing is kept across sessions.
- Draws its two rows under the prompt's hint line.

It does not read the content of your conversation, your files or your memory. It makes no network requests, runs no processes, reads and writes no files, sends no telemetry and changes no settings. It adds no tools or instructions for the model.

## Troubleshooting

- **No rows appear.** The rows are drawn only in a terminal session, and only once a first reading exists. Check that the plugin is enabled with `/plugin`, then run `/reload-plugins`.
- **The bar shows gaps or sits unevenly.** The bar uses the block characters `▄` and `▁`. Use a terminal font that includes Unicode block elements; most monospace fonts do.
- **The legend is missing entries.** The terminal is too narrow to fit them beside the summary. Widen the window.
- **The percentage starts with `≈`.** That reading is an estimate. It becomes exact after the next response.

## Support

Report a problem or ask a question at https://github.com/lantelyes/context-meter/issues.

## Development

```
claude plugin validate .
claude plugin test .
```

The layout is pure and lives in `hooks/meter.ts`; the hooks that measure and draw are in `hooks/register.tsx`.

## License

MIT. See [LICENSE](LICENSE).
