import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { addToHistory, loadHistory, loadSettings, saveSettings } from "../extension/lib/store.js";

const area = () => {
    const data = {};
    return {
        data,
        get: async (keys) => Object.fromEntries([keys].flat().filter(key => key in data).map(key => [key, data[key]])),
        set: async (items) => { Object.assign(data, structuredClone(items)); },
        remove: async (key) => { delete data[key]; }
    };
};

let storage;
beforeEach(() => {
    storage = { local: area(), sync: area(), session: area() };
    globalThis.chrome = { storage };
});

test("a new install starts with the default provider", async () => {
    assert.deepEqual(await loadSettings(), { provider: "gemini", apiKeys: {}, models: {}, personalNote: "" });
});

test("settings from version 1.0 are kept, and the API key leaves synced storage", async () => {
    Object.assign(storage.sync.data, {
        apiKey: "old-key", provider: "anthropic", model: "claude-sonnet-4-5", personalNote: "Keep it formal"
    });
    const expected = {
        provider: "anthropic",
        apiKeys: { anthropic: "old-key" },
        models: { anthropic: "claude-sonnet-5-6" },
        personalNote: "Keep it formal"
    };
    assert.deepEqual(await loadSettings(), expected);
    assert.equal("apiKey" in storage.sync.data, false);
    assert.deepEqual(await loadSettings(), expected, "still there on the next load");
});

test("saved settings win over anything left in synced storage", async () => {
    const settings = { provider: "groq", apiKeys: { groq: "new" }, models: {}, personalNote: "" };
    await saveSettings(settings);
    storage.sync.data.apiKey = "old-key";
    assert.deepEqual(await loadSettings(), settings);
});

test("history is newest first and capped at 50", async () => {
    for (let i = 1; i <= 52; i++) await addToHistory({ email: `Email ${i}` });
    const history = await loadHistory();
    assert.equal(history.length, 50);
    assert.equal(history[0].email, "Email 52");
});
