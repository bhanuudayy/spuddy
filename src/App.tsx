import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Play,
  RotateCcw,
  Settings,
  Table2,
  Undo2,
  Workflow,
  X,
} from 'lucide-react';
import { SpuddyLogo } from './components/SpuddyLogo';
import type {
  ActionPlan,
  CapabilityLevel,
  DestinationKind,
  EditorSnapshot,
  ExecutionResult,
  GridSnapshot,
  InferenceMode,
  PipelineState,
} from './core/contracts';
import {
  buildGoogleCalendarUrl,
  buildIcsContent,
  validateN8nWorkflow,
  validateSpreadsheetPatches,
} from './core/validators';
import {
  buildDemoPlan,
  DEMO_SCENARIOS,
  INITIAL_EDITOR_SNAPSHOT,
  INITIAL_SPREADSHEET_GRID,
} from './fixtures/scenarios';

interface LiveSettings {
  mode: InferenceMode;
  openrouterKey: string;
  openrouterModel: string;
  customBaseUrl: string;
  customKey: string;
  customModel: string;
  n8nBaseUrl: string;
  n8nApiKey: string;
}

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [scenarioId, setScenarioId] = useState<string>(DEMO_SCENARIOS[0].id);
  const [destination, setDestination] = useState<DestinationKind>(DEMO_SCENARIOS[0].destination);
  const [sourceText, setSourceText] = useState<string>(DEMO_SCENARIOS[0].sourceText);
  const [grid, setGrid] = useState<GridSnapshot>(() => structuredClone(INITIAL_SPREADSHEET_GRID));
  const [editor, setEditor] = useState<EditorSnapshot>(() => structuredClone(INITIAL_EDITOR_SNAPSHOT));

  const [pipelineState, setPipelineState] = useState<PipelineState>('idle');
  const [plan, setPlan] = useState<ActionPlan | null>(null);
  const [result, setResult] = useState<ExecutionResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [undoGridStack, setUndoGridStack] = useState<{ snapshot: GridSnapshot; appliedVersion: number } | null>(null);
  const [undoEditorStack, setUndoEditorStack] = useState<{ snapshot: EditorSnapshot; appliedVersion: number } | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState<LiveSettings>({
    mode: 'demo',
    openrouterKey: '',
    openrouterModel: 'openai/gpt-4o-mini',
    customBaseUrl: '',
    customKey: '',
    customModel: '',
    n8nBaseUrl: '',
    n8nApiKey: '',
  });
  const [connTestMsg, setConnTestMsg] = useState<string | null>(null);

  const activeInvocationRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);

  const getCapabilities = useCallback(
    (dest: DestinationKind): CapabilityLevel[] => {
      if (dest === 'n8n' && settings.n8nBaseUrl && settings.n8nApiKey) {
        return ['api_configured', 'copy_export_only'];
      }
      if (dest === 'spreadsheet_modify' || dest === 'editor_error') {
        return ['demo_simulation', 'copy_export_only'];
      }
      return ['copy_export_only', 'demo_simulation'];
    },
    [settings.n8nApiKey, settings.n8nBaseUrl]
  );

  const selectScenario = (id: string) => {
    const sc = DEMO_SCENARIOS.find((s) => s.id === id);
    if (!sc) return;
    activeInvocationRef.current += 1;
    abortRef.current?.abort();
    setScenarioId(sc.id);
    setDestination(sc.destination);
    setSourceText(sc.sourceText);
    if (sc.initialGrid) setGrid(structuredClone(sc.initialGrid));
    if (sc.initialEditor) setEditor(structuredClone(sc.initialEditor));
    setPlan(null);
    setResult(null);
    setErrorMsg(null);
    setPipelineState('idle');
  };

  const cancelAction = useCallback(() => {
    activeInvocationRef.current += 1;
    abortRef.current?.abort();
    setPipelineState('cancelled');
    setResult({ status: 'cancelled', details: 'Action cancelled by user.' });
  }, []);

  const triggerIntelligentPaste = useCallback(async () => {
    const invId = ++activeInvocationRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMsg(null);
    setResult(null);
    setPlan(null);
    setPipelineState('thinking');

    if (destination === 'generic') {
      setPlan({
        kind: 'generic_options',
        summary: 'Destination is generic/ambiguous. Choose an explicit action.',
        warnings: ['Spuddy never guesses silently on ambiguous destinations.'],
        payload: {
          message: 'Select a specific destination above to preview and apply an action:',
          suggestedDestinations: ['spreadsheet_new', 'calendar', 'editor_error', 'n8n'],
        },
      });
      setPipelineState('preview');
      return;
    }

    if (settings.mode === 'demo') {
      const demoPlan = buildDemoPlan(destination, sourceText, grid, editor);
      if (invId !== activeInvocationRef.current) return;
      if (!demoPlan) {
        setPipelineState('failed');
        setErrorMsg(
          'Demo mode only includes deterministic fixtures for the 5 sample scenarios. Switch to Live Mode in Settings for arbitrary input.'
        );
        return;
      }
      setPlan(demoPlan);
      setPipelineState('preview');
      return;
    }

    try {
      const res = await fetch('/api/infer', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: settings.mode,
          apiKey: settings.mode === 'openrouter' ? settings.openrouterKey : settings.customKey,
          baseUrl: settings.mode === 'custom' ? settings.customBaseUrl : undefined,
          model: settings.mode === 'openrouter' ? settings.openrouterModel : settings.customModel,
          destination,
          sourceText,
          contextSummary:
            destination === 'spreadsheet_modify'
              ? JSON.stringify({ headers: grid.headers, rows: grid.rows })
              : destination === 'editor_error'
              ? editor.code
              : undefined,
        }),
      });
      if (invId !== activeInvocationRef.current) return;
      const data = await res.json();
      if (!res.ok) {
        setPipelineState('failed');
        setErrorMsg(data.error || `Inference failed (HTTP ${res.status})`);
        return;
      }
      setPlan(data.plan);
      setPipelineState('preview');
    } catch (err) {
      if (invId !== activeInvocationRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      setPipelineState('failed');
      setErrorMsg(err instanceof Error ? err.message : 'Inference request failed.');
    }
  }, [destination, editor, grid, settings, sourceText]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        triggerIntelligentPaste();
      } else if (e.key === 'Escape' && (pipelineState === 'thinking' || pipelineState === 'preview')) {
        e.preventDefault();
        cancelAction();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelAction, pipelineState, triggerIntelligentPaste]);

  const copyToClipboard = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    setPipelineState('completed');
    setResult({ status: 'copied', details: `Copied ${label} to clipboard.` });
  };

  const applySpreadsheetPatch = () => {
    if (!plan || plan.kind !== 'spreadsheet_patch') return;
    const check = validateSpreadsheetPatches(grid, plan.payload.expectedVersion, plan.payload.patches);
    if (!check.valid) {
      setPipelineState('failed');
      setErrorMsg(check.errors.join(' '));
      return;
    }
    const prevSnapshot = structuredClone(grid);
    const nextVersion = grid.version + 1;
    setGrid({
      ...grid,
      version: nextVersion,
      rows: structuredClone(plan.payload.previewRows),
    });
    setUndoGridStack({ snapshot: prevSnapshot, appliedVersion: nextVersion });
    setPipelineState('completed');
    setResult({
      status: 'applied',
      details: `Applied ${plan.payload.patches.length} cell patches to demo grid (v${nextVersion}).`,
      undoToken: `grid-v${nextVersion}`,
    });
  };

  const undoSpreadsheetPatch = () => {
    if (!undoGridStack) return;
    if (grid.version !== undoGridStack.appliedVersion) {
      setErrorMsg('Cannot undo: grid was modified after the patch was applied.');
      return;
    }
    setGrid(undoGridStack.snapshot);
    setUndoGridStack(null);
    setResult({ status: 'applied', details: 'Reverted grid to previous snapshot.' });
  };

  const applyEditorFix = () => {
    if (!plan || plan.kind !== 'error_solution') return;
    if (plan.payload.expectedVersion && editor.version !== plan.payload.expectedVersion) {
      setPipelineState('failed');
      setErrorMsg('Stale editor snapshot: file was modified since preview.');
      return;
    }
    const prev = structuredClone(editor);
    const nextVersion = editor.version + 1;
    setEditor({ ...editor, version: nextVersion, code: plan.payload.suggestedCode });
    setUndoEditorStack({ snapshot: prev, appliedVersion: nextVersion });
    setPipelineState('completed');
    setResult({
      status: 'applied',
      details: `Applied illustrative fix to ${editor.fileName} (v${nextVersion}).`,
      undoToken: `editor-v${nextVersion}`,
    });
  };

  const undoEditorFix = () => {
    if (!undoEditorStack) return;
    if (editor.version !== undoEditorStack.appliedVersion) {
      setErrorMsg('Cannot undo: editor was modified after fix was applied.');
      return;
    }
    setEditor(undoEditorStack.snapshot);
    setUndoEditorStack(null);
    setResult({ status: 'applied', details: 'Reverted editor pane to previous code.' });
  };

  const createN8nWorkflow = async () => {
    if (!plan || plan.kind !== 'n8n_workflow') return;
    const validation = validateN8nWorkflow(plan.payload);
    if (!validation.valid) {
      setPipelineState('failed');
      setErrorMsg(validation.errors.join(' '));
      return;
    }
    setPipelineState('executing');
    try {
      const res = await fetch('/api/n8n/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: settings.n8nBaseUrl || undefined,
          apiKey: settings.n8nApiKey || undefined,
          workflow: {
            name: plan.payload.name,
            nodes: plan.payload.nodes,
            connections: plan.payload.connections,
            settings: plan.payload.settings,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPipelineState('failed');
        setErrorMsg(data.error || 'n8n API creation failed. Use JSON export fallback.');
        return;
      }
      setPipelineState('completed');
      setResult({
        status: 'created',
        details: `Created inactive workflow "${data.name || plan.payload.name}" (ID: ${data.id}).`,
        artifact: data.url
          ? { label: 'Open in n8n', mimeType: 'text/plain', content: data.url, externalUrl: data.url }
          : undefined,
      });
    } catch (err) {
      setPipelineState('failed');
      setErrorMsg(err instanceof Error ? err.message : 'n8n API request failed.');
    }
  };

  const testConnection = async (target: 'openrouter' | 'custom' | 'n8n') => {
    setConnTestMsg('Testing connection...');
    try {
      const res = await fetch('/api/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          apiKey:
            target === 'openrouter'
              ? settings.openrouterKey
              : target === 'custom'
              ? settings.customKey
              : settings.n8nApiKey,
          baseUrl:
            target === 'custom'
              ? settings.customBaseUrl
              : target === 'n8n'
              ? settings.n8nBaseUrl
              : undefined,
        }),
      });
      const data = await res.json();
      setConnTestMsg(data.ok ? `${target} connection verified.` : `${target} failed: ${data.error || data.status}`);
    } catch (err) {
      setConnTestMsg(err instanceof Error ? err.message : 'Connection test failed.');
    }
  };

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', padding: '20px 24px 48px' }}>
      {/* Header */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          paddingBottom: 16,
          borderBottom: '1px solid var(--border)',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <SpuddyLogo size={32} />
          <div>
            <div style={{ fontWeight: 600, fontSize: 17, letterSpacing: '-0.01em' }}>Spuddy</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Copy what you have. Paste what you need.
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 500,
              padding: '4px 10px',
              borderRadius: 999,
              background: settings.mode === 'demo' ? 'var(--surface-muted)' : 'var(--ok-bg)',
              color: settings.mode === 'demo' ? 'var(--text)' : 'var(--ok)',
              border: '1px solid var(--border)',
            }}
          >
            {settings.mode === 'demo' ? 'Demo Mode (Offline Fixtures)' : `Live: ${settings.mode}`}
          </span>
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
              background: 'var(--surface)',
              fontSize: 13,
            }}
          >
            <Settings size={14} /> Settings
          </button>
        </div>
      </header>

      {/* Scenario Switcher */}
      <nav
        aria-label="Demo scenarios"
        style={{
          display: 'flex',
          gap: 8,
          padding: '14px 0',
          overflowX: 'auto',
          borderBottom: '1px solid var(--border)',
        }}
      >
        {DEMO_SCENARIOS.map((sc) => {
          const active = sc.id === scenarioId;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => selectScenario(sc.id)}
              style={{
                padding: '7px 12px',
                borderRadius: 8,
                border: active ? '1px solid var(--accent)' : '1px solid var(--border)',
                background: active ? 'var(--accent)' : 'var(--surface)',
                color: active ? 'var(--accent-fg)' : 'var(--text)',
                fontSize: 13,
                fontWeight: active ? 500 : 400,
                whiteSpace: 'nowrap',
              }}
            >
              {sc.label}
            </button>
          );
        })}
      </nav>

      {/* Main Split Workspace */}
      <main
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
          gap: 20,
          marginTop: 20,
        }}
      >
        {/* Left Pane: Input & Destination Context */}
        <section
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <label htmlFor="dest-select" style={{ fontSize: 13, fontWeight: 600 }}>
              Destination Context
            </label>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {getCapabilities(destination).map((cap) => (
                <span
                  key={cap}
                  style={{
                    fontSize: 11,
                    padding: '2px 7px',
                    borderRadius: 6,
                    background: 'var(--surface-muted)',
                    color: 'var(--text-muted)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {cap}
                </span>
              ))}
            </div>
          </div>

          <select
            id="dest-select"
            value={destination}
            onChange={(e) => {
              setDestination(e.target.value as DestinationKind);
              setPlan(null);
              setResult(null);
              setPipelineState('idle');
            }}
            style={{
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
              background: 'var(--surface)',
              fontSize: 13,
            }}
          >
            <option value="spreadsheet_new">Spreadsheet — New Structured Rows</option>
            <option value="spreadsheet_modify">Spreadsheet — Modify Existing Range</option>
            <option value="calendar">Calendar — Apple / Google / .ics</option>
            <option value="editor_error">Code Editor — Error to Solution</option>
            <option value="n8n">n8n — Workflow Editor</option>
            <option value="generic">Generic / Ambiguous Destination</option>
          </select>

          <div>
            <label htmlFor="clipboard-input" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              Clipboard Input
            </label>
            <textarea
              id="clipboard-input"
              rows={5}
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              className="mono"
              style={{
                width: '100%',
                padding: 10,
                borderRadius: 8,
                border: '1px solid var(--border-strong)',
                fontSize: 12.5,
                resize: 'vertical',
              }}
            />
          </div>

          {/* Context-specific editable pane */}
          {destination === 'spreadsheet_modify' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  Target Grid ({grid.sheetId} · v{grid.version})
                </span>
                {undoGridStack && (
                  <button
                    type="button"
                    onClick={undoSpreadsheetPatch}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 12,
                      padding: '3px 8px',
                      borderRadius: 6,
                      border: '1px solid var(--border-strong)',
                      background: 'var(--surface)',
                    }}
                  >
                    <Undo2 size={12} /> Undo
                  </button>
                )}
              </div>
              <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: 'var(--surface-muted)' }}>
                      {grid.headers.map((h) => (
                        <th key={h} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--border)' }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {grid.rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td
                            key={ci}
                            style={{
                              padding: '6px 8px',
                              borderBottom: '1px solid var(--border)',
                              color: cell.formula ? 'var(--text-muted)' : 'var(--text)',
                            }}
                            title={cell.formula ? `Formula: ${cell.formula}` : undefined}
                          >
                            {cell.value}
                            {cell.formula && <span style={{ fontSize: 10, marginLeft: 4 }}>fx</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {destination === 'editor_error' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  Editor Pane ({editor.fileName} · v{editor.version})
                </span>
                {undoEditorStack && (
                  <button
                    type="button"
                    onClick={undoEditorFix}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 12,
                      padding: '3px 8px',
                      borderRadius: 6,
                      border: '1px solid var(--border-strong)',
                      background: 'var(--surface)',
                    }}
                  >
                    <Undo2 size={12} /> Undo
                  </button>
                )}
              </div>
              <textarea
                rows={7}
                value={editor.code}
                onChange={(e) => setEditor({ ...editor, version: editor.version + 1, code: e.target.value })}
                className="mono"
                style={{
                  width: '100%',
                  padding: 10,
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                  background: 'var(--surface-muted)',
                  fontSize: 12,
                }}
              />
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 'auto' }}>
            <button
              type="button"
              onClick={triggerIntelligentPaste}
              disabled={pipelineState === 'thinking' || pipelineState === 'executing'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '9px 14px',
                borderRadius: 8,
                border: 'none',
                background: 'var(--accent)',
                color: 'var(--accent-fg)',
                fontSize: 13,
                fontWeight: 500,
              }}
            >
              <Play size={14} /> Trigger Paste (⌘⇧V)
            </button>
            {(pipelineState === 'thinking' || pipelineState === 'preview') && (
              <button
                type="button"
                onClick={cancelAction}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: '1px solid var(--border-strong)',
                  background: 'var(--surface)',
                  fontSize: 13,
                }}
              >
                <X size={14} /> Cancel (Esc)
              </button>
            )}
            <button
              type="button"
              onClick={() => selectScenario(scenarioId)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '9px 12px',
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: 'var(--surface)',
                fontSize: 13,
                color: 'var(--text-muted)',
              }}
            >
              <RotateCcw size={14} /> Reset
            </button>
          </div>
        </section>

        {/* Right Pane: Action Preview & Execution */}
        <section
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Action Preview & Output</span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 500,
                padding: '2px 8px',
                borderRadius: 999,
                background: 'var(--surface-muted)',
                border: '1px solid var(--border)',
              }}
            >
              state: {pipelineState}
            </span>
          </div>

          {errorMsg && (
            <div
              role="alert"
              style={{
                padding: 12,
                borderRadius: 8,
                background: 'var(--danger-bg)',
                color: 'var(--danger)',
                fontSize: 13,
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          {result && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                background: result.status === 'failed' ? 'var(--danger-bg)' : 'var(--ok-bg)',
                color: result.status === 'failed' ? 'var(--danger)' : 'var(--ok)',
                fontSize: 13,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <span>
                <strong>{result.status}:</strong> {result.details}
              </span>
              {result.artifact?.externalUrl && (
                <a
                  href={result.artifact.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 500 }}
                >
                  Open <ExternalLink size={13} />
                </a>
              )}
            </div>
          )}

          {!plan && !errorMsg && (
            <div style={{ color: 'var(--text-muted)', fontSize: 13, padding: '32px 0', textAlign: 'center' }}>
              Press <strong>Trigger Paste (⌘⇧V)</strong> to inspect the proposed action before any side effect.
            </div>
          )}

          {plan && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{plan.summary}</div>

              {plan.warnings.length > 0 && (
                <div
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    background: 'var(--warn-bg)',
                    color: 'var(--warn)',
                    fontSize: 12,
                  }}
                >
                  {plan.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {/* 1. Spreadsheet Rows */}
              {plan.kind === 'spreadsheet_rows' && (
                <>
                  <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                      <thead>
                        <tr style={{ background: 'var(--surface-muted)' }}>
                          {plan.payload.headers.map((h) => (
                            <th key={h} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--border)' }}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {plan.payload.rows.map((row, ri) => (
                          <tr key={ri}>
                            {row.map((cell, ci) => (
                              <td key={ci} style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)' }}>
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(plan.payload.tsv, 'TSV')}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent)',
                        color: 'var(--accent-fg)',
                        fontSize: 12.5,
                      }}
                    >
                      <Copy size={13} /> Copy TSV
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadFile('spuddy-export.csv', plan.payload.csv, 'text/csv');
                        setPipelineState('completed');
                        setResult({ status: 'exported', details: 'Downloaded spuddy-export.csv.' });
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-strong)',
                        background: 'var(--surface)',
                        fontSize: 12.5,
                      }}
                    >
                      <Download size={13} /> Export CSV
                    </button>
                  </div>
                </>
              )}

              {/* 2. Spreadsheet Patch */}
              {plan.kind === 'spreadsheet_patch' && (
                <>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {plan.payload.patches.map((p, i) => (
                      <div
                        key={i}
                        style={{
                          padding: '7px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border)',
                          fontSize: 12,
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <span>
                          <strong>
                            Row {p.rowIndex + 1} · {p.columnName}
                          </strong>{' '}
                          ({p.reason})
                        </span>
                        <span className="mono">
                          {p.expectedOldValue} → <strong>{p.newValue}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      onClick={applySpreadsheetPatch}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent)',
                        color: 'var(--accent-fg)',
                        fontSize: 12.5,
                      }}
                    >
                      <Table2 size={13} /> Apply Patch to Grid
                    </button>
                  </div>
                </>
              )}

              {/* 3. Calendar Event */}
              {plan.kind === 'calendar_event' && (
                <>
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      border: '1px solid var(--border)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                      <Calendar size={14} /> {plan.payload.title}
                    </div>
                    <div>
                      <strong>Start:</strong> {new Date(plan.payload.startIso).toLocaleString()} ({plan.payload.timezone})
                    </div>
                    <div>
                      <strong>End:</strong> {new Date(plan.payload.endIso).toLocaleString()}
                    </div>
                    {plan.payload.location && (
                      <div>
                        <strong>Location:</strong> {plan.payload.location}
                      </div>
                    )}
                    {plan.payload.notes && (
                      <div>
                        <strong>Notes:</strong> {plan.payload.notes}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => {
                        const ics = buildIcsContent(plan.payload);
                        downloadFile('spuddy-event.ics', ics, 'text/calendar');
                        setPipelineState('completed');
                        setResult({ status: 'exported', details: 'Downloaded spuddy-event.ics.' });
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent)',
                        color: 'var(--accent-fg)',
                        fontSize: 12.5,
                      }}
                    >
                      <Download size={13} /> Download .ics
                    </button>
                    <a
                      href={buildGoogleCalendarUrl(plan.payload)}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-strong)',
                        background: 'var(--surface)',
                        color: 'var(--text)',
                        textDecoration: 'none',
                        fontSize: 12.5,
                      }}
                    >
                      <ExternalLink size={13} /> Google Calendar
                    </a>
                  </div>
                </>
              )}

              {/* 4. Error Solution */}
              {plan.kind === 'error_solution' && (
                <>
                  <div style={{ fontSize: 12.5 }}>
                    <strong>Diagnosis:</strong> {plan.payload.diagnosis}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    <strong>Uncertainty:</strong> {plan.payload.uncertainty}
                  </div>
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      padding: 10,
                      borderRadius: 8,
                      background: 'var(--surface-muted)',
                      border: '1px solid var(--border)',
                      fontSize: 11.5,
                      overflowX: 'auto',
                    }}
                  >
                    {plan.payload.suggestedCode}
                  </pre>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={applyEditorFix}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent)',
                        color: 'var(--accent-fg)',
                        fontSize: 12.5,
                      }}
                    >
                      <Code2 size={13} /> Apply to Editor Pane
                    </button>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(plan.payload.suggestedCode, 'suggested fix')}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-strong)',
                        background: 'var(--surface)',
                        fontSize: 12.5,
                      }}
                    >
                      <Copy size={13} /> Copy Fix
                    </button>
                  </div>
                </>
              )}

              {/* 5. n8n Workflow */}
              {plan.kind === 'n8n_workflow' && (
                <>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    {plan.payload.nodes.map((node, idx) => (
                      <div key={node.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div
                          style={{
                            padding: '6px 10px',
                            borderRadius: 8,
                            border: '1px solid var(--border-strong)',
                            background: 'var(--surface-muted)',
                            fontSize: 12,
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>{node.name}</div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{node.type}</div>
                        </div>
                        {idx < plan.payload.nodes.length - 1 && <span style={{ color: 'var(--text-muted)' }}>→</span>}
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => {
                        downloadFile('spuddy-workflow.json', plan.payload.workflowJson, 'application/json');
                        setPipelineState('completed');
                        setResult({ status: 'exported', details: 'Downloaded spuddy-workflow.json (inactive).' });
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent)',
                        color: 'var(--accent-fg)',
                        fontSize: 12.5,
                      }}
                    >
                      <Download size={13} /> Export JSON
                    </button>
                    <button
                      type="button"
                      onClick={createN8nWorkflow}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-strong)',
                        background: 'var(--surface)',
                        fontSize: 12.5,
                      }}
                    >
                      <Workflow size={13} /> Create Inactive in n8n
                    </button>
                  </div>
                </>
              )}

              {/* 6. Generic Options */}
              {plan.kind === 'generic_options' && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {plan.payload.suggestedDestinations.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setDestination(d);
                        setPlan(null);
                        setPipelineState('idle');
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-strong)',
                        background: 'var(--surface)',
                        fontSize: 12.5,
                      }}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {/* Settings Modal */}
      {showSettings && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Spuddy Settings"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(17, 24, 39, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 50,
          }}
        >
          <div
            style={{
              background: 'var(--surface)',
              borderRadius: 'var(--radius)',
              border: '1px solid var(--border)',
              width: '100%',
              maxWidth: 480,
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Provider & n8n Settings</h2>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                style={{ border: 'none', background: 'transparent', padding: 4 }}
              >
                <X size={16} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
              Keys are kept in session memory only (never persisted to localStorage).
            </p>

            <label style={{ fontSize: 12.5, fontWeight: 600 }}>
              Inference Mode
              <select
                value={settings.mode}
                onChange={(e) => setSettings({ ...settings, mode: e.target.value as InferenceMode })}
                style={{ width: '100%', marginTop: 4, padding: 7, borderRadius: 6, border: '1px solid var(--border-strong)' }}
              >
                <option value="demo">Demo (Offline Fixtures)</option>
                <option value="openrouter">OpenRouter (Live)</option>
                <option value="custom">Custom OpenAI-Compatible (Live)</option>
              </select>
            </label>

            {settings.mode === 'openrouter' && (
              <>
                <input
                  type="password"
                  placeholder="OpenRouter API Key (or set OPENROUTER_API_KEY in .env)"
                  value={settings.openrouterKey}
                  onChange={(e) => setSettings({ ...settings, openrouterKey: e.target.value })}
                  style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
                />
                <input
                  type="text"
                  placeholder="Model (e.g. openai/gpt-4o-mini)"
                  value={settings.openrouterModel}
                  onChange={(e) => setSettings({ ...settings, openrouterModel: e.target.value })}
                  style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
                />
                <button
                  type="button"
                  onClick={() => testConnection('openrouter')}
                  style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border-strong)', background: 'var(--surface)', fontSize: 12 }}
                >
                  Test OpenRouter Connection
                </button>
              </>
            )}

            {settings.mode === 'custom' && (
              <>
                <input
                  type="text"
                  placeholder="Base URL (e.g. https://api.openai.com/v1)"
                  value={settings.customBaseUrl}
                  onChange={(e) => setSettings({ ...settings, customBaseUrl: e.target.value })}
                  style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
                />
                <input
                  type="password"
                  placeholder="API Key"
                  value={settings.customKey}
                  onChange={(e) => setSettings({ ...settings, customKey: e.target.value })}
                  style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
                />
                <input
                  type="text"
                  placeholder="Model ID"
                  value={settings.customModel}
                  onChange={(e) => setSettings({ ...settings, customModel: e.target.value })}
                  style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
                />
                <button
                  type="button"
                  onClick={() => testConnection('custom')}
                  style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border-strong)', background: 'var(--surface)', fontSize: 12 }}
                >
                  Test Custom Connection
                </button>
              </>
            )}

            <hr style={{ border: 0, borderTop: '1px solid var(--border)', width: '100%' }} />
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>n8n Instance (Optional)</div>
            <input
              type="text"
              placeholder="n8n Base URL (e.g. http://127.0.0.1:5678)"
              value={settings.n8nBaseUrl}
              onChange={(e) => setSettings({ ...settings, n8nBaseUrl: e.target.value })}
              style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
            />
            <input
              type="password"
              placeholder="n8n API Key (or set N8N_API_KEY in .env)"
              value={settings.n8nApiKey}
              onChange={(e) => setSettings({ ...settings, n8nApiKey: e.target.value })}
              style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
            />
            <button
              type="button"
              onClick={() => testConnection('n8n')}
              style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border-strong)', background: 'var(--surface)', fontSize: 12 }}
            >
              Test n8n Connection
            </button>

            {connTestMsg && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{connTestMsg}</div>}

            <button
              type="button"
              onClick={() => setShowSettings(false)}
              style={{
                marginTop: 4,
                padding: '8px 12px',
                borderRadius: 8,
                border: 'none',
                background: 'var(--accent)',
                color: 'var(--accent-fg)',
                fontSize: 13,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <Check size={14} /> Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
