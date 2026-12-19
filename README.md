# Spuddy

> **Copy what you have. Paste what you need.**

Spuddy is a destination-aware intelligent clipboard utility. Copy normally, focus the intended destination, trigger intelligent paste (`⌘⇧V` / `Ctrl+Shift+V` in the browser demo), inspect the proposed action, and apply or export safely.

## Visual Demonstrations

### Modify Existing Spreadsheet (Before → After Diff & Formula Preservation)
![Spuddy Spreadsheet Patch Demo](docs/screenshots/spreadsheet-modify.png)

### Natural Language → n8n Workflow (Connected Node Graph & API/JSON Export)
![Spuddy n8n Workflow Demo](docs/screenshots/n8n-workflow.png)

### Calendar Event Extraction (.ics Export & Google Calendar Link)
![Spuddy Calendar Event Demo](docs/screenshots/calendar-event.png)

## Quickstart (2-Minute Setup)

```bash
git clone https://github.com/bhanuudayy/spuddy.git
cd spuddy
npm install
npm run dev
```

Open `http://127.0.0.1:5173` — **Demo Mode** launches immediately with one-click realistic examples for all five capabilities and requires **zero API keys**. Press `⌘⇧V` (macOS) or `Ctrl+Shift+V` (Windows/Linux) to trigger simulated intelligent paste, or `Esc` to cancel.

## Five-Feature Support Matrix

| Feature | Browser Demo (Zero Credentials) | Live Mode / Export | Native macOS Host |
| :--- | :--- | :--- | :--- |
| 1. Text → Spreadsheet | Interactive grid + calculated total | Copy TSV / Export CSV (formula-injection safe) | Not bundled in MVP |
| 2. Modify Existing Sheet | Before → After cell diff + guarded Undo | Safe cell-patch validation + formula preservation | Not bundled in MVP |
| 3. Calendar Event | Editable preview + `.ics` download | RFC 5545 `.ics` + Google Calendar prefilled link | Not bundled in MVP |
| 4. Error → Solution | Diagnosis + code diff + guarded Undo | Illustrative fix + Copy (secret-redacted prompts) | Not bundled in MVP |
| 5. NL → n8n Workflow | Visually connected node graph + JSON export | `POST /api/v1/workflows` (`active: false` enforced) | Not bundled in MVP |

## Architecture

```mermaid
flowchart LR
  Input["Clipboard Input + Destination"] --> Caps["Capability Detection"]
  Caps --> Infer["Inference (Demo Fixture or OpenRouter/Custom)"]
  Infer --> Validate["Local Validators & Safety Guards"]
  Validate --> Preview["Action Preview & Approval"]
  Preview --> Execute["Apply / Copy / Export / n8n API"]
```

- **Frontend (`src/`)**: React + TypeScript + Vite split workspace with scenario switcher, simulated `⌘⇧V` paste trigger, before/after diff grids, connected n8n node canvas, and session-only settings modal.
- **Core (`src/core/`)**: Shared discriminated-union contracts (`ActionPlan`, `ExecutionResult`, `PipelineState`) and local safety validators (`validators.ts`).
- **Local API (`server/index.ts`)**: `127.0.0.1:3001` Node server handling `.env` loading, OpenRouter/OpenAI-compatible inference, connection tests, and n8n workflow creation.

## Live Integrations & Verification Status

- **OpenRouter (`openrouter/free`)**: Verified against `POST /api/test-connection` (`HTTP 200`) using `.env` (`OPENROUTER_API_KEY`).
- **Custom OpenAI-Compatible & n8n API**: Implemented in `server/index.ts`; n8n live creation was not executed against a live n8n instance in this environment (JSON export fallback works offline).

## Testing & Build

```bash
npm run typecheck
npm test
npm run build
```

## Security & Privacy

- Clipboard content is captured only on explicit invocation (no background monitoring).
- Spreadsheet formula injection (`=`, `+`, `-`, `@` with leading whitespace/control chars) is escaped; negative numbers are preserved.
- Likely secrets are redacted before live inference.
- n8n workflows are always created inactive (`active: false`).
- Local API server binds to `127.0.0.1` only, validates `Origin`, and never stores keys in `localStorage`.

## License

MIT — see [LICENSE](LICENSE).
