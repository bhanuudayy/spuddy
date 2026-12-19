export type DestinationKind =
  | 'spreadsheet_new'
  | 'spreadsheet_modify'
  | 'calendar'
  | 'editor_error'
  | 'n8n'
  | 'generic';

export type CapabilityLevel =
  | 'native_verified'
  | 'api_configured'
  | 'copy_export_only'
  | 'demo_simulation'
  | 'unavailable';

export type PipelineState =
  | 'idle'
  | 'reading'
  | 'thinking'
  | 'preview'
  | 'executing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ExecutionStatus =
  | 'applied'
  | 'created'
  | 'copied'
  | 'exported'
  | 'simulated'
  | 'failed'
  | 'partial'
  | 'cancelled';

export type InferenceMode = 'demo' | 'openrouter' | 'custom';

export interface GridCell {
  value: string | number;
  formula?: string;
}

export interface GridSnapshot {
  sheetId: string;
  headers: string[];
  rows: GridCell[][];
  version: number;
}

export interface EditorSnapshot {
  fileName: string;
  language: string;
  code: string;
  version: number;
}

export interface DestinationContext {
  kind: DestinationKind;
  appId?: string;
  windowTitle?: string;
  selectedText?: string;
  boundedSnapshot?: GridSnapshot | EditorSnapshot;
  capabilities: CapabilityLevel[];
}

export interface Invocation {
  id: string;
  sourceText: string;
  destination: DestinationContext;
  timestamp: string;
  mode: InferenceMode;
}

export interface SpreadsheetRowsPayload {
  headers: string[];
  rows: (string | number)[][];
  tsv: string;
  csv: string;
  formulaSafetyWarnings: string[];
}

export interface CellPatch {
  rowIndex: number;
  colIndex: number;
  columnName: string;
  expectedOldValue: string | number;
  newValue: string | number;
  reason: string;
}

export interface SpreadsheetPatchPayload {
  sheetId: string;
  expectedVersion: number;
  patches: CellPatch[];
  previewRows: GridCell[][];
}

export interface CalendarEventPayload {
  title: string;
  startIso: string;
  endIso: string;
  timezone: string;
  allDay: boolean;
  location?: string;
  notes?: string;
  icsContent: string;
  googleCalendarUrl: string;
  ambiguousFields: string[];
}

export interface ErrorSolutionPayload {
  diagnosis: string;
  evidence: string[];
  uncertainty: string;
  steps: string[];
  suggestedCode: string;
  language: string;
  commandSuggestions: string[];
  isTestedFix: false;
  targetFileName?: string;
  expectedVersion?: number;
}

export interface N8nNode {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
}

export interface N8nWorkflowPayload {
  name: string;
  active: false;
  nodes: N8nNode[];
  connections: Record<string, { main: Array<Array<{ node: string; type: 'main'; index: number }>> }>;
  settings: { executionOrder: 'v1' };
  missingConfigWarnings: string[];
  workflowJson: string;
}

export interface GenericOptionsPayload {
  message: string;
  suggestedDestinations: DestinationKind[];
}

export type ActionPlan =
  | { kind: 'spreadsheet_rows'; summary: string; warnings: string[]; payload: SpreadsheetRowsPayload }
  | { kind: 'spreadsheet_patch'; summary: string; warnings: string[]; payload: SpreadsheetPatchPayload }
  | { kind: 'calendar_event'; summary: string; warnings: string[]; payload: CalendarEventPayload }
  | { kind: 'error_solution'; summary: string; warnings: string[]; payload: ErrorSolutionPayload }
  | { kind: 'n8n_workflow'; summary: string; warnings: string[]; payload: N8nWorkflowPayload }
  | { kind: 'generic_options'; summary: string; warnings: string[]; payload: GenericOptionsPayload };

export interface ExecutionArtifact {
  label: string;
  mimeType: string;
  content: string;
  fileName?: string;
  externalUrl?: string;
}

export interface ExecutionResult {
  status: ExecutionStatus;
  details: string;
  artifact?: ExecutionArtifact;
  undoToken?: string;
}

export interface Adapter {
  kind: DestinationKind;
  getCapabilities: (ctx: DestinationContext) => CapabilityLevel[];
  preview: (plan: ActionPlan, ctx: DestinationContext) => ActionPlan;
  execute: (plan: ActionPlan, ctx: DestinationContext, options?: Record<string, unknown>) => Promise<ExecutionResult>;
}
