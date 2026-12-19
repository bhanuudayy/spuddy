import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  Code2,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  Globe,
  MessageSquare,
  Play,
  RotateCcw,
  Settings,
  Sparkles,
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

function formatNum(val: string | number): string {
  return typeof val === 'number' ? val.toLocaleString('en-IN') : String(val);
}

function getN8nNodeMeta(type: string, params: Record<string, unknown>) {
  if (type.includes('scheduleTrigger')) {
    return { badge: 'Trigger · Schedule', detail: 'Cron: 0 9 * * *', Icon: Clock };
  }
  if (type.includes('httpRequest')) {
    return {
      badge: 'HTTP Request',
      detail: `${String(params.method || 'GET')} ${String(params.url || '')}`,
      Icon: Globe,
    };
  }
  if (type.includes('.if')) {
    return { badge: 'Condition · IF', detail: 'qualified === true', Icon: GitBranch };
  }
  if (type.includes('slack')) {
    return { badge: 'Slack', detail: `Channel: ${String(params.channel || '#leads')}`, Icon: MessageSquare };
  }
  return { badge: type.replace('n8n-nodes-base.', ''), detail: 'Configured node', Icon: Workflow };
}

export default function App() {
  const initialScenario = (() => {
    const param = new URLSearchParams(window.location.search).get('scenario');
    return DEMO_SCENARIOS.find((s) => s.id === param) ?? DEMO_SCENARIOS[0];
  })();

  const [scenarioId, setScenarioId] = useState<string>(initialScenario.id);
  const [destination, setDestination] = useState<DestinationKind>(initialScenario.destination);
  const [sourceText, setSourceText] = useState<string>(initialScenario.sourceText);
  const [grid, setGrid] = useState<GridSnapshot>(() => structuredClone(INITIAL_SPREADSHEET_GRID));
  const [editor, setEditor] = useState<EditorSnapshot>(() => structuredClone(INITIAL_EDITOR_SNAPSHOT));

  const [pipelineState, setPipelineState] = useState<PipelineState>('idle');
  const [plan, setPlan] = useState<ActionPlan | null>(null);
  const [result, setResult] = useState<ExecutionResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pasteTriggerLabel, setPasteTriggerLabel] = useState<string | null>(null);

  const [undoGridStack, setUndoGridStack] = useState<{ snapshot: GridSnapshot; appliedVersion: number } | null>(null);
  const [undoEditorStack, setUndoEditorStack] = useState<{ snapshot: EditorSnapshot; appliedVersion: number } | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState<LiveSettings>({
    mode: 'demo',
    openrouterKey: '',
    openrouterModel: 'openrouter/free',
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

  const runIntelligentPaste = useCallback(
    async (
      targetDest: DestinationKind,
      targetText: string,
      targetGrid: GridSnapshot,
      targetEditor: EditorSnapshot,
      viaLabel: string
    ) => {
      const invId = ++activeInvocationRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setErrorMsg(null);
      setResult(null);
      setPlan(null);
      setPasteTriggerLabel(viaLabel);
      setPipelineState('thinking');

      if (targetDest === 'generic') {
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
        const demoPlan = buildDemoPlan(targetDest, targetText, targetGrid, targetEditor);
        if (invId !== activeInvocationRef.current) return;
        if (!demoPlan) {
          setPipelineState('failed');
          setErrorMsg(
            'Demo mode includes deterministic fixtures for the 5 sample scenarios. Switch to Live Mode in Settings for arbitrary input, or click Reset Demo.'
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
            destination: targetDest,
            sourceText: targetText,
            contextSummary:
              targetDest === 'spreadsheet_modify'
                ? JSON.stringify({ headers: targetGrid.headers, rows: targetGrid.rows })
                : targetDest === 'editor_error'
                ? targetEditor.code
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
    },
    [settings]
  );

  const selectScenario = useCallback(
    (id: string, autoRun = true) => {
      const sc = DEMO_SCENARIOS.find((s) => s.id === id);
      if (!sc) return;
      const freshGrid = sc.initialGrid ? structuredClone(sc.initialGrid) : structuredClone(INITIAL_SPREADSHEET_GRID);
      const freshEditor = sc.initialEditor ? structuredClone(sc.initialEditor) : structuredClone(INITIAL_EDITOR_SNAPSHOT);
      setScenarioId(sc.id);
      setDestination(sc.destination);
      setSourceText(sc.sourceText);
      setGrid(freshGrid);
      setEditor(freshEditor);
      setUndoGridStack(null);
      setUndoEditorStack(null);
      if (autoRun) {
        void runIntelligentPaste(sc.destination, sc.sourceText, freshGrid, freshEditor, 'One-Click Demo · Simulated ⌘⇧V');
      } else {
        activeInvocationRef.current += 1;
        abortRef.current?.abort();
        setPlan(null);
        setResult(null);
        setErrorMsg(null);
        setPasteTriggerLabel(null);
        setPipelineState('idle');
      }
    },
    [runIntelligentPaste]
  );

  const resetAllDemo = () => {
    selectScenario(DEMO_SCENARIOS[0].id, true);
  };

  const cancelAction = useCallback(() => {
    activeInvocationRef.current += 1;
    abortRef.current?.abort();
    setPipelineState('cancelled');
    setResult({ status: 'cancelled', details: 'Action cancelled by user.' });
  }, []);

  // Auto-run initial scenario on mount so first load immediately showcases Spuddy
  useEffect(() => {
    void runIntelligentPaste(
      initialScenario.destination,
      initialScenario.sourceText,
      INITIAL_SPREADSHEET_GRID,
      INITIAL_EDITOR_SNAPSHOT,
      'Demo Ready · Simulated ⌘⇧V'
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        void runIntelligentPaste(destination, sourceText, grid, editor, 'Simulated Intelligent Paste (⌘⇧V)');
      } else if (e.key === 'Escape' && (pipelineState === 'thinking' || pipelineState === 'preview')) {
        e.preventDefault();
        cancelAction();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelAction, destination, editor, grid, pipelineState, runIntelligentPaste, sourceText]);

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setPipelineState('completed');
      setResult({ status: 'copied', details: `Copied ${label} to clipboard.` });
    } catch {
      setPipelineState('failed');
      setErrorMsg('Clipboard write permission denied by browser. Use Export instead.');
    }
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
    <div style={{ maxWidth: 1200, margin: '0 auto', padding: '20px 24px 48px' }}>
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
          <SpuddyLogo size={34} />
          <div>
            <div style={{ fontWeight: 600, fontSize: 17, letterSpacing: '-0.02em' }}>Spuddy</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Copy what you have. Paste what you need.
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
            {settings.mode === 'demo' ? 'Demo Mode (Zero Credentials)' : `Live: ${settings.mode}`}
          </span>
          <button
            type="button"
            onClick={resetAllDemo}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 11px',
              borderRadius: 8,
              border: '1px solid var(--border)',
              background: 'var(--surface)',
              fontSize: 13,
              color: 'var(--text-muted)',
            }}
          >
            <RotateCcw size={13} /> Reset Demo
          </button>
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
              fontWeight: 500,
            }}
          >
            <Settings size={14} /> Settings
          </button>
        </div>
      </header>

      {/* One-Click Scenario Switcher */}
      <nav
        aria-label="Demo scenarios"
        style={{
          display: 'flex',
          gap: 8,
          padding: '14px 0',
          overflowX: 'auto',
          borderBottom: '1px solid var(--border)',
          alignItems: 'center',
        }}
      >
        {DEMO_SCENARIOS.map((sc) => {
          const active = sc.id === scenarioId;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => selectScenario(sc.id, true)}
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
          gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))',
          gap: 20,
          marginTop: 20,
        }}
      >
        {/* Left Pane: Input & Destination Context */}
        <section
          className="spuddy-card"
          style={{
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
              const nextDest = e.target.value as DestinationKind;
              setDestination(nextDest);
              setPlan(null);
              setResult(null);
              setErrorMsg(null);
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
              rows={4}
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
                  Current Target Grid ({grid.sheetId} · v{grid.version})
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
                              fontVariantNumeric: 'tabular-nums',
                            }}
                            title={cell.formula ? `Formula: ${cell.formula}` : undefined}
                          >
                            {formatNum(cell.value)}
                            {cell.formula && (
                              <span
                                style={{
                                  fontSize: 10,
                                  marginLeft: 4,
                                  padding: '1px 4px',
                                  borderRadius: 4,
                                  background: 'var(--surface-muted)',
                                }}
                              >
                                fx
                              </span>
                            )}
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

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 4 }}>
            <button
              type="button"
              onClick={() =>
                void runIntelligentPaste(destination, sourceText, grid, editor, 'Simulated Intelligent Paste (⌘⇧V)')
              }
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
          </div>
        </section>

        {/* Right Pane: Action Preview & Execution */}
        <section
          className="spuddy-card"
          style={{
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Action Preview & Output</span>
              {pasteTriggerLabel && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 11,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'var(--surface-muted)',
                    color: 'var(--text-muted)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <Sparkles size={11} /> {pasteTriggerLabel}
                </span>
              )}
            </div>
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
              className="spuddy-fade-in"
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
              className="spuddy-fade-in"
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
              Press <strong>⌘⇧V</strong> (or click <strong>Trigger Paste</strong>) to inspect the proposed action before any side effect.
            </div>
          )}

          {plan && (
            <div key={plan.kind + plan.summary} className="spuddy-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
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
              {plan.kind === 'spreadsheet_rows' && (() => {
                const totalAmount = plan.payload.rows.reduce((acc, r) => acc + Number(r[5] || 0), 0);
                return (
                  <>
                    <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr style={{ background: 'var(--surface-muted)' }}>
                            {plan.payload.headers.map((h) => (
                              <th key={h} style={{ textAlign: 'left', padding: '7px 8px', borderBottom: '1px solid var(--border)' }}>
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {plan.payload.rows.map((row, ri) => (
                            <tr key={ri}>
                              {row.map((cell, ci) => (
                                <td
                                  key={ci}
                                  style={{
                                    padding: '7px 8px',
                                    borderBottom: '1px solid var(--border)',
                                    fontVariantNumeric: 'tabular-nums',
                                    fontWeight: ci === 5 ? 600 : 400,
                                  }}
                                >
                                  {formatNum(cell)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr style={{ background: 'var(--surface-muted)' }}>
                            <td colSpan={5} style={{ padding: '6px 8px', fontWeight: 600, textAlign: 'right' }}>
                              Calculated Total
                            </td>
                            <td style={{ padding: '6px 8px', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                              {formatNum(totalAmount)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => void copyToClipboard(plan.payload.tsv, 'TSV')}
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
                );
              })()}

              {/* 2. Spreadsheet Patch (Before & After Comparison Grid) */}
              {plan.kind === 'spreadsheet_patch' && (() => {
                const patchMap = new Map(
                  plan.payload.patches.map((p) => [`${p.rowIndex}:${p.colIndex}`, p])
                );
                const oldTotal = grid.rows.reduce((acc, r) => acc + Number(r[5]?.value || 0), 0);
                const newTotal = plan.payload.previewRows.reduce((acc, r) => acc + Number(r[5]?.value || 0), 0);

                return (
                  <>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Before → After comparison ({plan.payload.patches.length} direct edits, formula cells recalculated):
                    </div>
                    <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr style={{ background: 'var(--surface-muted)' }}>
                            {grid.headers.map((h) => (
                              <th key={h} style={{ textAlign: 'left', padding: '7px 8px', borderBottom: '1px solid var(--border)' }}>
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {plan.payload.previewRows.map((row, ri) => (
                            <tr key={ri}>
                              {row.map((cell, ci) => {
                                const patch = patchMap.get(`${ri}:${ci}`);
                                const oldCell = grid.rows[ri]?.[ci];
                                const formulaChanged =
                                  Boolean(cell.formula) && oldCell && String(oldCell.value) !== String(cell.value);
                                const isChanged = Boolean(patch) || formulaChanged;

                                return (
                                  <td
                                    key={ci}
                                    style={{
                                      padding: '7px 8px',
                                      borderBottom: '1px solid var(--border)',
                                      background: isChanged ? 'var(--diff-add-bg)' : undefined,
                                      fontVariantNumeric: 'tabular-nums',
                                    }}
                                    title={patch ? patch.reason : cell.formula ? `Preserved formula: ${cell.formula}` : undefined}
                                  >
                                    {isChanged && oldCell ? (
                                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                        <span style={{ textDecoration: 'line-through', color: 'var(--text-muted)' }}>
                                          {formatNum(oldCell.value)}
                                        </span>
                                        <span>→</span>
                                        <strong style={{ color: 'var(--diff-add-text)' }}>{formatNum(cell.value)}</strong>
                                        {cell.formula && (
                                          <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 4, border: '1px solid var(--diff-add-border)' }}>
                                            fx
                                          </span>
                                        )}
                                      </span>
                                    ) : (
                                      <span>{formatNum(cell.value)}</span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr style={{ background: 'var(--surface-muted)' }}>
                            <td colSpan={5} style={{ padding: '6px 8px', fontWeight: 600, textAlign: 'right' }}>
                              Grand Total
                            </td>
                            <td style={{ padding: '6px 8px', fontVariantNumeric: 'tabular-nums' }}>
                              {oldTotal !== newTotal ? (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                  <span style={{ textDecoration: 'line-through', color: 'var(--text-muted)' }}>
                                    {formatNum(oldTotal)}
                                  </span>
                                  <span>→</span>
                                  <strong style={{ color: 'var(--diff-add-text)' }}>{formatNum(newTotal)}</strong>
                                </span>
                              ) : (
                                <strong>{formatNum(newTotal)}</strong>
                              )}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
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
                );
              })()}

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
                      onClick={() => void copyToClipboard(plan.payload.suggestedCode, 'suggested fix')}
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

              {/* 5. n8n Workflow (Visually Connected Nodes Canvas) */}
              {plan.kind === 'n8n_workflow' && (
                <>
                  <div
                    className="n8n-canvas"
                    style={{
                      padding: 16,
                      borderRadius: 10,
                      border: '1px solid var(--border)',
                      overflowX: 'auto',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', minWidth: 'max-content' }}>
                      {plan.payload.nodes.map((node, idx) => {
                        const { badge, detail, Icon } = getN8nNodeMeta(node.type, node.parameters);
                        return (
                          <div key={node.id} style={{ display: 'flex', alignItems: 'center' }}>
                            <div
                              style={{
                                width: 170,
                                padding: '10px 12px',
                                borderRadius: 9,
                                border: '1px solid var(--border-strong)',
                                background: 'var(--surface)',
                                boxShadow: 'var(--shadow-sm)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--text-muted)' }}>
                                <Icon size={12} />
                                <span>{badge}</span>
                              </div>
                              <div style={{ fontWeight: 600, fontSize: 12.5, lineHeight: 1.3 }}>{node.name}</div>
                              <div
                                className="mono"
                                style={{
                                  fontSize: 10.5,
                                  color: 'var(--text-muted)',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                                title={detail}
                              >
                                {detail}
                              </div>
                            </div>
                            {idx < plan.payload.nodes.length - 1 && (
                              <svg width="36" height="24" viewBox="0 0 36 24" aria-hidden="true" style={{ flexShrink: 0 }}>
                                <circle cx="4" cy="12" r="2.5" fill="#71717a" />
                                <line x1="6" y1="12" x2="29" y2="12" stroke="#71717a" strokeWidth="1.6" />
                                <path d="M25 8L31 12L25 16" fill="none" stroke="#71717a" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            )}
                          </div>
                        );
                      })}
                    </div>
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
            className="spuddy-card"
            style={{
              width: '100%',
              maxWidth: 480,
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              boxShadow: 'var(--shadow-md)',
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
              Keys are kept in session memory only (never persisted to localStorage). Server also reads `.env`.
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
                  placeholder="OpenRouter API Key (optional if set in .env)"
                  value={settings.openrouterKey}
                  onChange={(e) => setSettings({ ...settings, openrouterKey: e.target.value })}
                  style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
                />
                <input
                  type="text"
                  placeholder="Model (e.g. openrouter/free)"
                  value={settings.openrouterModel}
                  onChange={(e) => setSettings({ ...settings, openrouterModel: e.target.value })}
                  style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
                />
                <button
                  type="button"
                  onClick={() => void testConnection('openrouter')}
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
                  onClick={() => void testConnection('custom')}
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
              placeholder="n8n API Key (optional if set in .env)"
              value={settings.n8nApiKey}
              onChange={(e) => setSettings({ ...settings, n8nApiKey: e.target.value })}
              style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-strong)', fontSize: 12.5 }}
            />
            <button
              type="button"
              onClick={() => void testConnection('n8n')}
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
