# pi-quick-question

[![npm version](https://img.shields.io/npm/v/pi-quick-question)](https://www.npmjs.com/package/pi-quick-question)
[![CI](https://github.com/HossinAmin/pi-quick-question/actions/workflows/ci.yml/badge.svg)](https://github.com/HossinAmin/pi-quick-question/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/npm/l/pi-quick-question)](./LICENSE)

A [Pi Coding Agent](https://pi.dev) extension that lets the agent ask you multiple-choice questions. Instead of typing a reply, you pick an answer with the arrow keys.

```text
────────────────────────────────────────────────────────────
 Which database should the new service use?

> 1. Postgres
     Relational, already used by the billing service
  2. SQLite
  3. I'll answer in my own words
  4. Can you clarify the question?

 ↑↓ navigate • Enter to select • Esc to cancel
────────────────────────────────────────────────────────────
```

The agent supplies 2 to 4 options. Two more are always added:

- **I'll answer in my own words** opens a text box so you can type a free-form reply.
- **Can you clarify the question?** asks the agent to rephrase the question, and offer different options if that helps.

The package is one TypeScript file with no runtime dependencies.

## Install

```bash
pi install npm:pi-quick-question
```

Then restart Pi or run `/reload`.

## Usage

The extension registers an `ask_question` tool and adds guidance to the system prompt telling the agent to use it whenever it needs you to choose between a few concrete options. You don't need to do anything: when the agent has a question, the picker appears.

| Key | Action |
|---|---|
| `↑` / `↓` | Move between options |
| `Enter` | Select the option, or submit your typed answer |
| `Esc` | Cancel the question, or leave the text box and return to the options |

Submitting an empty answer also returns you to the options.

The picker needs Pi's interactive terminal UI. In print or RPC mode, the tool tells the agent to ask the question as plain text instead.

## Grill Me mode

Grill Me mode is for quiz sessions, such as rehearsing a design review or an interview. While it is on, the agent must ask every question through `ask_question` instead of as plain text.

The mode turns on automatically when a skill named `grill-me` loads, either because the agent reads a `grill-me/SKILL.md` file or because you run `/skill:grill-me`. This package does not include that skill; use your own.

You can also control it with a command:

| Command | Effect |
|---|---|
| `/grill on` | Turn Grill Me mode on |
| `/grill off` | Turn Grill Me mode off |
| `/grill` or `/grill status` | Show whether the mode is on |

The mode is saved in the session, so it stays on after `/reload` or when you resume the session.

## Development

```bash
bun install
bun run typecheck
bun run test
```

See [AGENTS.md](./AGENTS.md) for the branch, commit, and release workflow.

## License

[MIT](./LICENSE)
