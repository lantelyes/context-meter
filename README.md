# context-meter

Three quiet rows in the Claude Code status line: which model and effort, where the session runs, and what is filling the context window before auto-compaction.

```
Opus 5.5 ━━━── high  shop ▸ checkout-redesign  ⎇ fix/checkout-address-autocomplete  6m      33% used · 244k left
████████████████████████████████████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░
■ messages 84k  ■ memory files 21k  ■ system tools 13k  ■ system prompt 5k                              compacts ┘
```

The bar is drawn in solid coloured cells, one colour per category, then dark cells for what is free.

The rows take the place of whatever a `statusLine` command in your settings prints. They are drawn in terminal sessions only.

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

- **The first row** names the model, its effort as five pips (low is one, max is all five) and the level's name, the repository, the worktree after `▸` when the session is not in the repository's main copy, the branch after `⎇`, and how long the session has run. The effort appears after the first response, and not at all on a model without effort. In a narrow terminal the branch is dropped first, then the worktree, then the effort's name.
- **The summary** at the right of the first row is the share of the space before auto-compaction in use, and how many tokens are left before it runs. A leading `≈` means the figure is an estimate, which is the case before the first response and just after a compaction.
- **The bar** spans the space up to auto-compaction: the auto-compact reserve is not drawn. Coloured cells are what is used, one colour per category; dark cells are what is free. The bar ends where auto-compaction runs, which the `compacts ┘` mark under its end points to.
- **The legend** names the four largest categories and their size in tokens. Everything smaller is merged into `other`. A category keeps its colour for the whole session, even when the sizes change order. In a narrow terminal the smallest entries are dropped so the row never wraps.
- **Colour** of the percentage turns amber at 75% of the space before auto-compaction and coral at 90%, where a `/compact` hint also appears.
- **Fewer rows** are drawn when the footer has less room: the legend goes first, then the bar.

## When it helps

1. Deciding when to run `/compact` or `/clear`, before auto-compaction decides for you.
2. Seeing what a session costs before you type anything: the system prompt, tools, skills and memory files that are loaded at the start.
3. Noticing which category is growing during a long task, for example messages after a run of large tool results.

## What it does on your machine

- Reads the session's context usage from Claude Code: token counts per category, the window size and the auto-compact threshold. It reads this when a session starts, after each turn, shortly after a tool call, a slash command or a compaction, and every 5 seconds in an interactive terminal session.
- Asks Claude Code for the session's model, when the session began, and the repository, worktree and branch of the working directory (Claude Code finds these with your version control system, for Git by running `git`). It asks when a session starts, shortly after a slash command, and every 5 seconds in an interactive terminal session.
- Reads the effort level of each request the main conversation sends to the model, and nothing else of the request.
- Keeps four small values in the session's own state: the last reading, which colour each category was given, the model and working copy, and the effort level. They are gone when the session ends. Nothing is kept across sessions.
- Draws its three rows in the status line, in place of the output of any `statusLine` command.

It does not read the content of your conversation, your files or your memory. It makes no network requests, starts no processes of its own, reads and writes no files, sends no telemetry and changes no settings. It adds no tools or instructions for the model.

## Troubleshooting

- **No rows appear.** The rows are drawn only in a terminal session, only once a first reading exists, and only when the footer has a row to spare. Check that the plugin is enabled with `/plugin`, then run `/reload-plugins`.
- **My own status line is gone.** The meter draws in its place. Disable the plugin with `/plugin` to get your `statusLine` command's output back.
- **The bar shows no colour.** The bar is drawn as cells with a background colour. Use a terminal that shows 24-bit colour.
- **The effort pips are missing.** They appear after the first response of the session, and never on a model without effort.
- **The legend or the branch is missing.** The terminal is too narrow to fit them. Widen the window.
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
