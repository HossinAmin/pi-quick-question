import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export const KEY = {
	up: "\x1b[A",
	down: "\x1b[B",
	enter: "\r",
	escape: "\x1b",
} as const;

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;
type CommandHandler = (args: string, ctx: ExtensionContext) => Promise<void> | void;

interface Component {
	render(width: number): string[];
	handleInput(data: string): void;
	invalidate(): void;
}

type ToolDefinition = Record<string, any>;

let loads = 0;

export interface LoadOptions {
	entries?: Array<{ type: string; customType?: string; data?: unknown }>;
	activeTools?: string[];
}

/** Load a fresh copy of the extension into a fake Pi. */
export async function loadExtension(options: LoadOptions = {}) {
	const mod = (await import(`../src/index.ts?load=${++loads}`)) as typeof import("../src/index.ts");
	const events = new Map<string, Handler>();
	const commands = new Map<string, CommandHandler>();
	const tools = new Map<string, ToolDefinition>();
	const appended: Array<{ customType: string; data: unknown }> = [];
	let activeTools = [...(options.activeTools ?? ["read", "bash"])];

	const pi = {
		on(event: string, handler: Handler) {
			events.set(event, handler);
		},
		registerCommand(name: string, opts: { handler: CommandHandler }) {
			commands.set(name, opts.handler);
		},
		registerTool(def: ToolDefinition) {
			tools.set(def.name, def);
		},
		appendEntry(customType: string, data: unknown) {
			appended.push({ customType, data });
		},
		getActiveTools: () => activeTools,
		setActiveTools(next: string[]) {
			activeTools = next;
		},
	};
	mod.default(pi as unknown as ExtensionAPI);

	return {
		events,
		commands,
		tools,
		appended,
		get activeTools() {
			return activeTools;
		},
		emit(event: string, payload: unknown, ctx: ExtensionContext) {
			const handler = events.get(event);
			if (!handler) throw new Error(`No handler registered for ${event}`);
			return handler(payload, ctx);
		},
		async command(name: string, args: string, ctx: ExtensionContext) {
			const handler = commands.get(name);
			if (!handler) throw new Error(`No command registered as /${name}`);
			await handler(args, ctx);
		},
		tool(name = "ask_question") {
			const def = tools.get(name);
			if (!def) throw new Error(`No tool registered as ${name}`);
			return def;
		},
	};
}

export interface ContextOptions {
	mode?: string;
	/** Keystrokes fed to the ask_question component, in order. */
	keys?: string[];
	entries?: LoadOptions["entries"];
}

/** A fake ExtensionContext. `ui.custom` drives the real component with `keys`. */
export function createContext(options: ContextOptions = {}) {
	const notifications: Array<{ message: string; type?: string }> = [];
	const renders: string[][] = [];

	const theme = {
		fg: (_color: string, text: string) => text,
		bold: (text: string) => text,
	};

	const ctx = {
		mode: options.mode ?? "tui",
		hasUI: true,
		sessionManager: { getEntries: () => options.entries ?? [] },
		ui: {
			notify(message: string, type?: string) {
				notifications.push({ message, type });
			},
			async custom<T>(factory: (tui: unknown, theme: unknown, kb: unknown, done: (value: T) => void) => Component) {
				let result: T | undefined;
				let finished = false;
				const tui = { requestRender() {}, terminal: { rows: 40, columns: 80 } };
				const component = factory(tui, theme, {}, (value) => {
					result = value;
					finished = true;
				});
				renders.push(component.render(80));
				for (const key of options.keys ?? []) {
					if (finished) break;
					component.handleInput(key);
					renders.push(component.render(80));
				}
				if (!finished) throw new Error("Component never called done()");
				return result as T;
			},
		},
	};

	return { ctx: ctx as unknown as ExtensionContext, notifications, renders };
}

/** Split a string into one keystroke per character. */
export function type(text: string): string[] {
	return [...text];
}
