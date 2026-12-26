import { PROVIDERS, ProviderError, streamCompletion } from "./lib/providers.js";
import { buildPrompt } from "./lib/prompt.js";
import { addToHistory, draftKey, loadDocuments, loadSettings, saveDraft } from "./lib/store.js";

// How often the draft in storage is refreshed while text streams in.
const SAVE_INTERVAL_MS = 100;

// Generations in progress, by tab.
const running = new Map();

// The popup starts and stops generation with messages, then follows progress by
// watching the draft in storage.session. That way closing the popup loses nothing.
// Any other message just wakes this script, which runs clearInterruptedDrafts().
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "generate") {
        // Responding only when finished keeps Firefox's event page alive.
        generate(message.tab).then(() => sendResponse());
        return true;
    }
    if (message.action === "stop") {
        running.get(message.tabId)?.abort();
    }
});

chrome.commands.onCommand.addListener(async (command) => {
    if (command !== "generate_email") return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;

    await setBadge(tab.id, "…", "#6366f1");
    const draft = await generate(tab);
    if (draft.status === "done" && await copyToClipboard(tab.id, draft.text)) {
        await flashBadge(tab.id, "✓", "#22c55e");
    } else {
        // The popup shows the error, or the finished draft if only copying failed.
        await flashBadge(tab.id, "!", "#ef4444");
    }
});

chrome.tabs.onRemoved.addListener((tabId) => {
    running.get(tabId)?.abort();
    running.delete(tabId);
    chrome.storage.session.remove(draftKey(tabId));
});

// A draft left "working" by a background script that was killed can never finish.
async function clearInterruptedDrafts() {
    for (const [key, draft] of Object.entries(await chrome.storage.session.get(null))) {
        if (draft.status === "working" && !running.has(Number(key.split(":")[1]))) {
            await chrome.storage.session.set({
                [key]: { ...draft, status: "error", error: { code: "network", message: "The browser interrupted this draft." } }
            });
        }
    }
}
clearInterruptedDrafts();

// Writes an email for the tab and returns the final draft. Never rejects.
async function generate(tab) {
    running.get(tab.id)?.abort();
    const controller = new AbortController();
    running.set(tab.id, controller);

    const draft = { url: tab.url, status: "working", step: "Reading this page…", text: "" };
    const save = () => running.get(tab.id) === controller && saveDraft(tab.id, draft);

    // Chrome stops a service worker after 30 idle seconds, and a reasoning model
    // can stay silent for longer. Any extension API call resets that timer.
    const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);

    try {
        await save();

        const { provider, apiKeys, models, personalNote } = await loadSettings();
        const config = PROVIDERS[provider];
        const apiKey = apiKeys[provider];
        if (!apiKey) throw new ProviderError("no_key", `Add your ${config.name} API key in Settings first.`);

        const page = await readPage(tab.id);
        draft.step = `Waiting for ${config.name}…`;
        await save();

        let lastSave = 0;
        draft.text = await streamCompletion({
            provider,
            apiKey,
            model: models[provider] ?? config.defaultModel,
            ...buildPrompt({ page, documents: await loadDocuments(), personalNote }),
            signal: controller.signal,
            onText: (text) => {
                draft.text = text;
                draft.step = "Writing…";
                if (Date.now() - lastSave >= SAVE_INTERVAL_MS) {
                    lastSave = Date.now();
                    save();
                }
            }
        });
        draft.status = "done";
        await addToHistory({ email: draft.text, url: tab.url, title: tab.title || "Unknown Page", timestamp: Date.now() });
    } catch (err) {
        if (controller.signal.aborted) {
            draft.status = "stopped";
        } else {
            draft.status = "error";
            draft.error = { code: err instanceof ProviderError ? err.code : "unknown", message: err.message };
        }
    } finally {
        clearInterval(keepAlive);
        await save();
        if (running.get(tab.id) === controller) running.delete(tab.id);
    }
    return draft;
}

async function readPage(tabId) {
    let result;
    try {
        [{ result }] = await chrome.scripting.executeScript({
            target: { tabId },
            files: ["content_scripts/scraper.js"]
        });
    } catch {
        // Browser pages, extension stores and PDF viewers don't allow scripts.
    }
    if (!result?.content) {
        throw new ProviderError("page", "Candy Mail can't read this page.");
    }
    return result;
}

async function copyToClipboard(tabId, text) {
    try {
        // Firefox's event page has clipboard access. Chrome's service worker
        // doesn't, so there the copy has to happen inside the tab.
        if (navigator.clipboard) {
            await navigator.clipboard.writeText(text);
            return true;
        }
        const [{ result }] = await chrome.scripting.executeScript({
            target: { tabId },
            func: copyFromPage,
            args: [text]
        });
        return result;
    } catch {
        return false;
    }
}

// Runs inside the page. execCommand still works on http:// pages and when the
// page has lost focus, where navigator.clipboard is unavailable.
function copyFromPage(text) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.cssText = "position:fixed;opacity:0";
    document.body.append(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    return copied;
}

async function setBadge(tabId, text, color) {
    try {
        await chrome.action.setBadgeBackgroundColor({ tabId, color });
        await chrome.action.setBadgeText({ tabId, text });
    } catch {
        // The tab was closed.
    }
}

async function flashBadge(tabId, text, color) {
    await setBadge(tabId, text, color);
    setTimeout(() => setBadge(tabId, "", color), 4000);
}
