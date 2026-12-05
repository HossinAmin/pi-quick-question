/**
 * pi-quick-question
 *
 * Registers an `ask_question` tool the agent can use whenever it needs the
 * user to pick between a handful of options instead of typing a free-form
 * reply. Every question always gets two extra built-in choices appended:
 *
 *   - "I'll answer in my own words"  -> opens a text editor for a manual reply
 *   - "Can you clarify the question?" -> tells the agent to rephrase/clarify
 *
 * The agent only ever supplies 2-4 real options; the tool takes care of the
 * other two.
 *
 * Grill Me mode:
 * When the `grill-me` skill is loaded (detected by watching for a `read` of
 * its SKILL.md, or by running `/skill:grill-me`), this extension flips an
 * internal "grill mode" flag on. While that flag is on:
 *   - `ask_question` is force-added to the active tool list
 *   - a system-prompt reminder is injected telling the agent it MUST use
 *     `ask_question` for every question it asks the user
 *
 * Outside grill mode, `ask_question` is simply available as a normal tool
 * for clarifying questions / multiple-choice prompts.
 *
 * Manual control: `/grill on`, `/grill off`, `/grill status`.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Editor, type EditorTheme, Key, matchesKey, Text, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { Type } from "typebox";

const TOOL_NAME = "ask_question";
const GRILL_ENTRY_TYPE = "grill-mode";
const MANUAL_LABEL = "I'll answer in my own words";
const CLARIFY_LABEL = "Can you clarify the question?";

interface RawOption {
	label: string;
	description?: string;
}

type Kind = "selected" | "manual" | "clarify";

type DisplayOption = RawOption & { kind?: "manual" | "clarify" };

interface AskQuestionDetails {
	question: string;
	options: string[];
	kind: Kind | "cancelled";
	answer: string | null;
	index?: number;
}

const OptionSchema = Type.Object({
	label: Type.String({ description: "Display label for the option" }),
	description: Type.Optional(Type.String({ description: "Optional one-line description shown below the label" })),
});

const AskQuestionParams = Type.Object({
	question: Type.String({ description: "The question to ask the user" }),
	options: Type.Array(OptionSchema, {
		description:
			"2 to 4 concrete options for the user to choose from. Do NOT add a manual-answer or clarify-question option yourself - those are appended automatically.",
		minItems: 2,
		maxItems: 4,
	}),
});

function isGrillSkillPath(path: unknown): boolean {
	if (typeof path !== "string") return false;
	const normalized = path.replace(/\\/g, "/").toLowerCase();
	return normalized.includes("grill-me") && normalized.endsWith("skill.md");
}

export default function quickQuestion(pi: ExtensionAPI) {
	let grillActive = false;

	function setGrillActive(active: boolean, ctx: Pick<ExtensionContext, "ui"> | undefined) {
		if (grillActive === active) return;
		grillActive = active;
		pi.appendEntry(GRILL_ENTRY_TYPE, { active });
		try {
			const current = pi.getActiveTools();
			if (active && !current.includes(TOOL_NAME)) {
				pi.setActiveTools([...current, TOOL_NAME]);
			}
		} catch {
			// best-effort; tool is registered normally regardless
		}
		ctx?.ui?.notify(active ? "Grill mode: ON (ask_question is now mandatory)" : "Grill mode: OFF", "info");
	}

	// Restore grill-mode flag across /reload and session resume.
	pi.on("session_start", (_event, ctx) => {
		grillActive = false;
		for (const entry of ctx.sessionManager.getEntries()) {
			if (entry.type === "custom" && entry.customType === GRILL_ENTRY_TYPE) {
				grillActive = Boolean((entry.data as { active?: boolean } | undefined)?.active);
			}
		}
	});

	// Auto-detect grill-me skill activation: the agent reads SKILL.md to load it.
	pi.on("tool_call", (event, ctx) => {
		if (event.toolName === "read" && isGrillSkillPath((event.input as { path?: unknown } | undefined)?.path)) {
			setGrillActive(true, ctx);
		}
	});

	// Also detect explicit `/skill:grill-me` invocation before expansion.
	pi.on("input", (event, ctx) => {
		const text = event.text.trim().toLowerCase();
		if (text === "/skill:grill-me" || text.startsWith("/skill:grill-me ")) {
			setGrillActive(true, ctx);
		}
		return { action: "continue" };
	});

	// Manual override.
	pi.registerCommand("grill", {
		description: "Control Grill Me mode: /grill on|off|status",
		handler: async (args, ctx) => {
			const arg = args.trim().toLowerCase();
			if (arg === "on") {
				setGrillActive(true, ctx);
			} else if (arg === "off") {
				setGrillActive(false, ctx);
			} else {
				ctx.ui.notify(`Grill mode is ${grillActive ? "ON" : "OFF"}`, "info");
			}
		},
	});

	// Force ask_question usage while grill mode is active.
	pi.on("before_agent_start", (event) => {
		if (!grillActive) return;
		return {
			systemPrompt: `${event.systemPrompt}\n\n## Grill Me Mode Active\nYou are running an active Grill Me quiz session. For every question you ask the user - quiz questions, follow-ups, requests to defend an answer - you MUST call the \`${TOOL_NAME}\` tool with 2-4 concrete options. Never ask a question as plain prose text while this mode is active. Do not add your own manual-answer or clarify-question options; the tool appends those automatically.`,
		};
	});

	pi.registerTool({
		name: TOOL_NAME,
		label: "Ask Question",
		description:
			"Ask the user a question with 2-4 concrete options to pick from. The tool automatically also offers 'answer in my own words' and 'clarify the question' choices. Use this instead of asking questions as plain text whenever there is a reasonably small set of likely answers.",
		promptSnippet: "Ask the user a multiple-choice question (with manual-answer and clarify options included automatically)",
		promptGuidelines: [
			`Use ${TOOL_NAME} whenever you need the user to choose between a small set of concrete options instead of writing the question as plain prose.`,
			`Use ${TOOL_NAME} for every question during a Grill Me session so the user can pick an option, answer manually, or ask you to clarify.`,
		],
		parameters: AskQuestionParams,
		executionMode: "sequential",

		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (ctx.mode !== "tui") {
				return {
					content: [
						{
							type: "text",
							text: "Error: interactive UI not available. Ask the question as plain text with the options listed instead.",
						},
					],
					details: { question: params.question, options: params.options.map((o) => o.label), kind: "cancelled", answer: null } as AskQuestionDetails,
				};
			}

			const coreOptions = params.options.slice(0, 4);
			if (coreOptions.length < 2) {
				return {
					content: [{ type: "text", text: "Error: at least 2 options are required" }],
					details: { question: params.question, options: [], kind: "cancelled", answer: null } as AskQuestionDetails,
				};
			}

			const allOptions: DisplayOption[] = [
				...coreOptions,
				{ label: MANUAL_LABEL, kind: "manual" },
				{ label: CLARIFY_LABEL, kind: "clarify" },
			];

			const result = await ctx.ui.custom<{ kind: Kind; answer: string; index?: number } | null>(
				(tui, theme, _kb, done) => {
					let optionIndex = 0;
					let editMode = false;
					let cachedLines: string[] | undefined;

					const editorTheme: EditorTheme = {
						borderColor: (s) => theme.fg("accent", s),
						selectList: {
							selectedPrefix: (t) => theme.fg("accent", t),
							selectedText: (t) => theme.fg("accent", t),
							description: (t) => theme.fg("muted", t),
							scrollInfo: (t) => theme.fg("dim", t),
							noMatch: (t) => theme.fg("warning", t),
						},
					};
					const editor = new Editor(tui, editorTheme);

					editor.onSubmit = (value) => {
						const trimmed = value.trim();
						if (trimmed) {
							done({ kind: "manual", answer: trimmed });
						} else {
							editMode = false;
							editor.setText("");
							refresh();
						}
					};

					function refresh() {
						cachedLines = undefined;
						tui.requestRender();
					}

					function handleInput(data: string) {
						if (editMode) {
							if (matchesKey(data, Key.escape)) {
								editMode = false;
								editor.setText("");
								refresh();
								return;
							}
							editor.handleInput(data);
							refresh();
							return;
						}

						if (matchesKey(data, Key.up)) {
							optionIndex = Math.max(0, optionIndex - 1);
							refresh();
							return;
						}
						if (matchesKey(data, Key.down)) {
							optionIndex = Math.min(allOptions.length - 1, optionIndex + 1);
							refresh();
							return;
						}

						if (matchesKey(data, Key.enter)) {
							const selected = allOptions[optionIndex];
							if (selected.kind === "manual") {
								editMode = true;
								refresh();
							} else if (selected.kind === "clarify") {
								done({ kind: "clarify", answer: CLARIFY_LABEL });
							} else {
								done({ kind: "selected", answer: selected.label, index: optionIndex + 1 });
							}
							return;
						}

						if (matchesKey(data, Key.escape)) {
							done(null);
						}
					}

					function render(width: number): string[] {
						if (cachedLines) return cachedLines;

						const lines: string[] = [];
						const renderWidth = Math.max(1, width);

						function addWrapped(text: string) {
							lines.push(...wrapTextWithAnsi(text, renderWidth));
						}

						function addWrappedWithPrefix(prefix: string, text: string) {
							const prefixWidth = visibleWidth(prefix);
							if (prefixWidth >= renderWidth) {
								addWrapped(prefix + text);
								return;
							}
							const wrapped = wrapTextWithAnsi(text, renderWidth - prefixWidth);
							const continuationPrefix = " ".repeat(prefixWidth);
							for (let i = 0; i < wrapped.length; i++) {
								lines.push(`${i === 0 ? prefix : continuationPrefix}${wrapped[i]}`);
							}
						}

						lines.push(theme.fg("accent", "─".repeat(renderWidth)));
						addWrappedWithPrefix(" ", theme.fg("text", params.question));
						lines.push("");

						for (let i = 0; i < allOptions.length; i++) {
							const opt = allOptions[i];
							const selected = i === optionIndex;
							const isSpecial = opt.kind === "manual" || opt.kind === "clarify";
							const prefix = selected ? theme.fg("accent", "> ") : "  ";
							const marker = opt.kind === "manual" && editMode ? " ✎" : "";
							const label = `${i + 1}. ${opt.label}${marker}`;
							const color = selected ? "accent" : isSpecial ? "muted" : "text";

							addWrappedWithPrefix(prefix, theme.fg(color, label));
							if (opt.description) {
								addWrappedWithPrefix("     ", theme.fg("muted", opt.description));
							}
						}

						if (editMode) {
							lines.push("");
							addWrappedWithPrefix(" ", theme.fg("muted", "Your answer:"));
							for (const line of editor.render(Math.max(1, renderWidth - 2))) {
								lines.push(` ${line}`);
							}
						}

						lines.push("");
						if (editMode) {
							addWrappedWithPrefix(" ", theme.fg("dim", "Enter to submit • Esc to go back"));
						} else {
							addWrappedWithPrefix(" ", theme.fg("dim", "↑↓ navigate • Enter to select • Esc to cancel"));
						}
						lines.push(theme.fg("accent", "─".repeat(renderWidth)));

						cachedLines = lines;
						return lines;
					}

					return {
						render,
						invalidate: () => {
							cachedLines = undefined;
						},
						handleInput,
					};
				},
			);

			const simpleOptions = coreOptions.map((o) => o.label);

			if (!result) {
				return {
					content: [{ type: "text", text: "User cancelled the question" }],
					details: { question: params.question, options: simpleOptions, kind: "cancelled", answer: null } as AskQuestionDetails,
				};
			}

			if (result.kind === "clarify") {
				return {
					content: [
						{
							type: "text",
							text: "User asked you to clarify the question. Rephrase it more clearly (and, if useful, offer different options) before asking again.",
						},
					],
					details: { question: params.question, options: simpleOptions, kind: "clarify", answer: null } as AskQuestionDetails,
				};
			}

			if (result.kind === "manual") {
				return {
					content: [{ type: "text", text: `User answered in their own words: ${result.answer}` }],
					details: { question: params.question, options: simpleOptions, kind: "manual", answer: result.answer } as AskQuestionDetails,
				};
			}

			return {
				content: [{ type: "text", text: `User selected: ${result.index}. ${result.answer}` }],
				details: {
					question: params.question,
					options: simpleOptions,
					kind: "selected",
					answer: result.answer,
					index: result.index,
				} as AskQuestionDetails,
			};
		},

		renderCall(args, theme, _context) {
			let text = theme.fg("toolTitle", theme.bold(`${TOOL_NAME} `)) + theme.fg("muted", args.question);
			const opts = Array.isArray(args.options) ? args.options : [];
			if (opts.length) {
				const labels = opts.map((o: RawOption) => o.label);
				const numbered = [...labels, MANUAL_LABEL, CLARIFY_LABEL].map((o, i) => `${i + 1}. ${o}`);
				text += `\n${theme.fg("dim", `  Options: ${numbered.join(", ")}`)}`;
			}
			return new Text(text, 0, 0);
		},

		renderResult(result, _options, theme, _context) {
			const details = result.details as AskQuestionDetails | undefined;
			if (!details) {
				const text = result.content[0];
				return new Text(text?.type === "text" ? text.text : "", 0, 0);
			}

			if (details.kind === "cancelled") {
				return new Text(theme.fg("warning", "Cancelled"), 0, 0);
			}
			if (details.kind === "clarify") {
				return new Text(theme.fg("warning", "↺ User asked for clarification"), 0, 0);
			}
			if (details.kind === "manual") {
				return new Text(
					theme.fg("success", "✓ ") + theme.fg("muted", "(wrote) ") + theme.fg("accent", details.answer ?? ""),
					0,
					0,
				);
			}
			const display = details.index ? `${details.index}. ${details.answer}` : (details.answer ?? "");
			return new Text(theme.fg("success", "✓ ") + theme.fg("accent", display), 0, 0);
		},
	});
}
