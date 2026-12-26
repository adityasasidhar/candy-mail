// Everything that differs between AI providers lives here: endpoints, request
// shapes, stream formats and model lists. background.js and options.js both
// import this file, so there is only one place to update.

export class ProviderError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

// Mistral and Groq both use the OpenAI-style chat completions format.
const chatCompletions = (baseUrl, extraBody = () => ({})) => ({
    request: ({ apiKey, model, system, user }) => ({
        url: `${baseUrl}/chat/completions`,
        headers: { "Authorization": `Bearer ${apiKey}` },
        body: {
            model,
            stream: true,
            messages: [
                { role: "system", content: system },
                { role: "user", content: user }
            ],
            ...extraBody(model)
        }
    }),
    read: (event) => {
        if (event.error) return { error: errorMessage(event) };
        const choice = event.choices?.[0];
        const content = choice?.delta?.content;
        return {
            // Reasoning models may send a list of chunks; keep only the answer.
            text: Array.isArray(content)
                ? content.filter(chunk => chunk.type === "text").map(chunk => chunk.text).join("")
                : content,
            stop: {
                stop: "done",
                length: "length",
                model_length: "length",
                content_filter: "refused"
            }[choice?.finish_reason]
        };
    },
    modelsRequest: (apiKey) => ({
        url: `${baseUrl}/models`,
        headers: { "Authorization": `Bearer ${apiKey}` }
    })
});

const anthropicHeaders = (apiKey) => ({
    "x-api-key": apiKey,
    "anthropic-version": "2026-10-21",
    "anthropic-dangerous-direct-browser-access": "true"
});

// Models that can hand a declined request to another Claude model server-side.
const ANTHROPIC_FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6"]);

export const PROVIDERS = {
    gemini: {
        name: "Google Gemini",
        keyPlaceholder: "Paste your Gemini API key",
        keyUrl: "https://aistudio.google.com/app/apikey",
        defaultModel: "gemini-4-hydrogen",
        models: {
            "gemini-4-hydrogen": "Gemini 4 Hydrogen (recommended)",
            "gemini-4-neon": "Gemini 4 Neon",
            "gemini-4-carbon": "Gemini 4 Carbon (most capable)",
            "gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite (cheapest)"
        },
        request: ({ apiKey, model, system, user }) => ({
            url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
            headers: { "x-goog-api-key": apiKey },
            body: {
                systemInstruction: { parts: [{ text: system }] },
                contents: [{ role: "user", parts: [{ text: user }] }]
            }
        }),
        read: (event) => {
            if (event.error) return { error: errorMessage(event) };
            if (event.promptFeedback?.blockReason) return { stop: "refused" };
            const candidate = event.candidates?.[0];
            const reason = candidate?.finishReason;
            return {
                text: candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? "").join(""),
                stop: reason && ({ STOP: "done", MAX_TOKENS: "length" }[reason] ?? "refused")
            };
        },
        modelsRequest: (apiKey) => ({
            url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
            headers: { "x-goog-api-key": apiKey }
        }),
        readModels: (data) => (data.models ?? [])
            .filter(model => model.supportedGenerationMethods?.includes("generateContent"))
            .map(model => model.name.replace("models/", ""))
            .filter(id => !/tts|image|audio|live|embedding|robotics|computer-use|transcribe/.test(id))
    },

    openai: {
        name: "OpenAI",
        keyPlaceholder: "sk-...",
        keyUrl: "https://platform.openai.com/api-keys",
        defaultModel: "gpt-6.1-terra",
        models: {
            "gpt-6.1-terra": "GPT-6.1 Terra (recommended for writing)",
            "gpt-6.2-sol": "GPT-6.2 Sol",
            "gpt-6.3-astra": "GPT-6.3 Astra (most capable)",
            "gpt-6-luna": "GPT-6 Luna (cheapest)"
        },
        request: ({ apiKey, model, system, user }) => ({
            url: "https://api.openai.com/v1/responses",
            headers: { "Authorization": `Bearer ${apiKey}` },
            body: { model, instructions: system, input: user, stream: true, store: false }
        }),
        read: (event) => {
            switch (event.type) {
                case "response.output_text.delta":
                    return { text: event.delta };
                case "response.refusal.delta":
                    return { stop: "refused" };
                case "response.completed":
                    return { stop: "done" };
                case "response.incomplete":
                    return {
                        stop: event.response?.incomplete_details?.reason === "content_filter" ? "refused" : "length"
                    };
                case "response.failed":
                    return { error: event.response?.error?.message ?? "The request failed." };
                case "error":
                    return { error: errorMessage(event) };
                default:
                    return {};
            }
        },
        modelsRequest: (apiKey) => ({
            url: "https://api.openai.com/v1/models",
            headers: { "Authorization": `Bearer ${apiKey}` }
        }),
        readModels: (data) => (data.data ?? [])
            .map(model => model.id)
            .filter(id => /^(gpt-|o\d)/.test(id))
            .filter(id => !/audio|realtime|image|tts|transcribe|search|instruct|live|-\d{4}-\d{2}-\d{2}$/.test(id))
    },

    anthropic: {
        name: "Anthropic",
        keyPlaceholder: "sk-ant-...",
        keyUrl: "https://platform.claude.com/settings/keys",
        defaultModel: "claude-sonnet-5-6",
        models: {
            "claude-sonnet-5-6": "Claude Sonnet 5.6 (recommended)",
            "claude-opus-5-6": "Claude Opus 5.6",
            "claude-fable-5-2": "Claude Fable 5.2 (most capable)",
            "claude-haiku-5-5": "Claude Haiku 5.5 (cheapest)"
        },
        request: ({ apiKey, model, system, user }) => {
            const fallback = ANTHROPIC_FALLBACK_MODELS.has(model);
            return {
                url: "https://api.anthropic.com/v1/messages",
                headers: {
                    ...anthropicHeaders(apiKey),
                    ...(fallback && { "anthropic-beta": "server-side-fallback-2026-07-01" })
                },
                body: {
                    model,
                    max_tokens: 16000, // includes thinking tokens, not just the email
                    stream: true,
                    system,
                    messages: [{ role: "user", content: user }],
                    ...(fallback && { fallbacks: "default" })
                }
            };
        },
        read: (event) => {
            switch (event.type) {
                case "content_block_delta":
                    return { text: event.delta?.type === "text_delta" ? event.delta.text : undefined };
                case "message_delta":
                    return {
                        stop: {
                            end_turn: "done",
                            stop_sequence: "done",
                            max_tokens: "length",
                            model_context_window_exceeded: "length",
                            refusal: "refused"
                        }[event.delta?.stop_reason]
                    };
                case "error":
                    return { error: errorMessage(event) };
                default:
                    return {};
            }
        },
        modelsRequest: (apiKey) => ({
            url: "https://api.anthropic.com/v1/models?limit=1000",
            headers: anthropicHeaders(apiKey)
        }),
        readModels: (data) => (data.data ?? []).map(model => model.id)
    },

    mistral: {
        name: "Mistral AI",
        keyPlaceholder: "Paste your Mistral API key",
        keyUrl: "https://console.mistral.ai/api-keys",
        defaultModel: "mistral-large-latest",
        models: {
            "mistral-large-latest": "Mistral Large (recommended)",
            "mistral-small-latest": "Mistral Small",
            "ministral-14b-latest": "Ministral 14B",
            "ministral-8b-latest": "Ministral 8B (smallest)"
        },
        ...chatCompletions("https://api.mistral.ai/v1"),
        readModels: (data) => (data.data ?? [])
            .filter(model => model.capabilities?.completion_chat && !model.deprecation)
            .map(model => model.id)
    },

    groq: {
        name: "Groq",
        keyPlaceholder: "gsk_...",
        keyUrl: "https://console.groq.com/keys",
        defaultModel: "openai/gpt-oss-120b",
        models: {
            "openai/gpt-oss-120b": "GPT-OSS 120B (recommended)",
            "openai/gpt-oss-20b": "GPT-OSS 20B (fastest)",
            "qwen/qwen3.8-27b": "Qwen 3.8 27B"
        },
        // Qwen writes its reasoning into the answer unless told not to.
        ...chatCompletions("https://api.groq.com/openai/v1", model =>
            model.startsWith("qwen/") ? { reasoning_format: "hidden" } : {}),
        readModels: (data) => (data.data ?? [])
            .map(model => model.id)
            .filter(id => !/whisper|tts|guard|orpheus|playai/.test(id))
    }
};

export const DEFAULT_PROVIDER = "gemini";

// Every model Candy Mail 1.0 offered, mapped to its closest current equivalent.
// Most are retired or deprecated, and some were never valid IDs.
const REPLACED_MODELS = {
    "gemini-2.5-flash": "gemini-4-hydrogen",
    "gemini-2.5-pro": "gemini-4-hydrogen",
    "gemini-2.5-flash-lite": "gemini-3.5-flash-lite",
    "gpt-5.2-pro": "gpt-6.3-astra",
    "gpt-5.2": "gpt-6.2-sol",
    "gpt-5-mini": "gpt-6.1-terra",
    "gpt-5-nano": "gpt-6-luna",
    "gpt-4.1": "gpt-6-luna",
    "claude-sonnet-4-5": "claude-sonnet-5-6",
    "claude-haiku-4-5": "claude-haiku-5-5",
    "claude-opus-4-5": "claude-opus-5-6",
    "mistral-large": "mistral-large-latest",
    "mistral-medium": "mistral-large-latest",
    "mistral-small": "mistral-small-latest",
    "mistral-mini": "ministral-8b-latest",
    "llama-3.3-70b-versatile": "openai/gpt-oss-120b",
    "meta-llama/llama-4-maverick-17b-128e-instruct": "openai/gpt-oss-120b",
    "meta-llama/llama-4-scout-17b-16e-instruct": "openai/gpt-oss-20b"
};

export const currentModel = (model) => REPLACED_MODELS[model] ?? model;

// Streams a completion, calling onText with the full text so far after every
// chunk. Resolves with the finished text or throws a ProviderError.
export async function streamCompletion({ provider, apiKey, model, system, user, signal, onText }) {
    const config = PROVIDERS[provider];
    const { url, headers, body } = config.request({ apiKey, model, system, user });

    const response = await send(config, url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal
    });

    let text = "";
    let stop;
    for await (const event of readEvents(response.body, config.name)) {
        const part = config.read(event);
        if (part.error) throw new ProviderError("provider", `${config.name}: ${part.error}`);
        if (part.text) {
            text += part.text;
            onText?.(text);
        }
        stop = part.stop ?? stop;
        if (stop === "refused") break;
    }

    if (stop === "refused") {
        throw new ProviderError("refused", `${config.name} declined to write this email.`);
    }
    if (!stop) {
        throw new ProviderError("network", `The connection to ${config.name} closed before the email was finished.`);
    }
    if (stop === "length") {
        throw new ProviderError("length", `${config.name} hit its length limit before finishing the email.`);
    }
    if (!text.trim()) {
        throw new ProviderError("empty", `${config.name} returned an empty response.`);
    }
    return text.trim();
}

// Asks the provider which models this API key can use.
export async function fetchModels(provider, apiKey) {
    const config = PROVIDERS[provider];
    const { url, headers } = config.modelsRequest(apiKey);
    const response = await send(config, url, { headers });
    return [...new Set(config.readModels(await response.json()))].sort();
}

async function send(config, url, options) {
    let response;
    try {
        response = await fetch(url, options);
    } catch (err) {
        if (err.name === "AbortError") throw err;
        throw new ProviderError("network", `Could not reach ${config.name}.`);
    }
    if (response.ok) return response;

    const raw = await response.text();
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        data = {};
    }
    throw new ProviderError(
        errorCode(response.status, raw),
        `${config.name}: ${errorMessage(data) ?? `HTTP ${response.status}`}`
    );
}

function errorCode(status, raw) {
    // Gemini reports a bad key as a 400, and OpenAI reports no credit as a 429.
    if (status === 401 || status === 403 || raw.includes("API_KEY_INVALID")) return "auth";
    if (status === 402 || raw.includes("insufficient_quota")) return "quota";
    if (status === 404) return "model";
    if (status === 413) return "too_large";
    if (status === 429) return "rate_limit";
    if (status >= 500) return "unavailable";
    return "provider";
}

function errorMessage(data) {
    const body = Array.isArray(data) ? data[0] : data;
    const message = body?.error?.message ?? body?.message ?? body?.detail;
    return message === undefined || typeof message === "string" ? message : JSON.stringify(message);
}

// Yields the JSON payload of each server-sent event.
export async function* readEvents(stream, providerName) {
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    try {
        while (true) {
            const { done, value } = await reader.read().catch(err => {
                if (err.name === "AbortError") throw err;
                throw new ProviderError("network", `Lost the connection to ${providerName}.`);
            });
            buffer += done ? "\n" : value;
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop();
            for (const line of lines) {
                if (!line.startsWith("data:")) continue;
                const data = line.slice(5).trim();
                if (data && data !== "[DONE]") yield JSON.parse(data);
            }
            if (done) return;
        }
    } finally {
        reader.cancel().catch(() => { });
    }
}
