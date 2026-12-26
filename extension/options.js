import { PROVIDERS, fetchModels } from "./lib/providers.js";
import { loadDocuments, loadSettings, saveDocuments, saveSettings } from "./lib/store.js";

const DOC_LABELS = ["Resume", "Cover Letter", "Portfolio", "Project Summary", "Skills Overview", "Other"];
const MAX_DOCUMENTS = 5;

const $ = (id) => document.getElementById(id);

const providerSelect = $("provider");
const modelSelect = $("model");
const apiKeyInput = $("apiKey");
const personalNote = $("personalNote");
const refreshModelsBtn = $("refreshModels");

let settings;
let documents = [];
// Models loaded from the provider this session, by provider.
const loadedModels = {};

async function init() {
    for (const [id, { name }] of Object.entries(PROVIDERS)) {
        providerSelect.add(new Option(name, id));
    }
    settings = await loadSettings();
    documents = await loadDocuments();
    providerSelect.value = settings.provider;
    personalNote.value = settings.personalNote;
    showProvider();
    renderDocuments();
}

// Each provider remembers its own key and model, so switching loses nothing.
function showProvider() {
    const provider = settings.provider;
    const config = PROVIDERS[provider];
    $("apiKeyLabel").textContent = `${config.name} API Key`;
    $("apiKeyLink").href = config.keyUrl;
    apiKeyInput.placeholder = config.keyPlaceholder;
    apiKeyInput.value = settings.apiKeys[provider] ?? "";
    setModelsHint("");
    renderModels();
}

function renderModels() {
    const provider = settings.provider;
    const { models, defaultModel } = PROVIDERS[provider];
    const selected = settings.models[provider] ?? defaultModel;

    const suggested = document.createElement("optgroup");
    suggested.label = "Suggested";
    suggested.append(...Object.entries(models).map(([id, label]) => new Option(label, id)));

    const others = (loadedModels[provider] ?? []).filter(id => !models[id]);
    if (!models[selected] && !others.includes(selected)) others.unshift(selected);
    const more = document.createElement("optgroup");
    more.label = "Other models";
    more.append(...others.map(id => new Option(id, id)));

    modelSelect.replaceChildren(suggested, ...(others.length ? [more] : []));
    modelSelect.value = selected;
}

function setModelsHint(text, isError = false) {
    $("modelsHint").textContent = text || "Load the full, current list of models your API key can use.";
    $("modelsHint").classList.toggle("error", isError);
}

async function refreshModels() {
    const provider = settings.provider;
    const apiKey = settings.apiKeys[provider];
    if (!apiKey) {
        setModelsHint("Enter your API key first.", true);
        return;
    }
    refreshModelsBtn.disabled = true;
    setModelsHint("Loading models…");
    try {
        loadedModels[provider] = await fetchModels(provider, apiKey);
        if (provider !== settings.provider) return;
        renderModels();
        setModelsHint(`Your key works. ${loadedModels[provider].length} models available.`);
    } catch (err) {
        if (provider === settings.provider) setModelsHint(err.message, true);
    } finally {
        refreshModelsBtn.disabled = false;
    }
}

function renderDocuments() {
    $("docCount").textContent = `${documents.length}/${MAX_DOCUMENTS}`;
    $("emptyState").hidden = documents.length > 0;
    $("documentFile").disabled = documents.length >= MAX_DOCUMENTS;
    $("addDocumentWrapper").classList.toggle("disabled", documents.length >= MAX_DOCUMENTS);
    $("documentCards").replaceChildren(...documents.map(createDocumentCard));
}

function createDocumentCard(doc) {
    const card = $("documentCardTemplate").content.cloneNode(true).firstElementChild;
    const find = (selector) => card.querySelector(selector);

    find(".doc-name").textContent = doc.name;
    find(".doc-name").title = doc.name;
    find(".doc-size").textContent = `${formatSize(doc.content.length)} chars`;

    const label = find(".doc-label-select");
    label.append(...DOC_LABELS.map(name => new Option(name, name)));
    label.value = doc.label;
    label.addEventListener("change", async () => {
        doc.label = label.value;
        await saveDocuments(documents);
    });

    find(".doc-delete").addEventListener("click", async () => {
        documents = documents.filter(other => other !== doc);
        await saveDocuments(documents);
        renderDocuments();
        showStatus("Document removed.", "success");
    });
    return card;
}

const formatSize = (chars) => chars > 1000 ? `${(chars / 1000).toFixed(1)}k` : chars;

async function addDocuments(files) {
    const accepted = files.slice(0, MAX_DOCUMENTS - documents.length);
    const problems = files.slice(accepted.length).map(file => `${file.name}: limit of ${MAX_DOCUMENTS} documents reached.`);
    showStatus(`Processing ${accepted.length} file(s)…`, "loading");

    let added = 0;
    for (const file of accepted) {
        try {
            const content = (await extractText(file)).trim();
            if (!content) throw new Error("no text found. Is it a scan?");
            documents.push({ name: file.name, label: guessLabel(file.name), content });
            added++;
        } catch (err) {
            problems.push(`${file.name}: ${err.message}`);
        }
    }
    await saveDocuments(documents);
    renderDocuments();

    if (problems.length) showStatus(problems.join("\n"), "error");
    else showStatus(`${added} document(s) added.`, "success");
}

function extractText(file) {
    switch (file.name.split(".").pop().toLowerCase()) {
        case "pdf": return extractPdfText(file);
        case "docx": return extractDocxText(file);
        case "txt": return file.text();
        default: throw new Error("unsupported file type. Use PDF, DOCX or TXT.");
    }
}

async function extractPdfText(file) {
    const pdfjs = await import("./vendor/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.mjs";
    const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
    try {
        const pdf = await task.promise;
        const pages = [];
        for (let i = 1; i <= pdf.numPages; i++) {
            const { items } = await (await pdf.getPage(i)).getTextContent();
            pages.push(items.map(item => item.str + (item.hasEOL ? "\n" : "")).join(""));
        }
        return pages.join("\n");
    } finally {
        task.destroy();
    }
}

async function extractDocxText(file) {
    const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return value;
}

function guessLabel(filename) {
    const lower = filename.toLowerCase();
    if (lower.includes("resume") || lower.includes("cv")) return "Resume";
    if (lower.includes("cover")) return "Cover Letter";
    if (lower.includes("portfolio")) return "Portfolio";
    if (lower.includes("project")) return "Project Summary";
    if (lower.includes("skill")) return "Skills Overview";
    return "Other";
}

async function save() {
    if (!settings.apiKeys[settings.provider]) {
        showStatus(`Please enter your ${PROVIDERS[settings.provider].name} API key.`, "error");
        apiKeyInput.focus();
        return;
    }
    try {
        await saveSettings(settings);
        showStatus("Settings saved.", "success");
    } catch (err) {
        showStatus(`Failed to save: ${err.message}`, "error");
    }
}

let statusTimer;
function showStatus(message, type) {
    clearTimeout(statusTimer);
    $("status").textContent = message;
    $("status").className = type;
    if (type === "success") {
        statusTimer = setTimeout(() => {
            $("status").textContent = "";
            $("status").className = "";
        }, 3000);
    }
}

providerSelect.addEventListener("change", () => {
    settings.provider = providerSelect.value;
    showProvider();
});
apiKeyInput.addEventListener("input", () => {
    settings.apiKeys[settings.provider] = apiKeyInput.value.trim();
});
modelSelect.addEventListener("change", () => {
    settings.models[settings.provider] = modelSelect.value;
});
personalNote.addEventListener("input", () => {
    settings.personalNote = personalNote.value.trim();
});
$("toggleKey").addEventListener("click", () => {
    const show = apiKeyInput.type === "password";
    apiKeyInput.type = show ? "text" : "password";
    $("toggleKey").textContent = show ? "Hide" : "Show";
});
$("documentFile").addEventListener("change", async (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    if (files.length) await addDocuments(files);
});
refreshModelsBtn.addEventListener("click", refreshModels);
$("saveBtn").addEventListener("click", save);

init();
