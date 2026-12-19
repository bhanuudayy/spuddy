# Spuddy

> **Copy what you have. Paste what you need.**

Spuddy is a destination-aware intelligent clipboard utility. Copy normally, focus the intended destination, trigger intelligent paste (`⌘⇧V` / `Ctrl+Shift+V` in the browser demo), inspect the proposed action, and apply or export safely.

## Quickstart

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173` — **Demo Mode** launches immediately with all five scenarios and requires **zero API keys**.

## Five-Feature Support Matrix

| Feature | Browser Demo | Live Mode / Export | Native macOS Host |
| :--- | :--- | :--- | :--- |
| 1. Text → Spreadsheet | Interactive grid + TSV/CSV | Copy TSV / Export CSV | Not bundled in MVP |
| 2. Modify Existing Sheet | Patch preview + guarded Undo | Safe cell-patch validation | Not bundled in MVP |
| 3. Calendar Event | Editable preview + `.ics` | `.ics` download + Google Calendar link | Not bundled in MVP |
| 4. Error → Solution | Diagnosis + diff + Undo | Illustrative fix + Copy | Not bundled in MVP |
| 5. NL → n8n Workflow | Node graph + JSON export | `POST /api/v1/workflows` (inactive) | Not bundled in MVP |

## Architecture

```mermaid
flowchart LR
  Input["Clipboard Input + Destination"] --> Caps["Capability Detection"]
  Caps --> Infer["Inference (Demo Fixture or OpenRouter/Custom)"]
  Infer --> Validate["Local Validators & Safety Guards"]
  Validate --> Preview["Action Preview & Approval"]
  Preview --> Execute["Apply / Copy / Export / n8n API"]
```

## Provider & n8n Configuration

- **Demo Mode (default)**: Uses deterministic fixtures in `src/fixtures/scenarios.ts`.
- **Live Mode**: Open **Settings** in the UI or copy `.env.example` to `.env` for `OPENROUTER_API_KEY`, `CUSTOM_LLM_*`, or `N8N_BASE_URL` / `N8N_API_KEY`. Keys in the UI are kept in session memory only (never `localStorage`).

## Testing & Verification

```bash
npm run typecheck
npm test
npm run build
```

## Security & Privacy

- Clipboard content is captured only on explicit invocation (no background monitoring).
- Formula injection (`=`, `+`, `-`, `@` with leading whitespace/control chars) is escaped; negative numbers are preserved.
- Likely secrets are redacted before live inference.
- n8n workflows are always created inactive (`active: false`).
- Local API server binds to `127.0.0.1` only and validates `Origin`.

## License

MIT — see [LICENSE](LICENSE).
