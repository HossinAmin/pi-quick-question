import { describe, expect, test } from "bun:test";
import { KEY, createContext, loadExtension, type } from "./harness.ts";

const PARAMS = {
	question: "Which database?",
	options: [{ label: "Postgres", description: "Relational" }, { label: "SQLite" }],
};

async function ask(keys: string[], params = PARAMS) {
	const extension = await loadExtension();
	const pi = createContext({ keys });
	const result = await extension.tool().execute("call-1", params, undefined, undefined, pi.ctx);
	return { result, pi };
}

describe("registration", () => {
	test("registers the ask_question tool and the /grill command", async () => {
		const extension = await loadExtension();

		expect([...extension.tools.keys()]).toEqual(["ask_question"]);
		expect([...extension.commands.keys()]).toEqual(["grill"]);
	});
});

describe("ask_question", () => {
	test("appends the manual-answer and clarify options", async () => {
		const { pi } = await ask([KEY.enter]);
		const screen = pi.renders[0].join("\n");

		expect(screen).toContain("1. Postgres");
		expect(screen).toContain("Relational");
		expect(screen).toContain("2. SQLite");
		expect(screen).toContain("3. I'll answer in my own words");
		expect(screen).toContain("4. Can you clarify the question?");
	});

	test("returns the selected option", async () => {
		const { result } = await ask([KEY.down, KEY.enter]);

		expect(result.content[0].text).toBe("User selected: 2. SQLite");
		expect(result.details).toMatchObject({ kind: "selected", answer: "SQLite", index: 2 });
	});

	test("does not move past the first or last option", async () => {
		const { result } = await ask([KEY.up, KEY.down, KEY.down, KEY.down, KEY.down, KEY.down, KEY.enter]);

		expect(result.details).toMatchObject({ kind: "clarify" });
	});

	test("returns a manual answer typed into the editor", async () => {
		const { result } = await ask([KEY.down, KEY.down, KEY.enter, ...type("MySQL"), KEY.enter]);

		expect(result.content[0].text).toBe("User answered in their own words: MySQL");
		expect(result.details).toMatchObject({ kind: "manual", answer: "MySQL" });
	});

	test("an empty manual answer goes back to the option list", async () => {
		const { result } = await ask([KEY.down, KEY.down, KEY.enter, KEY.enter, KEY.up, KEY.up, KEY.enter]);

		expect(result.details).toMatchObject({ kind: "selected", answer: "Postgres" });
	});

	test("Escape in the editor goes back to the option list", async () => {
		const { result } = await ask([KEY.down, KEY.down, KEY.enter, ...type("x"), KEY.escape, KEY.down, KEY.enter]);

		expect(result.details).toMatchObject({ kind: "clarify" });
	});

	test("tells the agent to rephrase when the user asks for clarification", async () => {
		const { result } = await ask([KEY.down, KEY.down, KEY.down, KEY.enter]);

		expect(result.content[0].text).toContain("clarify");
		expect(result.details).toMatchObject({ kind: "clarify", answer: null });
	});

	test("Escape cancels the question", async () => {
		const { result } = await ask([KEY.escape]);

		expect(result.content[0].text).toBe("User cancelled the question");
		expect(result.details).toMatchObject({ kind: "cancelled" });
	});

	test("asks the agent to fall back to plain text without an interactive UI", async () => {
		const extension = await loadExtension();
		const pi = createContext({ mode: "print" });

		const result = await extension.tool().execute("call-1", PARAMS, undefined, undefined, pi.ctx);

		expect(result.content[0].text).toContain("interactive UI not available");
		expect(result.details).toMatchObject({ kind: "cancelled" });
	});

	test("rejects fewer than two options", async () => {
		const { result } = await ask([], { question: "?", options: [{ label: "Only" }] });

		expect(result.content[0].text).toContain("at least 2 options");
	});
});

describe("grill mode", () => {
	const SKILL_READ = { toolName: "read", input: { path: "/home/me/.pi/agent/skills/grill-me/SKILL.md" } };

	async function systemPrompt(extension: Awaited<ReturnType<typeof loadExtension>>) {
		const pi = createContext();
		const result = (await extension.emit("before_agent_start", { systemPrompt: "BASE" }, pi.ctx)) as
			| { systemPrompt: string }
			| undefined;
		return result?.systemPrompt;
	}

	test("is off by default and leaves the system prompt alone", async () => {
		const extension = await loadExtension();

		expect(await systemPrompt(extension)).toBeUndefined();
	});

	test("turns on when the agent reads the grill-me skill", async () => {
		const extension = await loadExtension();
		const pi = createContext();

		await extension.emit("tool_call", SKILL_READ, pi.ctx);

		expect(await systemPrompt(extension)).toContain("Grill Me Mode Active");
		expect(extension.activeTools).toContain("ask_question");
		expect(extension.appended).toEqual([{ customType: "grill-mode", data: { active: true } }]);
	});

	test("ignores reads of other files", async () => {
		const extension = await loadExtension();
		const pi = createContext();

		await extension.emit("tool_call", { toolName: "read", input: { path: "/tmp/grill-me/notes.md" } }, pi.ctx);

		expect(await systemPrompt(extension)).toBeUndefined();
	});

	test("turns on with /skill:grill-me", async () => {
		const extension = await loadExtension();
		const pi = createContext();

		const result = await extension.emit("input", { text: "/skill:grill-me rust ownership" }, pi.ctx);

		expect(result).toEqual({ action: "continue" });
		expect(await systemPrompt(extension)).toContain("Grill Me Mode Active");
	});

	test("/grill on, off, and status", async () => {
		const extension = await loadExtension();
		const pi = createContext();

		await extension.command("grill", "on", pi.ctx);
		expect(await systemPrompt(extension)).toContain("Grill Me Mode Active");

		await extension.command("grill", "off", pi.ctx);
		expect(await systemPrompt(extension)).toBeUndefined();

		await extension.command("grill", "status", pi.ctx);
		expect(pi.notifications.map((n) => n.message)).toEqual([
			"Grill mode: ON (ask_question is now mandatory)",
			"Grill mode: OFF",
			"Grill mode is OFF",
		]);
	});

	test("is restored from the session on start", async () => {
		const extension = await loadExtension();
		const pi = createContext({
			entries: [
				{ type: "custom", customType: "grill-mode", data: { active: false } },
				{ type: "custom", customType: "grill-mode", data: { active: true } },
			],
		});

		await extension.emit("session_start", {}, pi.ctx);

		expect(await systemPrompt(extension)).toContain("Grill Me Mode Active");
	});
});
