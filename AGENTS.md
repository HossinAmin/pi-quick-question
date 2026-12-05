# AGENTS.md

## Project overview

`pi-quick-question` is a single-file Pi Coding Agent extension. The entrypoint is `src/index.ts`; there is no build step because Pi loads TypeScript through Jiti.

It registers the `ask_question` tool, the `/grill` command, and Grill Me mode, which forces `ask_question` for every question while a `grill-me` skill is active.

Keep the package lightweight. Do not add runtime dependencies unless they are essential. `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`, and `typebox` are supplied by Pi: keep them in `peerDependencies` with `"*"` and pinned in `devDependencies`, never in `dependencies`.

`package.json` points `types` at `src/index.ts`, so the shipped source doubles as the package's TypeScript types. Keep the default export typed with `ExtensionAPI`.

## Package manager

Use **Bun** for dependency and script management.

```bash
bun install
bun run typecheck
bun run test
bun pm pack --dry-run
```

CI and the release workflow pin Bun 1.3.14. If your local Bun is newer, run Bun commands that change dependencies with Bun 1.3.14 (for example `mise exec bun@1.3.14 -- bun ...`) so `bun.lock` stays compatible with `bun install --frozen-lockfile` in CI.

Do not commit npm artifacts such as `package-lock.json`. The Bun lockfile is `bun.lock`.

## Git workflow

- Develop on `dev` or a feature branch created from `dev`.
- Do not commit directly on `main`.
- Do not commit or push without explicit user approval.
- Use prefixed commit messages: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `ci:`, `refactor:`.
- Before opening a pull request into `main`, bump `package.json` to a new semver version and add a matching `CHANGELOG.md` entry:

```bash
bun pm pkg set version=<next-version>
```

Merging into `main` triggers the release workflow, which typechecks and tests the extension, publishes it to npm through trusted publishing, and creates the matching `v<version>` tag and GitHub Release.

## Behavior conventions

- The agent supplies 2 to 4 options. The tool always appends "I'll answer in my own words" and "Can you clarify the question?"; the agent must never add those itself.
- Outside the TUI (`ctx.mode !== "tui"`), the tool must return an error telling the agent to ask in plain text, not block.
- Grill mode state is persisted with `pi.appendEntry("grill-mode", ...)` and restored on `session_start`.

## Tests

- Tests live in `tests/` and run with `bun test`.
- Test behavior through the extension's default export with the fakes in `tests/harness.ts`. The fake `ui.custom` drives the real component with keystrokes. Do not export internals from `src/index.ts` just to test them.
- Every bug fix should come with a regression test that fails without the fix.

## Validation checklist

Before asking for commit approval, run:

```bash
bun run typecheck
bun run test
bun pm pack --dry-run
git diff --check
git status --short --branch
```

Report the proposed commit message and wait for approval before committing or pushing.
