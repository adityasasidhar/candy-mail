// Storage layout, shared by the background script, popup and settings page.
//
// storage.local    settings       { provider, apiKeys: {provider: key}, models: {provider: id}, personalNote }
//                  documents      [{ name, label, content }]
//                  emailHistory   [{ email, url, title, timestamp }]
// storage.session  draft:<tabId>  the latest draft for a tab, so it survives the popup closing

import { PROVIDERS, DEFAULT_PROVIDER, currentModel } from "./providers.js";

const MAX_HISTORY = 50;

export async function loadSettings() {
    const { settings } = await chrome.storage.local.get("settings");
    if (settings) return settings;
    return migrateFromV1();
}

export const saveSettings = (settings) => chrome.storage.local.set({ settings });

// Version 1.0 kept a single API key in storage.sync, which browsers upload to
// the user's Google or Mozilla account. Move it to this device only.
async function migrateFromV1() {
    const old = await chrome.storage.sync.get(["apiKey", "provider", "model", "personalNote"]);
    const provider = PROVIDERS[old.provider] ? old.provider : DEFAULT_PROVIDER;
    const settings = {
        provider,
        apiKeys: old.apiKey ? { [provider]: old.apiKey } : {},
        models: old.model ? { [provider]: currentModel(old.model) } : {},
        personalNote: old.personalNote ?? ""
    };
    if (old.apiKey) {
        await saveSettings(settings);
        await chrome.storage.sync.remove("apiKey");
    }
    return settings;
}

export async function loadDocuments() {
    const { documents } = await chrome.storage.local.get("documents");
    return documents ?? [];
}

export const saveDocuments = (documents) => chrome.storage.local.set({ documents });

export async function loadHistory() {
    const { emailHistory } = await chrome.storage.local.get("emailHistory");
    return emailHistory ?? [];
}

export const saveHistory = (emailHistory) => chrome.storage.local.set({ emailHistory });

export async function addToHistory(item) {
    await saveHistory([item, ...await loadHistory()].slice(0, MAX_HISTORY));
}

export const draftKey = (tabId) => `draft:${tabId}`;

export async function loadDraft(tabId) {
    const key = draftKey(tabId);
    return (await chrome.storage.session.get(key))[key];
}

export const saveDraft = (tabId, draft) => chrome.storage.session.set({ [draftKey(tabId)]: draft });
