import type {
  ActionPlan,
  CalendarEventPayload,
  CellPatch,
  GridSnapshot,
  N8nWorkflowPayload,
} from './contracts';

const MAX_ROWS = 500;
const MAX_COLS = 50;
const MAX_CELL_LEN = 2000;
const MAX_N8N_NODES = 30;

const FORMULA_TRIGGER_RE = /^[\s\u0000-\u001F]*([=+\-@])/;
const NEGATIVE_NUMBER_RE = /^-\d+(\.\d+)?$/;

export function sanitizeSpreadsheetCell(raw: string | number): {
  safeValue: string | number;
  escaped: boolean;
} {
  if (typeof raw === 'number') {
    return { safeValue: Number.isFinite(raw) ? raw : 0, escaped: false };
  }
  const trimmed = raw.slice(0, MAX_CELL_LEN);
  if (NEGATIVE_NUMBER_RE.test(trimmed.trim())) {
    return { safeValue: Number(trimmed.trim()), escaped: false };
  }
  if (FORMULA_TRIGGER_RE.test(trimmed)) {
    return { safeValue: `'${trimmed}`, escaped: true };
  }
  return { safeValue: trimmed, escaped: false };
}

export function encodeTsv(headers: string[], rows: (string | number)[][]): string {
  const cleanCell = (val: string | number): string => {
    const { safeValue } = sanitizeSpreadsheetCell(val);
    return String(safeValue).replace(/[\t\r\n]+/g, ' ');
  };
  const boundedHeaders = headers.slice(0, MAX_COLS).map(cleanCell);
  const boundedRows = rows.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLS).map(cleanCell));
  return [boundedHeaders.join('\t'), ...boundedRows.map((r) => r.join('\t'))].join('\n');
}

export function encodeCsv(headers: string[], rows: (string | number)[][]): string {
  const escapeCsvCell = (val: string | number): string => {
    const { safeValue } = sanitizeSpreadsheetCell(val);
    const s = String(safeValue);
    if (/[",\r\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const boundedHeaders = headers.slice(0, MAX_COLS).map(escapeCsvCell);
  const boundedRows = rows.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLS).map(escapeCsvCell));
  return [boundedHeaders.join(','), ...boundedRows.map((r) => r.join(','))].join('\r\n');
}

export function validateSpreadsheetPatches(
  snapshot: GridSnapshot,
  expectedVersion: number,
  patches: CellPatch[]
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (snapshot.version !== expectedVersion) {
    errors.push(
      `Stale snapshot: expected version ${expectedVersion}, but grid is at version ${snapshot.version}.`
    );
    return { valid: false, errors };
  }
  const seen = new Set<string>();
  for (const patch of patches) {
    const key = `${patch.rowIndex}:${patch.colIndex}`;
    if (seen.has(key)) {
      errors.push(`Duplicate patch target at row ${patch.rowIndex + 1}, col ${patch.colIndex + 1}.`);
      continue;
    }
    seen.add(key);

    if (
      patch.rowIndex < 0 ||
      patch.rowIndex >= snapshot.rows.length ||
      patch.colIndex < 0 ||
      patch.colIndex >= snapshot.headers.length
    ) {
      errors.push(`Out-of-range cell target at row ${patch.rowIndex + 1}, col ${patch.colIndex + 1}.`);
      continue;
    }

    const cell = snapshot.rows[patch.rowIndex][patch.colIndex];
    if (cell.formula) {
      errors.push(
        `Refusing to overwrite formula cell (${patch.columnName}, row ${patch.rowIndex + 1}): ${cell.formula}.`
      );
      continue;
    }

    if (String(cell.value) !== String(patch.expectedOldValue)) {
      errors.push(
        `Value mismatch at ${patch.columnName} row ${patch.rowIndex + 1}: expected "${patch.expectedOldValue}", found "${cell.value}".`
      );
    }
  }
  return { valid: errors.length === 0, errors };
}

export function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function toIcsUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date: ${iso}`);
  }
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function buildIcsContent(event: Omit<CalendarEventPayload, 'icsContent' | 'googleCalendarUrl'>): string {
  const start = new Date(event.startIso);
  const end = new Date(event.endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('Invalid calendar start or end timestamp.');
  }
  if (end.getTime() <= start.getTime()) {
    throw new Error('Calendar event end time must be after start time.');
  }

  const uid = `spuddy-${start.getTime()}@spuddy.local`;
  const dtStamp = toIcsUtc(new Date().toISOString());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Spuddy//Intelligent Clipboard//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${toIcsUtc(event.startIso)}`,
    `DTEND:${toIcsUtc(event.endIso)}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
  ];
  if (event.location) {
    lines.push(`LOCATION:${escapeIcsText(event.location)}`);
  }
  if (event.notes) {
    lines.push(`DESCRIPTION:${escapeIcsText(event.notes)}`);
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function buildGoogleCalendarUrl(event: {
  title: string;
  startIso: string;
  endIso: string;
  location?: string;
  notes?: string;
}): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${toIcsUtc(event.startIso)}/${toIcsUtc(event.endIso)}`,
  });
  if (event.location) params.set('location', event.location);
  if (event.notes) params.set('details', event.notes);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function redactLikelySecrets(text: string): string {
  return text
    .replace(/\b(sk-[a-zA-Z0-9_-]{16,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(ghp_[a-zA-Z0-9]{20,})\b/g, '[REDACTED_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED_BEARER]')
    .replace(/((?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?)[^\s"']+/gi, '$1[REDACTED]');
}

export const SUPPORTED_N8N_NODE_TYPES = new Set([
  'n8n-nodes-base.manualTrigger',
  'n8n-nodes-base.scheduleTrigger',
  'n8n-nodes-base.httpRequest',
  'n8n-nodes-base.if',
  'n8n-nodes-base.set',
  'n8n-nodes-base.slack',
  'n8n-nodes-base.code',
]);

export function validateN8nWorkflow(payload: N8nWorkflowPayload): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (payload.nodes.length === 0) {
    errors.push('Workflow must contain at least one node.');
  }
  if (payload.nodes.length > MAX_N8N_NODES) {
    errors.push(`Workflow exceeds maximum node limit (${MAX_N8N_NODES}).`);
  }
  if (payload.active !== false) {
    errors.push('Workflows must be created inactive (active: false).');
  }

  const ids = new Set<string>();
  const names = new Set<string>();
  for (const node of payload.nodes) {
    if (ids.has(node.id)) errors.push(`Duplicate node id: ${node.id}`);
    ids.add(node.id);
    if (names.has(node.name)) errors.push(`Duplicate node name: ${node.name}`);
    names.add(node.name);
    if (!SUPPORTED_N8N_NODE_TYPES.has(node.type)) {
      errors.push(`Unsupported node type: ${node.type}`);
    }
  }

  for (const [sourceName, conn] of Object.entries(payload.connections)) {
    if (!names.has(sourceName)) {
      errors.push(`Connection references unknown source node: ${sourceName}`);
      continue;
    }
    for (const branch of conn.main ?? []) {
      for (const edge of branch) {
        if (!names.has(edge.node)) {
          errors.push(`Connection from "${sourceName}" references unknown target node: ${edge.node}`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function isValidActionPlan(plan: unknown): plan is ActionPlan {
  if (!plan || typeof plan !== 'object') return false;
  const p = plan as { kind?: string; summary?: string; payload?: unknown };
  if (typeof p.kind !== 'string' || typeof p.summary !== 'string' || !p.payload) return false;
  return [
    'spreadsheet_rows',
    'spreadsheet_patch',
    'calendar_event',
    'error_solution',
    'n8n_workflow',
    'generic_options',
  ].includes(p.kind);
}
