# AGENTS.md — Spuddy

## Product Invariants
- Spuddy is a destination-aware intelligent clipboard utility, not a chatbot or clipboard history manager.
- Capture context only on explicit invocation (`⌘⇧V` / `Ctrl+Shift+V` or Trigger button). Never monitor clipboard in the background.
- Separate inference from side effects: always validate and preview before applying or exporting.
- Never pretend simulated or export-only actions are live native integrations.

## Source Map
- `src/core/contracts.ts`: Shared TypeScript contracts (`Invocation`, `DestinationContext`, `ActionPlan`, `ExecutionResult`, `PipelineState`).
- `src/core/validators.ts`: Formula-injection escaping, TSV/CSV encoding, patch guards, `.ics`/Google Calendar builders, secret redaction, n8n graph validation.
- `src/fixtures/scenarios.ts`: Deterministic fixtures for all 5 scenarios.
- `src/App.tsx`: Browser demo UI, state machine, undo guards, and settings modal.
- `server/index.ts`: Local-only (`127.0.0.1:3001`) Node API for OpenRouter/custom inference, connection tests, and n8n workflow creation.
- `tests/validators.test.ts`: Vitest unit tests for validators and fixtures.

## Commands
- `npm install && npm run dev`: Start local API (`127.0.0.1:3001`) and Vite UI (`127.0.0.1:5173`).
- `npm run typecheck`: Run `tsc --noEmit`.
- `npm test`: Run Vitest unit tests.
- `npm run build`: Typecheck and build production bundle.
