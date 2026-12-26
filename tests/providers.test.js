import test from "node:test";
import assert from "node:assert/strict";
import { PROVIDERS, currentModel, fetchModels, readEvents, streamCompletion } from "../extension/lib/providers.js";

const EMAIL = "Hi Acme team,\n\nCafé ☕ reads well.\n\nSam";

// The events each provider sends for a normal reply, with reasoning mixed in.
// HALF1 + HALF2 is the email.
const [HALF1, HALF2] = [EMAIL.slice(0, 20), EMAIL.slice(20)];
const chatEvents = [
    { choices: [{ delta: { role: "assistant", content: "" } }] },
    { choices: [{ delta: { reasoning: "SECRET" } }] },
    { choices: [{ delta: { content: HALF1 } }] },
    { choices: [{ delta: { content: HALF2 }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
    { choices: [], usage: {} }
];
const EVENTS = {
    gemini: [
        { candidates: [{ content: { parts: [{ text: "SECRET", thought: true }] } }] },
        { candidates: [{ content: { parts: [{ text: HALF1 }] } }] },
        { candidates: [{ content: { parts: [{ text: HALF2 }] }, finishReason: "STOP" }] }
    ],
    openai: [
        { type: "response.created", response: {} },
        { type: "response.reasoning_summary_text.delta", delta: "SECRET" },
        { type: "response.output_text.delta", delta: HALF1 },
        { type: "response.output_text.delta", delta: HALF2 },
        { type: "response.completed", response: {} }
    ],
    anthropic: [
        { type: "message_start", message: {} },
        { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "SECRET" } },
        { type: "content_block_delta", delta: { type: "text_delta", text: HALF1 } },
        { type: "ping" },
        { type: "content_block_delta", delta: { type: "text_delta", text: HALF2 } },
        { type: "message_delta", delta: { stop_reason: "end_turn" } },
        { type: "message_stop" }
    ],
    mistral: [
        { choices: [{ delta: { content: [{ type: "thinking", thinking: [{ type: "text", text: "SECRET" }] }] } }] },
        { choices: [{ delta: { content: [{ type: "text", text: HALF1 }] } }] },
        ...chatEvents.slice(3)
    ],
    groq: chatEvents
};

const sse = (events) => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("");

// A body delivered in chunks of `size` bytes, so events, lines and even
// multi-byte characters are split across reads.
const body = (text, size = 7) => {
    const bytes = new TextEncoder().encode(text);
    return new ReadableStream({
        start(controller) {
            for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
            controller.close();
        }
    });
};

const mockFetch = (t, response) => t.mock.method(globalThis, "fetch", async () => response());

const run = (provider, onText) => streamCompletion({
    provider,
    apiKey: "key",
    model: PROVIDERS[provider].defaultModel,
    system: "SYSTEM",
    user: "USER",
    onText
});

test("readEvents handles split chunks, CRLF, comments, [DONE] and a missing final newline", async () => {
    const text = ": hello\r\nevent: x\r\ndata: {\"a\":\"é☕\"}\r\n\r\ndata: [DONE]\n\ndata: {\"b\":2}";
    for (const size of [1, 2, 5, 1000]) {
        const events = [];
        for await (const event of readEvents(body(text, size), "Test")) events.push(event);
        assert.deepEqual(events, [{ a: "é☕" }, { b: 2 }]);
    }
});

for (const [id, config] of Object.entries(PROVIDERS)) {
    test(`${id}: streams the email, without the reasoning`, async (t) => {
        const fetchMock = mockFetch(t, () => new Response(body(sse(EVENTS[id]))));
        const updates = [];
        assert.equal(await run(id, text => updates.push(text)), EMAIL);
        assert.deepEqual(updates, [HALF1, EMAIL]);

        const [url, options] = fetchMock.mock.calls[0].arguments;
        assert.ok(!url.includes("key="), "the API key must not be in the URL");
        assert.ok(Object.values(options.headers).some(value => /^(Bearer )?key$/.test(value)));
        assert.match(options.body, /SYSTEM/);
        assert.match(options.body, /USER/);
    });

    test(`${id}: a stream that stops early is an error, not a finished email`, async (t) => {
        const unfinished = EVENTS[id].filter(event => !config.read(event).stop);
        mockFetch(t, () => new Response(body(sse(unfinished))));
        await assert.rejects(run(id), { code: "network" });
    });

    test(`${id}: the default model is on its list`, () => {
        assert.ok(config.models[config.defaultModel]);
    });
}

test("refusals and length limits are reported", async (t) => {
    const cases = [
        ["gemini", { promptFeedback: { blockReason: "SAFETY" } }, "refused"],
        ["gemini", { candidates: [{ finishReason: "SAFETY" }] }, "refused"],
        ["gemini", { candidates: [{ finishReason: "MAX_TOKENS" }] }, "length"],
        ["openai", { type: "response.refusal.delta", delta: "No" }, "refused"],
        ["openai", { type: "response.incomplete", response: { incomplete_details: { reason: "content_filter" } } }, "refused"],
        ["openai", { type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } }, "length"],
        ["openai", { type: "response.failed", response: { error: { message: "Broken" } } }, "provider"],
        ["anthropic", { type: "message_delta", delta: { stop_reason: "refusal" } }, "refused"],
        ["anthropic", { type: "message_delta", delta: { stop_reason: "max_tokens" } }, "length"],
        ["anthropic", { type: "error", error: { message: "Overloaded" } }, "provider"],
        ["mistral", { choices: [{ delta: {}, finish_reason: "model_length" }] }, "length"],
        ["groq", { error: { message: "Broken" } }, "provider"],
        ["groq", { choices: [{ delta: {}, finish_reason: "stop" }] }, "empty"]
    ];
    for (const [provider, event, code] of cases) {
        const { mock } = mockFetch(t, () => new Response(body(sse([event]))));
        await assert.rejects(run(provider), { code }, `${provider} ${JSON.stringify(event)}`);
        mock.restore();
    }
});

test("HTTP errors become specific codes that keep the provider's message", async (t) => {
    const cases = [
        ["gemini", 400, [{ error: { message: "Bad key", details: [{ reason: "API_KEY_INVALID" }] } }], "auth"],
        ["anthropic", 401, { error: { message: "Bad key" } }, "auth"],
        ["openai", 429, { error: { message: "No credit", code: "insufficient_quota" } }, "quota"],
        ["openai", 429, { error: { message: "Slow down", code: "rate_limit_exceeded" } }, "rate_limit"],
        ["groq", 404, { error: { message: "No such model" } }, "model"],
        ["mistral", 422, { detail: [{ msg: "Bad field" }] }, "provider"],
        ["anthropic", 529, { error: { message: "Overloaded" } }, "unavailable"]
    ];
    for (const [provider, status, data, code] of cases) {
        const { mock } = mockFetch(t, () => Response.json(data, { status }));
        await assert.rejects(run(provider), (err) => {
            assert.equal(err.code, code);
            assert.match(err.message, /Bad key|No credit|Slow down|No such model|Bad field|Overloaded/);
            return true;
        });
        mock.restore();
    }

    mockFetch(t, () => new Response("<html>Bad gateway</html>", { status: 502 }));
    await assert.rejects(run("groq"), { code: "unavailable", message: "Groq: HTTP 502" });
});

test("stopping a draft surfaces the abort, and a dead connection is a network error", async (t) => {
    const { mock } = t.mock.method(globalThis, "fetch", async () => { throw new DOMException("Stopped", "AbortError"); });
    await assert.rejects(run("gemini"), { name: "AbortError" });
    mock.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
    await assert.rejects(run("gemini"), { code: "network" });
});

test("only Claude models that support it ask for a refusal fallback", () => {
    const { request } = PROVIDERS.anthropic;
    const build = (model) => request({ apiKey: "key", model, system: "", user: "" });
    assert.equal(build("claude-sonnet-5-6").body.fallbacks, "default");
    assert.ok(build("claude-sonnet-5-6").headers["anthropic-beta"]);
    assert.equal("fallbacks" in build("claude-haiku-5-5").body, false);
    assert.equal("anthropic-beta" in build("claude-haiku-5-5").headers, false);
});

test("every model from version 1.0 is replaced by one on the current lists", () => {
    const current = Object.values(PROVIDERS).flatMap(provider => Object.keys(provider.models));
    const v1Models = [
        "gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite",
        "gpt-5.2-pro", "gpt-5.2", "gpt-5-mini", "gpt-5-nano", "gpt-4.1",
        "claude-sonnet-4-5", "claude-haiku-4-5", "claude-opus-4-5",
        "mistral-large", "mistral-medium", "mistral-small", "mistral-mini",
        "llama-3.3-70b-versatile",
        "meta-llama/llama-4-maverick-17b-128e-instruct",
        "meta-llama/llama-4-scout-17b-16e-instruct"
    ];
    for (const model of v1Models) assert.ok(current.includes(currentModel(model)), model);
    assert.equal(currentModel("some-custom-model"), "some-custom-model");
});

test("fetchModels keeps only models that can write text", async (t) => {
    const cases = [
        ["gemini", {
            models: [
                { name: "models/gemini-4-neon", supportedGenerationMethods: ["generateContent"] },
                { name: "models/gemini-4-neon-tts", supportedGenerationMethods: ["generateContent"] },
                { name: "models/gemini-embedding-3", supportedGenerationMethods: ["embedContent"] }
            ]
        }, ["gemini-4-neon"]],
        ["openai", {
            data: ["o3", "gpt-6-luna", "gpt-6-luna-2026-09-01", "gpt-image-2", "whisper-1"].map(id => ({ id }))
        }, ["gpt-6-luna", "o3"]],
        ["mistral", {
            data: [
                { id: "mistral-large-latest", capabilities: { completion_chat: true } },
                { id: "mistral-large-latest", capabilities: { completion_chat: true } },
                { id: "old", capabilities: { completion_chat: true }, deprecation: "2026-10-31" },
                { id: "mistral-embed", capabilities: { completion_chat: false } }
            ]
        }, ["mistral-large-latest"]],
        ["groq", { data: [{ id: "openai/gpt-oss-20b" }, { id: "whisper-large-v3" }] }, ["openai/gpt-oss-20b"]]
    ];
    for (const [provider, data, expected] of cases) {
        const { mock } = mockFetch(t, () => Response.json(data));
        assert.deepEqual(await fetchModels(provider, "key"), expected);
        mock.restore();
    }
});
