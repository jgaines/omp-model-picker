import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type { ThinkingLevel as OmpThinkingLevel } from "@oh-my-pi/pi-agent-core/thinking";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionCustomFactory, ExtensionRows, ExtensionUiHost } from "@oh-my-pi/pi-coding-agent";

const dir = await mkdtemp(join(tmpdir(), "omp-model-picker-test-"));
process.env.OMP_PROFILE = "default";
process.env.PI_CODING_AGENT_DIR = dir;
process.env.PI_CONFIG_DIR = dir;
process.argv = [process.argv[0], fileURLToPath(import.meta.url), "--models", "anthropic/claude-sonnet-4-6:high,anthropic/claude-haiku-4-5:low"];

try {
    // Load the SDK only after setting the temp paths; OMP caches them on first import.
    const { ThinkingLevel } = await import("@oh-my-pi/pi-agent-core/thinking");
    const { Settings } = await import("@oh-my-pi/pi-coding-agent/config/settings");
    const { getBundledModel } = await import("@oh-my-pi/pi-catalog/models");
    const { getAgentDir, getThemeByName, KeybindingsManager } = await import("@oh-my-pi/pi-coding-agent");
    const { bold, inverse, italic, strikethrough, underline } = await import("@oh-my-pi/pi-tui/theme/theme");
    const { visibleWidth } = await import("@oh-my-pi/pi-tui/text/width");
    assert.equal(getAgentDir(), dir);
    const keybindings = KeybindingsManager.inMemory({ "tui.select.confirm": "ctrl+y" });
    await Settings.init({ inMemory: true, cwd: dir, agentDir: dir });
    const { default: modelPicker } = await import("../extensions/model-picker.js");
    const theme = await getThemeByName("dark");
    assert(theme);
    const pickerTheme = Object.assign(theme, { bold, inverse, italic, strikethrough, underline });
    const sonnet = getBundledModel("anthropic", "claude-sonnet-4-6");
    const haiku = getBundledModel("anthropic", "claude-haiku-4-5");
    const opus = getBundledModel("anthropic", "claude-opus-4-6");
    const models = [sonnet, haiku, opus, { ...haiku, id: "unknown-window", name: "Unknown Window", contextWindow: null }];
    const commands = new Map<string, { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }>();
    let selected = sonnet;
    let thinking: OmpThinkingLevel | undefined = ThinkingLevel.High;
    let appliedThinking: OmpThinkingLevel | undefined;
    let interact: (component: ExtensionRows) => void;
    // The test supplies only the API members the picker uses.
    modelPicker({
        registerCommand: (name, command) => commands.set(name, command),
        registerShortcut() {},
        on() {},
        getThinkingLevel: () => thinking,
        setThinkingLevel: (level) => { appliedThinking = level; },
        setModel: async (model) => { selected = model; return true; },
    } satisfies Pick<ExtensionAPI, "registerCommand" | "registerShortcut" | "on" | "getThinkingLevel" | "setThinkingLevel" | "setModel"> as unknown as ExtensionAPI);
    // Omit Pi-only context fields deliberately to catch OMP compatibility regressions.
    const context = {
        mode: "tui",
        get model() { return selected; },
        models: { list: () => models },
        modelRegistry: { getAvailable: () => models },
        ui: {
            notify() {},
            custom: async <T>(factory: ExtensionCustomFactory<T>) => {
                let result!: T;
                const tui: ExtensionUiHost = {
                    requestRender() {},
                    size: () => ({ columns: 140, rows: 22 }),
                    suspend: (run) => run(),
                };
                const component = await factory(tui, pickerTheme, keybindings, (value) => { result = value; });
                assert(component && typeof component === "object" && "render" in component);
                interact(component);
                return result;
            },
        },
    } as unknown as ExtensionCommandContext;
    const frame = (component: ExtensionRows, width = 140) => component.render(width).join("\n");
    const input = (component: ExtensionRows, data: string) => component.handleInput!(data);

    // No Pi-only scopedModels, thinkingLevel, or provider-display-name API exists here.
    interact = (component) => {
        assert.match(frame(component), /2 models/);
        assert.match(frame(component), /high/);
        input(component, "\t");
        assert.match(frame(component), /4 models/);
        for (const width of [24, 80, 140]) {
            assert(component.render(width).every(line => visibleWidth(line) <= width));
        }
        input(component, "\t");
        for (const key of ["\x1b[104u", "a", "i", "k", "u"]) input(component, key);
        assert.match(frame(component), /1\/2 models/);
        assert.match(frame(component), /▸low/);
        input(component, "\x1b[C");
        input(component, "\x19");
    };
    await commands.get("model-picker")!.handler("", context);
    assert.equal(selected.id, haiku.id);
    assert.equal(appliedThinking, "medium");
    // Selecting without an explicit level must not turn automatic/default thinking off.
    process.argv = process.argv.slice(0, 2);
    selected = sonnet;
    thinking = undefined;
    appliedThinking = undefined;
    interact = (component) => input(component, "\x19");
    await commands.get("model-picker")!.handler("", context);
    assert.equal(selected.id, sonnet.id);
    assert.equal(appliedThinking, undefined);
    selected = opus;
    interact = (component) => {
        input(component, "\x1b[D");
        assert.match(frame(component), /▸max/);
        assert.match(stripVTControlCharacters(frame(component, 80)), /\bmax\b/);
        input(component, "\x19");
    };
    await commands.get("model-picker")!.handler("", context);
    assert.equal(selected.id, opus.id);
    assert.equal(appliedThinking, "max");

    selected = sonnet;
    const scores = {
        [opus.id]: { overall: 95, cats: { Reasoning: 95 } },
        [haiku.id]: { overall: 85, cats: { Coding: 65 } },
        [sonnet.id]: { overall: 75, cats: { Coding: 60, "Long Agentic": 80 } },
    };
    await writeFile(join(dir, "model-picker-livebench.json"), JSON.stringify({
        version: 2, release: "2026-10-14", fetchedAt: Date.now(), order: Object.keys(scores), models: scores,
    }));
    interact = (component) => {
        for (const label of ["default", "price", "context", "score overall", "score coding", "name", "default"]) {
            const text = stripVTControlCharacters(frame(component, 96));
            assert(text.split("\n")[1]?.includes(`sort: ${label}  ·`));
            if (label === "score overall") assert.match(text, /Opus[^\n]*95\.0[\s\S]*Haiku[^\n]*85\.0\(65\.0\)[\s\S]*Sonnet[^\n]*75\.0\(70\.0\)[\s\S]*Unknown Window/);
            if (label === "score coding") assert.match(text, /Sonnet[^\n]*75\.0\(70\.0\)[\s\S]*Haiku[^\n]*85\.0\(65\.0\)[\s\S]*Opus[^\n]*95\.0[\s\S]*Unknown Window/);
            input(component, "s");
        }
        input(component, "\x1b");
    };
    await commands.get("model-picker")!.handler("", context);

    const copilot = { ...sonnet, provider: "github-copilot" as const, contextWindow: 1_000_000 };
    const contextAlias = { ...copilot, id: `${sonnet.id}-1m`, name: "Context Alias", requestModelId: sonnet.id };
    const testedAlias = { ...copilot, id: `${haiku.id}-1m`, name: "Tested Alias", requestModelId: haiku.id };
    const unverified = { ...copilot, id: `${opus.id}-1m`, name: "Unverified Tier" };
    const distinct = { ...copilot, id: `${sonnet.id}-27b`, name: "Distinct Size" };
    models.push(contextAlias, testedAlias, unverified, distinct);
    const aliasScores = { ...scores, [testedAlias.id]: { overall: 72, cats: { Coding: 72 } } };
    await writeFile(join(dir, "model-picker-livebench.json"), JSON.stringify({
        version: 2, release: "2026-10-14", fetchedAt: Date.now(), order: Object.keys(aliasScores), models: aliasScores,
    }));
    interact = (component) => {
        const text = stripVTControlCharacters(frame(component, 96));
        assert.match(text, /Context Alias[^\n]*75\.0\(70\.0\)/);
        assert.match(text, /Tested Alias[^\n]*72\.0\(72\.0\)/);
        assert.match(text, /Unverified Tier[^\n]* {2,}– +\S/);
        assert.match(text, /Distinct Size[^\n]* {2,}– +\S/);
        input(component, "\x1b");
    };
    await commands.get("model-picker")!.handler("", context);
    console.log("PASS: OMP scope, rendering, filtering, custom confirm binding, thinking selection, score sort rotation, and Copilot context aliases");
} finally {
    await rm(dir, { recursive: true, force: true });
}
