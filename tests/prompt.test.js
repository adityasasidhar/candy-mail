import test from "node:test";
import assert from "node:assert/strict";
import { buildPrompt } from "../extension/lib/prompt.js";

const page = { platform: "LinkedIn", content: "Graphics Engineer at Acme" };

test("the prompt carries the page, every document and the notes", () => {
    const { user } = buildPrompt({
        page,
        documents: [{ label: "Resume", content: "Cut render time 43%" }, { label: "Portfolio", content: "WebGPU demo" }],
        personalNote: "Keep it formal"
    });
    for (const part of ["LinkedIn", page.content, "### Resume\nCut render time 43%", "### Portfolio\nWebGPU demo", "Keep it formal"]) {
        assert.ok(user.includes(part), part);
    }
});

test("missing documents and notes are stated, not left blank", () => {
    const { user } = buildPrompt({ page, documents: [], personalNote: "" });
    assert.match(user, /<sender_documents>\nNone provided\.\n/);
    assert.match(user, /<sender_notes>\nNone\.\n/);
});
