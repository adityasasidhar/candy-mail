# Candy Mail 🍬

> Draft personalized cold emails instantly from any profile or webpage.

**Candy Mail** is a browser extension that uses AI to analyze the webpage you're viewing (like a LinkedIn profile, GitHub user, or company page) and draft a highly personalized cold email based on your resume and context documents.

Available for **Chrome** and **Firefox**. Supports **Google Gemini**, **OpenAI**, **Anthropic**, **Mistral AI**, and **Groq** APIs.

---

## ✨ Features

### Core Functionality
- **🌐 Universal Context**: Works on any website - LinkedIn profiles, GitHub users, company pages, job postings, and more.
- **🤖 Multi-Provider AI**: Choose between 5 AI providers. Each has its own API key and model, so you can switch without setting up again:
  | Provider | Models |
  |----------|--------|
  | Google Gemini | **Gemini 4 Hydrogen**, Gemini 4 Neon, Gemini 4 Carbon, Gemini 3.5 Flash-Lite |
  | OpenAI | **GPT-6.1 Terra**, GPT-6.2 Sol, GPT-6.3 Astra, GPT-6 Luna |
  | Anthropic | **Claude Sonnet 5.6**, Claude Opus 5.6, Claude Fable 5.2, Claude Haiku 5.5 |
  | Mistral AI | **Mistral Large**, Mistral Small, Ministral 14B, Ministral 8B |
  | Groq | **GPT-OSS 120B**, GPT-OSS 20B, Qwen 3.8 27B |

  Defaults are in bold. Newer models don't need an update: the **Refresh** button in Settings loads every model your API key can use.

### Document Support
- **📄 Multi-Document Upload**: Upload up to 5 documents (PDF, DOCX or TXT) - resume, portfolio, cover letter, etc.
- **🏷️ Document Labels**: Categorize each document for better context (Resume, Portfolio, Project Summary, etc.)
- **📝 Custom Instructions**: Add notes like "Keep it casual" or "Mention I'm looking for internships".

### User Experience
- **⌨️ Keyboard Shortcuts**:
  - `Alt+C` - Open extension popup
  - `Alt+G` - Generate email and copy to clipboard instantly
- **⚡ Live Drafts**: The email appears as it is written. You can stop it, edit it, or close the popup and come back to it
- **📜 Email History**: Saves last 50 generated emails with timestamps
- **🎯 Better Error Messages**: Contextual error handling with troubleshooting tips

### Privacy & Security
- **🔒 Local Storage**: API keys, documents and history stay in your browser's extension storage on this device and are not synced. Browsers don't encrypt this storage, so use a key you can revoke
- **🚫 No Servers**: Each draft is one request straight to the AI provider you chose. It contains the text of the current page, your documents and your custom instructions
- **👆 Only When You Ask**: Candy Mail can only read a page after you click its icon or press a shortcut

---

## 📥 Installation

### Chrome / Edge / Brave
1. Download and extract the extension from our [website](https://candy-mail.vercel.app/), or clone this repo
2. Open Chrome and navigate to `chrome://extensions`
3. Enable **Developer mode** (toggle in top right)
4. Click **Load unpacked**
5. Select the extracted folder (or `extension` if you cloned the repo)

Needs Chrome 126 or newer.

### Firefox
1. **Install from Mozilla Add-ons**: [addons.mozilla.org/firefox/addon/candymail](https://addons.mozilla.org/en-US/firefox/addon/candymail/)
2. Click **Add to Firefox**
3. Done! The extension is ready to use.

Needs Firefox 142 or newer.

---

## ⚙️ Setup

1. **Get an API Key** (choose one):
   | Provider | Link | Notes |
   |----------|------|-------|
   | Google Gemini | [AI Studio](https://aistudio.google.com/app/apikey) | Free tier available |
   | OpenAI | [Platform](https://platform.openai.com/api-keys) | Pay-as-you-go |
   | Anthropic | [Console](https://platform.claude.com/settings/keys) | Pay-as-you-go |
   | Mistral AI | [Console](https://console.mistral.ai/api-keys) | Free tier available |
   | Groq | [Console](https://console.groq.com/keys) | Free tier available |

2. **Configure Extension**:
   - Click the Candy Mail icon 🍬 in your toolbar
   - Click the **Settings** icon (gear) to open options
   - Select your **AI Provider** and paste your **API Key**
   - Choose your preferred **Model**
   - Upload your **Documents** (resume, portfolio, etc.)
   - (Optional) Add **Custom Instructions** to set the tone

3. Click **Save Settings**

---

## 🚀 Usage

### Using the Popup
1. Navigate to any profile page (LinkedIn, GitHub, job posting, etc.)
2. Click the **Candy Mail** icon 🍬
3. Click **Generate Email**
4. Watch the email being written
5. Edit it directly if you like, then copy it
6. Check the **History** tab to reuse previous emails

### Using Keyboard Shortcuts
- Press `Alt+G` on any page to instantly generate an email and copy it to your clipboard
- Press `Alt+C` to open the popup

---

## 🛠️ Tech Stack

- **Browser Extension**: Manifest V3, with one codebase for Chrome and Firefox
- **AI Integration**: Direct streaming requests to each provider's API
- **[PDF.js](https://github.com/mozilla/pdf.js)** 6.5 (Apache-2.0): PDF text extraction
- **[Mammoth.js](https://github.com/mwilliamson/mammoth.js)** 1.13 (BSD-2-Clause): DOCX to text conversion
- **Vanilla JS/CSS**: No framework, no bundler
- **Apple-Inspired UI**: Dark theme with modern aesthetics

---

## 📁 Project Structure

```
├── extension/              # The extension, for Chrome and Firefox
│   ├── manifest.json
│   ├── background.js       # Generation & keyboard shortcuts
│   ├── popup.html/js       # Main UI with live draft & history
│   ├── options.html/js     # Settings page
│   ├── content_scripts/    # Page content scraper
│   ├── lib/
│   │   ├── providers.js    # Endpoints, models & stream formats for each AI provider
│   │   ├── prompt.js       # The email-writing prompt
│   │   └── store.js        # Storage layout & upgrade from version 1
│   └── vendor/             # PDF.js, Mammoth.js (unmodified official builds)
├── tests/                  # Unit tests
├── scripts/vendor.js       # Copies the libraries into extension/vendor
├── website/                # Landing page and Chrome download
└── README.md
```

---

## 👩‍💻 Development

The extension runs straight from the `extension` folder, with no build step. The commands below need Node.js 22 or newer.

| Command | What it does |
|---------|--------------|
| `npm test` | Runs the unit tests |
| `npm run lint` | Checks the extension with Mozilla's linter. Expect warnings about the libraries in `vendor/` and about Firefox ignoring `service_worker` |
| `npm run build` | Packages `extension/` into `website/downloads/candy-mail.zip`. Run it after every change to the extension, because the website serves this file |
| `npm install && npm run vendor` | Updates PDF.js and Mammoth.js, after changing their versions in `package.json` |

**Try it in Firefox**: open `about:debugging`, click **This Firefox** → **Load Temporary Add-on**, and select `extension/manifest.json`.

**Release**: raise `version` in `extension/manifest.json`, then run `npm run build`. The same zip can be uploaded to Mozilla Add-ons. If the reviewers ask for source code, everything outside `vendor/` is hand-written and unminified, and `npm ci && npm run vendor` reproduces `vendor/` from the official npm packages.

**Add or change a model**: edit `extension/lib/providers.js`.

---

## 🤝 Contributing

Contributions are welcome! Feel free to:
- Report bugs
- Suggest new features
- Submit pull requests

---

## 📄 License

MIT License - feel free to use, modify, and distribute.

---

## 🔗 Links

- **Website**: [candy-mail.vercel.app](https://candy-mail.vercel.app/)
- **GitHub**: [github.com/adityasasidhar/candy-mail](https://github.com/adityasasidhar/candy-mail)

---

Made with 🍬 by [Aditya Sasidhar](https://github.com/adityasasidhar)
