<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mlearn_banner_dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/mlearn_banner_light.png">
    <img src="docs/assets/mlearn_banner_light.png" alt="mLearn" width="520">
  </picture>
</p>

<h3 align="center">An agent harness for learning.</h3>

<p align="center">
  A fork of <a href="https://github.com/amosblomqvist/learnharness">amosblomqvist/LearnHarness</a>.
</p>

<p align="center">
  <a href="https://github.com/david-moldovan/mlearn/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/david-moldovan/mlearn?style=flat-square&color=141414&label=release"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-141414?style=flat-square"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-141414?style=flat-square">
  <a href="https://github.com/david-moldovan/mlearn/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/david-moldovan/mlearn?style=flat-square&color=141414"></a>
</p>

<p align="center">
  <img src="docs/assets/teaching-session.png" alt="mLearn teaching session" width="900">
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="docs/README.md"><b>Docs</b></a> ·
  <a href="https://github.com/david-moldovan/mlearn/releases/latest"><b>Releases</b></a> ·
  <a href="https://github.com/david-moldovan/mlearn/issues"><b>Issues</b></a>
</p>

---

**mLearn** is a desktop and web learning environment powered by AI agents. Given a topic you want to learn, it checks what you already know, builds a step-by-step lesson plan, and adapts as your understanding changes.

Instead of generating one-shot explanations, mLearn uses your answers and reasoning to choose the next step. **Teaching** introduces one dependency at a time, **practice** tests recall in new contexts, and a local **knowledge graph** links everything you cover across sessions.

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <h4>Prerequisite checks first</h4>
      Maps what you already know before teaching begins, preventing lessons from stacking new ideas on missing foundations.
    </td>
    <td width="50%" valign="top">
      <h4>Adaptive dependency map</h4>
      Generates an inspectable path to your goal and revises it in real time when a concept needs deeper review.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>Reasoning-first input</h4>
      Dedicated thinking fields accept typed or dictated explanations, giving the agent direct visibility into your logic and assumptions.
    </td>
    <td valign="top">
      <h4>Cross-session knowledge graph</h4>
      Stores claims and their supporting premises as a structured graph that later teaching and practice sessions query automatically.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>Direct file &amp; figure support</h4>
      Reference local PDFs, images, and documents without uploading copies. The agent can crop figures, add annotations, and build interactive demos.
    </td>
    <td valign="top">
      <h4>Local storage, your providers</h4>
      No mLearn subscription or proxy markup. Use API keys, supported subscriptions, CLI tools, or local models with all data stored on disk.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>Private GitHub sync</h4>
      Optionally back up and sync your chats, knowledge graph, prompts, themes, and settings across devices through a private repository you own.
    </td>
    <td valign="top">
      <h4>Plugins, flashcards &amp; more</h4>
      Built-in plugins add FSRS-6 flashcards, coding practice, a drawing pad, session notes, and chemistry, music, and diagram rendering. Write your own with the plugin SDK.
    </td>
  </tr>
</table>

## Install

Install directly from [GitHub Releases](https://github.com/david-moldovan/mlearn/releases/latest) or build from source. No account or external site required.

### One-line install

**Linux & macOS (Apple Silicon & Intel)**

```bash
curl -fsSL https://raw.githubusercontent.com/david-moldovan/mlearn/main/install/install.sh | bash
```

**Windows (x64, PowerShell)**

```powershell
irm https://raw.githubusercontent.com/david-moldovan/mlearn/main/install/install.ps1 | iex
```

> [!NOTE]
> Installers download the latest release for your OS and architecture and verify its Base64 SHA-512 checksum. Linux auto-selects `.deb`, `.rpm`, `.pacman`, or `.AppImage` (with launcher entry and icon). macOS installs `mLearn.app` and clears `com.apple.quarantine`. If no release binary is available, the installer builds from source.

<details>
<summary><b>Build from source</b></summary>

<br>

Requires **Node.js >= 24** and **git**.

**Linux & macOS:**

```bash
curl -fsSL https://raw.githubusercontent.com/david-moldovan/mlearn/main/install/install.sh | bash -s -- --from-source
```

**Windows (PowerShell):**

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/david-moldovan/mlearn/main/install/install.ps1))) -FromSource
```

</details>

<details>
<summary><b>Direct downloads</b></summary>

<br>

The latest packages are published on [GitHub Releases](https://github.com/david-moldovan/mlearn/releases/latest):

| Platform | Package | Notes |
| --- | --- | --- |
| **Linux x64** | `.deb` | Debian, Ubuntu, Linux Mint, Pop!_OS |
| **Linux x64** | `.rpm` | Fedora, RHEL, Rocky, openSUSE |
| **Linux x64** | `.pacman` | Arch, Manjaro, EndeavourOS, CachyOS |
| **Linux x64** | `.AppImage` | Universal fallback: `chmod +x` and run |
| **macOS (Apple Silicon)** | `arm64` `.dmg` | Ad-hoc signed (not notarized); Gatekeeper may prompt on first open (`install.sh` clears quarantine) |
| **macOS (Intel)** | `x64` `.dmg` | Ad-hoc signed (not notarized); Gatekeeper may prompt on first open (`install.sh` clears quarantine) |
| **Windows x64** | NSIS `.exe` | Per-user installer; currently unsigned, so SmartScreen may prompt |

</details>

<details>
<summary><b>Uninstall</b></summary>

<br>

User data (`~/.config/mLearn`, `~/Library/Application Support/mLearn`, or `%APPDATA%\mLearn`) is **retained by default**. Pass `--purge-data` / `-PurgeData` to delete it.

**Linux & macOS:**

```bash
curl -fsSL https://raw.githubusercontent.com/david-moldovan/mlearn/main/install/uninstall.sh | bash
# Optional: also delete learning data and settings
curl -fsSL https://raw.githubusercontent.com/david-moldovan/mlearn/main/install/uninstall.sh | bash -s -- --purge-data
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/david-moldovan/mlearn/main/install/uninstall.ps1 | iex
# Optional: also delete learning data and settings
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/david-moldovan/mlearn/main/install/uninstall.ps1))) -PurgeData
```

</details>

## How it works

```mermaid
flowchart LR
    M["Measure"] --> P["Plan"] --> T["Teach"] --> R["Practice"]
    T -. "replan on gap" .-> P
    R -. "writes" .-> G[("Knowledge Graph")]
    T -. "writes" .-> G
    G -. "reads" .-> M
```

| Step | Behavior |
| --- | --- |
| **1. Measure** | Identifies where your understanding stops on each prerequisite. Uses your answers, confidence, and reasoning to set the entry point. |
| **2. Plan** | Builds a visible dependency map from your entry point to the goal and updates it whenever your responses reveal a different baseline. |
| **3. Teach** | Advances one concept at a time: predict, review an explanation, and verify. Resolves misconceptions immediately before building further, so the target concept makes complete logical sense. |
| **4. Practice** | Runs separate problem-solving sessions where you must recognize and apply the right concept unprompted. Problems and hints adapt to your reasoning. |

**Think out loud.** Thinking fields let you type or dictate your reasoning, doubts, and reactions. This gives the agent an accurate model of how you think rather than a simple pass/fail score.

**Bring your files.** Attach PDFs, photos, or other files in the desktop app via the paperclip button or drag-and-drop. Files stay in their original location; messages pass the file path and the agent reads them in place.

Agents can also perform background web research, produce visual explanations, annotate your images with arrows and labels (including figures cropped directly from PDFs like lecture slides), and generate interactive demonstrations.

## Knowledge that carries forward

Covered material is stored as propositions and reasoning chains: individual claims connected to the premises that support them. The graph visualizes this structure with links back to source sessions and supports importing existing notes.

Subsequent teaching sessions read from the graph instead of starting over, and practice sessions pull material from it directly. It tracks ideas and their relationships, not ability ratings.

<p align="center">
  <img src="docs/assets/knowledge-graph.png" alt="mLearn knowledge graph" width="900">
</p>

## Sync across devices

Turn on **Settings → Sync** to keep mLearn's learning data in a **private GitHub repository** that you own. There is no mLearn server: sync talks directly to the GitHub REST API from your machine.

- **What syncs.** Chats, the knowledge graph, custom prompts, themes, settings, and plugin data. Your GitHub token is stored locally in `auth.json` and is never synced.
- **When it syncs.** mLearn pulls on startup, pushes after a configurable idle delay (15 minutes by default), and flushes pending changes when you quit. **Sync now** runs it on demand, and a status badge in the sidebar shows whether you are synced, offline, or in conflict.
- **Safe merging.** Changes are merged three-way, with the knowledge graph merged record by record. If both sides diverge on a file, your local copy is backed up to a `sync-conflicts` folder before the remote version is applied.
- **Setup.** Create an empty private repository, generate a fine-grained personal access token with **Contents: Read & write** on that repository only, then enter `owner/repo` and the token in Settings and use **Test connection**.

> [!NOTE]
> Sync sends your learning data, including chat transcripts, to GitHub. Use a private repository and treat the token like any other credential.

## Built-in plugins

Enable these under **Settings → Core plugins**:

| Plugin | What it adds |
| --- | --- |
| **Flashcards** | Generates fact-recall cards from selected graph propositions or uploaded PDF/text files and schedules reviews with FSRS-6. |
| **Coding questions** | A code editor for teaching and practice questions, with agent-written tests that run on submission. Code runs locally and is **not sandboxed**. |
| **Drawing pad** | Draw over a question's reference image and send your working along with your answer. |
| **Session notes** | A Markdown notes tab beside each saved teaching or practice session, with math, tables, and diagrams. |
| **Rich code blocks** | Renders chemical structures (SMILES), music notation (ABC), and technical diagrams (TikZ) from code blocks. |

Community plugins can be installed from **Settings → Community plugins**. To build your own, see [Plugins](#plugins).

## Use it on your phone

Run mLearn on one machine and open it from your phone as an installable web app (PWA) over your [Tailscale](https://tailscale.com/) network, with no port forwarding. Mobile access is PWA-only and requires HTTPS. Setup steps are in [Development → Tailscale](docs/development.md#tailscale-mobile-pwa).

## Get started

Select your models and start a session with what you want to understand.

| Capability | Supported options |
| --- | --- |
| **Provider API keys** | Direct API keys for your chosen model providers |
| **Subscriptions** | Sign in with ChatGPT, GitHub Copilot, or Grok in the desktop app |
| **Claude Code CLI** | Use an installed [Claude Code CLI](docs/claude-code.md) |
| **Antigravity CLI** | Opt in to an installed Google Antigravity CLI via [ACP](docs/antigravity-acp.md) under **Settings → Providers → External CLI** |
| **Custom / local models** | Any [OpenAI-compatible endpoint](docs/custom-providers.md), including local servers |
| **Dictation** | Cloud providers, custom transcription servers, or on-device Parakeet with a downloaded speech model |
| **Web search** *(optional)* | Tavily, Brave, Exa, Firecrawl, hosted Ollama, or DeepSeek Search under **Settings → Providers → Search** |

> [!TIP]
> DeepSeek Search sends queries to DeepSeek and bills your account balance. Configuring a DeepSeek model key alone does not enable search.

Refer to [Getting started](docs/getting-started.md) for model setup, dictation, files, and note imports, and [context, caching, and costs](docs/compaction-accounting.md) for cache preferences. In-app updates are supported on all platforms.

## Your keys, your data

- **Your keys and models.** No mLearn subscription or markup. Billing follows your provider, CLI, subscription, or local setup. The live cost meter estimates known API costs and excludes subscription, CLI, and custom-endpoint charges.
- **Local storage.** Chats, graphs, settings, and API keys are stored locally as plain files you can inspect at any time. GitHub sync is off by default.
- **External services.** Model calls route through your configured providers with the context required for the task; web search and cloud dictation also send external requests. Local storage does not mean offline processing.
- **Inspectable behavior.** System prompts are readable and editable. Source code is published under AGPL-3.0.

## Development

```bash
npm ci
npm run plugins:setup
npm run dev        # http://localhost:3000
npm test           # fixtures and fake providers
```

| Topic | Documentation |
| --- | --- |
| All guides | [Documentation index](docs/README.md) |
| Setup and checks | [Development](docs/development.md) |
| Runtime internals | [Architecture](docs/architecture.md) |
| Shortcuts and theming | [Keyboard shortcuts](docs/keyboard.md) · [Themes](docs/themes.md) |
| Shipping | [Desktop builds and releases](docs/desktop-release.md) |

### Plugins

For trusted local plugins, read the [authoring guide and capability map](docs/plugin-authoring.md), or open **Settings → Community plugins → Download authoring skill** for the guide, examples, and SDK in one ZIP. To publish a release ZIP for automatic Community catalog discovery, see [Get your plugin discovered](docs/plugin-authoring.md#get-your-plugin-discovered).

- [`examples/plugins/`](examples/plugins/): small runnable templates
- [`plugins/`](plugins/): source projects for built-in features
- [Host architecture](docs/plugin-architecture.md): runtime internals

## Support

- **Questions, bug reports, and feature requests:** [GitHub Issues](https://github.com/david-moldovan/mlearn/issues)
- **Security vulnerabilities:** report privately as described in [SECURITY.md](SECURITY.md), not in public issues

## License

mLearn is free and open source under the [AGPL-3.0](LICENSE) license. It is a fork of the upstream project LearnHarness by Amos Blomqvist.

<p align="center"><sub>Structured learning for deep, durable understanding.</sub></p>
