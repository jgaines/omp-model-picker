import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
const originalFetch = globalThis.fetch;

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
    const mai11 = getBundledModel("github-copilot", "mai-code-1.1-flash");
    const mai2 = getBundledModel("github-copilot", "mai-code-2");
    const models = [sonnet, haiku, opus, { ...haiku, id: "unknown-window", name: "Unknown Window", contextWindow: null }];
    const commands = new Map<string, { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }>();
    let selected = sonnet;
    let thinking: OmpThinkingLevel | undefined = ThinkingLevel.High;
    let appliedThinking: OmpThinkingLevel | undefined;
    let interact: (component: ExtensionRows) => void | Promise<void>;
    let ttyRows = 22;
    let onNotify: ((message: string) => void) | undefined;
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
            notify(message: string) { onNotify?.(message); },
            custom: async <T>(factory: ExtensionCustomFactory<T>) => {
                let result!: T;
                const tui: ExtensionUiHost = {
                    requestRender() {},
                    size: () => ({ columns: 140, rows: ttyRows }),
                    suspend: (run) => run(),
                };
                const component = await factory(tui, pickerTheme, keybindings, (value) => { result = value; });
                assert(component && typeof component === "object" && "render" in component);
                await interact(component);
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
        version: 3, release: "2026-10-14", fetchedAt: Date.now(), order: Object.keys(scores), models: scores, weights: {},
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
        version: 3, release: "2026-10-14", fetchedAt: Date.now(), order: Object.keys(aliasScores), models: aliasScores, weights: {},
    }));
    interact = (component) => {
        let text = stripVTControlCharacters(frame(component, 96));
        assert.match(text, /Context Alias[^\n]*75\.0\(70\.0\)/);
        assert.match(text, /Tested Alias[^\n]*72\.0\(72\.0\)/);
        assert.match(text, /Unverified Tier[^\n]* {2,}– +\S/);
        assert.match(text, /Distinct Size[^\n]* {2,}– +\S/);
        input(component, "1");
        text = stripVTControlCharacters(frame(component, 96));
        assert.match(text, /1M hidden/);
        assert.doesNotMatch(text, /Context Alias|Tested Alias|Unverified Tier/);
        assert.match(text, /Distinct Size/);
        input(component, "\x1b");
    };
    await commands.get("model-picker")!.handler("", context);
    interact = (component) => {
        const text = stripVTControlCharacters(frame(component, 96));
        assert.match(text, /1M hidden/);
        assert.doesNotMatch(text, /Context Alias|Tested Alias|Unverified Tier/);
        assert.match(text, /Distinct Size/);
        input(component, "1");
        assert.doesNotMatch(stripVTControlCharacters(frame(component, 96)), /1M hidden/);
        assert.match(stripVTControlCharacters(frame(component, 96)), /Context Alias/);
        input(component, "\x1b");
    };
    await commands.get("model-picker")!.handler("", context);
    assert.equal(JSON.parse(await readFile(join(dir, "model-picker-favorites.json"), "utf8")).hide1m, false);
     models.push(mai11, mai2);
     await rm(join(dir, "model-picker-livebench.json"), { force: true });
     ttyRows = 22;
     interact = (component) => {
         for (const char of mai2.id) input(component, char);
         const text = stripVTControlCharacters(frame(component, 140));
         assert.match(text, /MAI Code 2[^\n]*63\.2†/);
         assert.match(text, /Benchmarks 63\.2† · external/);
         assert.doesNotMatch(text, /\(–\)/);
         input(component, "\x1b");
     };
     await commands.get("model-picker")!.handler("", context);
     // A real LiveBench row always replaces the vendor fallback.
     await writeFile(join(dir, "model-picker-livebench.json"), JSON.stringify({
         version: 3, release: "2026-10-14", fetchedAt: Date.now(), order: [mai2.id], weights: {},
         models: { [mai2.id]: { overall: 99, cats: { Coding: 70, "Long Agentic": 90 } } },
     }));
     interact = (component) => {
         for (const char of mai2.id) input(component, char);
         const text = stripVTControlCharacters(frame(component, 140));
         assert.match(text, /MAI Code 2[^\n]*99\.0\(80\.0\)/);
         assert.doesNotMatch(text, /MAI Code 2[^\n]*99\.0†/);
         input(component, "\x1b");
     };
     await commands.get("model-picker")!.handler("", context);
     // Refresh through the real picker, with deterministic archived releases and no network.
    const legacy = { ...haiku, id: "legacy-model", name: "Legacy Model" };
    const recovered = { ...haiku, id: "recovered-model", name: "Recovered Model" };
    models.splice(0, models.length, sonnet, haiku, opus, legacy, recovered);
    const cacheFile = join(dir, "model-picker-livebench.json");
    await writeFile(cacheFile, JSON.stringify({
        version: 3, release: "2026-06-01", fetchedAt: Date.now(), order: [sonnet.id], weights: {},
        models: { [sonnet.id]: { overall: 60, cats: { Coding: 60 } } },
    }));
    const requests: string[] = [];
    let recoverArchive = false;
    let offline = false;
    const releases = {
        "20261101": { rows: `${sonnet.id},100,100`, categories: [] }, // Invalid latest release: use October.
        "20261014": {
            rows: `${sonnet.id},60,80`,
            categories: { Coding: ["code"], "Long Agentic": ["agent"], _overall_weights: { Coding: 1.5, "Long Agentic": 2 } },
        },
        "20260901": { rows: `${sonnet.id},99,99\n${haiku.id},20,40\n${opus.id}-low-effort,40,50`, categories: { Coding: ["code"], "Long Agentic": ["agent"] } },
        "20260801": { rows: `${haiku.id},98,98\n${opus.id}-high-effort,95,95`, categories: { Coding: ["code"], "Long Agentic": ["agent"] } },
        "20260701": { rows: `${recovered.id},50,60`, categories: { Coding: ["code"], "Long Agentic": ["agent"] } },
        "2025_01_01": { rows: `${legacy.id},70,90`, categories: { Coding: ["code"], "Agentic Coding": ["agent"] } },
    };
    globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        requests.push(url);
        if (offline) throw new Error("offline");
        if (url === "https://livebench.ai/") return new Response('<script src="/static/js/main.abc123.js"></script>');
        if (url.endsWith("main.abc123.js")) return new Response('["2025-01-01"];["20260701","20260801","20260901","20261014","20261101"]');
        const id = url.match(/data\/(\d{8})\//)?.[1] ?? url.match(/_(\d{4}_\d{2}_\d{2})\./)?.[1];
        const release = releases[id as keyof typeof releases];
        assert(release, `Unexpected URL: ${url}`);
        if (id === "20260701" && !recoverArchive) throw new Error("archive temporarily unavailable");
        return new Response(url.endsWith(".csv") ? `model,code,agent\n${release.rows}\n` : JSON.stringify(release.categories));
    }) as typeof fetch;
    const refresh = async (component: ExtensionRows) => {
        const { promise, resolve } = Promise.withResolvers<string>();
        onNotify = resolve;
        input(component, "r");
        const message = await promise;
        onNotify = undefined;
        return message;
    };
    selected = haiku;
    interact = async (component) => {
        assert.match(await refresh(component), /release 2026-10-14/);
        const text = stripVTControlCharacters(frame(component, 110));
        assert.match(text, /Sonnet[^\n]*71\.4\(70\.0\)/); // Current weighted score beats historical 99.
        assert.match(text, /Haiku[^\n]*30\.0\(30\.0\) @2026-09-01/); // Newest beats older 98.
        assert.match(text, /Opus[^\n]*45\.0\(45\.0\) @2026-09-01/); // Newest effort variant beats older 95.
        assert.match(text, /Legacy Model[^\n]*80\.0\(80\.0\) @2025-01-01/);
        assert.match(text, /Recovered Model[^\n]* {2,}– +\S/);
        for (const width of [24, 80, 84, 96, 110, 116, 128, 140]) {
            assert(component.render(width).every(line => visibleWidth(line) <= width));
        }
        assert.match(stripVTControlCharacters(frame(component, 80)), /Benchmarks 30\.0\(30\.0\) @2026-09-01 old/);
        assert.match(stripVTControlCharacters(frame(component, 140)), /Benchmarks 30\.0\(30\.0\) · @2026-09-01 old/);
        assert.doesNotMatch(stripVTControlCharacters(frame(component, 140)), /#\d+\//);
        for (let i = 0; i < 3; i++) input(component, "s");
        assert.match(stripVTControlCharacters(frame(component, 110)), /Sonnet[^\n]*71\.4[\s\S]*Haiku[^\n]*30\.0/);
        input(component, "s");
        assert.match(stripVTControlCharacters(frame(component, 110)), /Sonnet[^\n]*71\.4[\s\S]*Haiku[^\n]*30\.0/);
        // Failed archives retry; successfully cached archives are not downloaded again.
        recoverArchive = true;
        const before = requests.length;
        assert.match(await refresh(component), /release 2026-10-14/);
        const retried = requests.slice(before);
        assert(retried.some(url => url.includes("20260701/table.csv")));
        assert(!retried.some(url => /20260901|20260801|2025_01_01/.test(url)));
        assert.match(stripVTControlCharacters(frame(component, 110)), /Recovered Model[^\n]*55\.0\(55\.0\) @2026-07-01/);
        // A failed refresh must not replace either current or historical scores.
        const saved = await readFile(cacheFile, "utf8");
        offline = true;
        assert.match(await refresh(component), /refresh failed/);
        assert.equal(await readFile(cacheFile, "utf8"), saved);
        input(component, "\x1b");
    };
    await commands.get("model-picker")!.handler("", context);
    const cached = JSON.parse(await readFile(cacheFile, "utf8"));
    assert.deepEqual(cached.order, [sonnet.id]);
    assert.equal(cached.history[haiku.id].release, "2026-09-01");
    assert.equal(cached.history[legacy.id].release, "2025-01-01");
    assert(!cached.historicalReleases.includes("2026-11-01"));
    assert(cached.historicalReleases.includes("2026-07-01"));
    // Reopening uses disk only, preserves historical dates, and respects explicit hiding.
    const afterRefresh = requests.length;
    ttyRows = 40;
    interact = (component) => {
        const text = stripVTControlCharacters(frame(component, 140));
        assert.match(text, /livebench · 2026-09-01 · old/);
        assert.doesNotMatch(text, /#\d+\s*\//);
        if (process.env.MODEL_PICKER_SHOW_FRAME) console.log(frame(component, 140));
        input(component, "\x1b");
    };
    await commands.get("model-picker")!.handler("", context);
    await writeFile(join(dir, "model-picker-livebench-overrides.json"), JSON.stringify({ byId: { [haiku.id]: null } }));
    interact = (component) => {
        assert.match(stripVTControlCharacters(frame(component, 110)), /Haiku[^\n]* {2,}– +\S/);
        input(component, "\x1b");
    };
    await commands.get("model-picker")!.handler("", context);
    assert.equal(requests.length, afterRefresh);
    console.log("PASS: historical fallback, release dates, newest-first matching, v1/v2 archives, retries, persistence, rank isolation, score sorting, and responsive rendering");
    console.log("PASS: OMP scope, rendering, filtering, custom confirm binding, thinking selection, score sort rotation, and Copilot context aliases");
} finally {
    globalThis.fetch = originalFetch;
    await rm(dir, { recursive: true, force: true });
}
