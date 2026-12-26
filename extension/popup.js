import { draftKey, loadDraft, loadHistory, saveDraft, saveHistory } from "./lib/store.js";

const $ = (id) => document.getElementById(id);

const generateBtn = $("generateBtn");
const btnText = generateBtn.querySelector(".btn-text");
const copyBtn = $("copyBtn");
const regenerateBtn = $("regenerateBtn");
const output = $("output");
const tabButtons = document.querySelectorAll(".tab");

// Titles and advice for the error codes thrown in lib/providers.js and background.js.
const ERRORS = {
    no_key: { title: "API Key Missing", settings: "Open Settings" },
    auth: { title: "API Key Rejected", help: "The key may be wrong, expired or missing permissions.", settings: "Check your key" },
    quota: { title: "Out of Credit", help: "Check billing in your AI provider's dashboard." },
    rate_limit: { title: "Rate Limited", help: "Wait a minute and try again, or switch to another model." },
    model: { title: "Model Unavailable", help: "It may be retired, or not enabled for your key.", settings: "Pick another model" },
    too_large: { title: "Too Much Text", help: "Remove a document or shorten your instructions.", settings: "Open Settings" },
    unavailable: { title: "Provider Is Having Trouble", help: "This is usually brief. Try again in a moment." },
    network: { title: "Connection Error", help: "Check your internet connection and try again." },
    refused: { title: "Request Declined", help: "Try again, or switch to another model.", settings: "Pick another model" },
    length: { title: "Email Cut Short", help: "Try again, or switch to another model.", settings: "Pick another model" },
    page: { title: "Can't Read This Page", help: "Browser pages, extension stores and PDFs are off limits. Try a regular webpage." }
};

let tab;
let draft;

const isWorking = () => draft?.status === "working";

async function init() {
    updateHistoryCount(await loadHistory());

    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;

    // Pick up where this tab left off, unless it has moved to another page.
    draft = await loadDraft(tab.id);
    if (draft && draft.url !== tab.url && !isWorking()) draft = undefined;
    if (isWorking()) chrome.runtime.sendMessage({ action: "wake" }).catch(() => { });
    render();

    chrome.storage.session.onChanged.addListener((changes) => {
        const next = changes[draftKey(tab.id)]?.newValue;
        // Skip the echo of our own edits, which could undo newer typing.
        if (!next || (!isWorking() && next.status !== "working")) return;
        draft = next;
        render();
        if (draft?.status === "done") loadHistory().then(updateHistoryCount);
    });
}

function render() {
    const working = isWorking();
    generateBtn.classList.toggle("loading", working);
    btnText.textContent = working ? "Stop" : "Generate Email";

    $("progressContainer").classList.toggle("active", working);
    $("progressStatus").textContent = working ? draft.step : "";

    output.value = draft?.text ?? "";
    output.readOnly = working;
    if (working) output.scrollTop = output.scrollHeight;
    copyBtn.disabled = working || !output.value;
    regenerateBtn.disabled = working;

    renderError(draft?.status === "error" ? draft.error : undefined);
}

function renderError(error) {
    $("errorContainer").classList.toggle("active", Boolean(error));
    if (!error) return;

    const { title, help, settings } = ERRORS[error.code] ?? { title: "Something Went Wrong" };
    $("errorTitle").textContent = title;
    $("errorMessage").textContent = error.message;
    $("errorHelpText").textContent = help ?? "";
    $("errorSettings").textContent = settings ?? "";
    $("errorHelp").hidden = !help && !settings;
}

async function generateOrStop() {
    if (!tab) return;
    if (isWorking()) {
        chrome.runtime.sendMessage({ action: "stop", tabId: tab.id });
        return;
    }
    draft = { status: "working", step: "Starting…", text: "" };
    render();
    try {
        // Resolves when the draft is finished; progress arrives through storage.
        await chrome.runtime.sendMessage({
            action: "generate",
            tab: { id: tab.id, url: tab.url, title: tab.title }
        });
    } catch (err) {
        draft = { status: "error", text: "", error: { code: "unknown", message: err.message } };
        render();
    }
}

async function copy(button, text) {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied!";
    button.classList.add("success");
    setTimeout(() => {
        button.textContent = "Copy";
        button.classList.remove("success");
    }, 1500);
}

function showTab(name) {
    for (const button of tabButtons) {
        const selected = button.dataset.tab === name;
        button.classList.toggle("active", selected);
        button.setAttribute("aria-selected", selected);
        $(button.getAttribute("aria-controls")).classList.toggle("active", selected);
    }
    if (name === "history") renderHistory();
}

function updateHistoryCount(history) {
    $("historyCount").textContent = history.length ? `(${history.length})` : "";
}

async function renderHistory() {
    const history = await loadHistory();
    updateHistoryCount(history);
    $("historyEmpty").hidden = history.length > 0;
    $("clearHistoryContainer").hidden = history.length === 0;
    $("historyItems").replaceChildren(...history.map(createHistoryItem));
}

function createHistoryItem(item) {
    const node = $("historyItemTemplate").content.cloneNode(true).firstElementChild;
    const find = (selector) => node.querySelector(selector);

    // Page titles and emails are untrusted, so only ever set them as text.
    find(".history-source").textContent = sourceName(item);
    find(".history-time").textContent = timeAgo(item.timestamp);
    find(".history-preview").textContent = item.email;

    find(".use-btn").disabled = isWorking();
    find(".use-btn").addEventListener("click", () => {
        draft = { url: tab?.url, status: "done", text: item.email };
        if (tab) saveDraft(tab.id, draft);
        render();
        showTab("generate");
    });
    find(".copy-btn").addEventListener("click", (event) => copy(event.target, item.email));
    find(".delete").addEventListener("click", async () => {
        const history = await loadHistory();
        await saveHistory(history.filter(other => other.timestamp !== item.timestamp));
        renderHistory();
    });
    return node;
}

function sourceName({ url, title }) {
    if (title && title.length < 40) return title;
    return URL.parse(url)?.hostname.replace("www.", "") ?? title ?? "Unknown";
}

function timeAgo(timestamp) {
    const seconds = Math.floor((Date.now() - timestamp) / 1000);
    if (seconds < 60) return "Just now";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
    return new Date(timestamp).toLocaleDateString();
}

const openSettings = () => chrome.runtime.openOptionsPage();

generateBtn.addEventListener("click", generateOrStop);
regenerateBtn.addEventListener("click", generateOrStop);
copyBtn.addEventListener("click", () => copy(copyBtn, output.value));
output.addEventListener("input", () => {
    // Keep edits if the popup closes.
    draft = { url: tab?.url, status: "done", text: output.value };
    copyBtn.disabled = !output.value;
    if (tab) saveDraft(tab.id, draft);
});
$("settingsBtn").addEventListener("click", openSettings);
$("errorSettings").addEventListener("click", openSettings);
$("clearHistoryBtn").addEventListener("click", async () => {
    if (!confirm("Are you sure you want to clear all email history?")) return;
    await saveHistory([]);
    renderHistory();
});
for (const button of tabButtons) {
    button.addEventListener("click", () => showTab(button.dataset.tab));
}

init();
