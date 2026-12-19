import type {
  ActionPlan,
  DestinationKind,
  EditorSnapshot,
  GridSnapshot,
} from '../core/contracts';
import {
  buildGoogleCalendarUrl,
  buildIcsContent,
  encodeCsv,
  encodeTsv,
} from '../core/validators';

export interface DemoScenario {
  id: string;
  label: string;
  shortTag: string;
  destination: DestinationKind;
  windowTitle: string;
  sourceText: string;
  initialGrid?: GridSnapshot;
  initialEditor?: EditorSnapshot;
}

export const INITIAL_SPREADSHEET_GRID: GridSnapshot = {
  sheetId: 'office-procurement-q4',
  version: 1,
  headers: ['Customer', 'Product', 'Quantity', 'Unit Price', 'Discount %', 'Amount'],
  rows: [
    [
      { value: 'Rahul' },
      { value: 'Office Chair' },
      { value: 20 },
      { value: 5000 },
      { value: 0 },
      { value: 100000, formula: '=C2*D2*(1-E2/100)' },
    ],
    [
      { value: 'Aman' },
      { value: 'Desk' },
      { value: 10 },
      { value: 8000 },
      { value: 0 },
      { value: 80000, formula: '=C3*D3*(1-E3/100)' },
    ],
  ],
};

export const INITIAL_EDITOR_SNAPSHOT: EditorSnapshot = {
  fileName: 'invoice_calc.py',
  language: 'python',
  version: 1,
  code: `def calculate_total(items):
    total = 0
    for item in items:
        total += item["price"] * item["qty"]
    return total

orders = [
    {"name": "Chair", "price": 5000, "qty": 20},
    {"name": "Desk", "price": 8000},
]
print(calculate_total(orders))`,
};

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: 'spreadsheet-new',
    label: '1. Text -> Spreadsheet',
    shortTag: 'Structured Grid',
    destination: 'spreadsheet_new',
    windowTitle: 'Untitled Sheet — WPS Spreadsheets (Browser Demo)',
    sourceText:
      'Rahul wants 20 office chairs at INR 5,000 each; Aman wants 10 desks at INR 8,000 each; Rahul gets a 10% discount.',
  },
  {
    id: 'spreadsheet-modify',
    label: '2. Modify Existing Sheet',
    shortTag: 'Safe Patch + Undo',
    destination: 'spreadsheet_modify',
    windowTitle: 'office-procurement-q4.xlsx — Selected Range A1:F3',
    sourceText: 'make chairs 25, remove two desks, apply 10% discount',
    initialGrid: INITIAL_SPREADSHEET_GRID,
  },
  {
    id: 'calendar-event',
    label: '3. Calendar Event',
    shortTag: '.ics + Google Link',
    destination: 'calendar',
    windowTitle: 'Apple Calendar / Google Calendar',
    sourceText: 'Meeting with Aanya next Tuesday at 3 PM for 45 minutes at Cyberpark; discuss Roomy.',
  },
  {
    id: 'error-solution',
    label: '4. Error -> Solution',
    shortTag: 'Diagnosis + Diff',
    destination: 'editor_error',
    windowTitle: 'invoice_calc.py — Editor',
    sourceText: `Traceback (most recent call last):
  File "invoice_calc.py", line 11, in <module>
    print(calculate_total(orders))
  File "invoice_calc.py", line 4, in calculate_total
    total += item["price"] * item["qty"]
KeyError: 'qty'`,
    initialEditor: INITIAL_EDITOR_SNAPSHOT,
  },
  {
    id: 'n8n-workflow',
    label: '5. NL -> n8n Workflow',
    shortTag: 'API + JSON Export',
    destination: 'n8n',
    windowTitle: 'n8n — Workflow Editor',
    sourceText:
      'Every morning at 9, fetch new leads from an HTTP endpoint, filter qualified leads, and send a Slack notification.',
  },
];

export function resolveNextTuesday3Pm(now: Date): { startIso: string; endIso: string } {
  const day = now.getDay(); // 0=Sun, 2=Tue
  const daysUntilTue = (2 - day + 7) % 7 || 7;
  const start = new Date(now);
  start.setDate(now.getDate() + daysUntilTue);
  start.setHours(15, 0, 0, 0);
  const end = new Date(start.getTime() + 45 * 60 * 1000);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

export function buildDemoPlan(
  destination: DestinationKind,
  sourceText: string,
  grid?: GridSnapshot,
  editor?: EditorSnapshot,
  now: Date = new Date()
): ActionPlan | null {
  const normalized = sourceText.trim().toLowerCase();

  if (destination === 'spreadsheet_new' && normalized.includes('rahul') && normalized.includes('chair')) {
    const headers = ['Customer', 'Product', 'Quantity', 'Unit Price', 'Discount', 'Amount'];
    const rows: (string | number)[][] = [
      ['Rahul', 'Office Chair', 20, 5000, '10%', 90000],
      ['Aman', 'Desk', 10, 8000, '0%', 80000],
    ];
    return {
      kind: 'spreadsheet_rows',
      summary: 'Extracted 2 procurement rows with deterministic totals (90,000 and 80,000).',
      warnings: [],
      payload: {
        headers,
        rows,
        tsv: encodeTsv(headers, rows),
        csv: encodeCsv(headers, rows),
        formulaSafetyWarnings: [],
      },
    };
  }

  if (
    destination === 'spreadsheet_modify' &&
    grid &&
    normalized.includes('chair') &&
    normalized.includes('desk')
  ) {
    const patches = [
      {
        rowIndex: 0,
        colIndex: 2,
        columnName: 'Quantity',
        expectedOldValue: grid.rows[0]?.[2]?.value ?? 20,
        newValue: 25,
        reason: 'Make chairs 25',
      },
      {
        rowIndex: 0,
        colIndex: 4,
        columnName: 'Discount %',
        expectedOldValue: grid.rows[0]?.[4]?.value ?? 0,
        newValue: 10,
        reason: 'Apply 10% discount',
      },
      {
        rowIndex: 1,
        colIndex: 2,
        columnName: 'Quantity',
        expectedOldValue: grid.rows[1]?.[2]?.value ?? 10,
        newValue: 8,
        reason: 'Remove two desks (10 -> 8)',
      },
      {
        rowIndex: 1,
        colIndex: 4,
        columnName: 'Discount %',
        expectedOldValue: grid.rows[1]?.[4]?.value ?? 0,
        newValue: 10,
        reason: 'Apply 10% discount',
      },
    ];
    const previewRows = grid.rows.map((r) => r.map((c) => ({ ...c })));
    for (const p of patches) {
      if (previewRows[p.rowIndex]?.[p.colIndex]) {
        previewRows[p.rowIndex][p.colIndex].value = p.newValue;
      }
    }
    // Recalculate formula-derived Amount column deterministically
    for (const row of previewRows) {
      const qty = Number(row[2].value);
      const price = Number(row[3].value);
      const disc = Number(row[4].value);
      row[5].value = Math.round(qty * price * (1 - disc / 100));
    }
    return {
      kind: 'spreadsheet_patch',
      summary: 'Proposed 4 cell updates across 2 rows; formula cells preserved.',
      warnings: [],
      payload: {
        sheetId: grid.sheetId,
        expectedVersion: grid.version,
        patches,
        previewRows,
      },
    };
  }

  if (destination === 'calendar' && normalized.includes('aanya')) {
    const { startIso, endIso } = resolveNextTuesday3Pm(now);
    const base = {
      title: 'Meeting with Aanya',
      startIso,
      endIso,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      allDay: false,
      location: 'Cyberpark',
      notes: 'Discuss Roomy.',
      ambiguousFields: [],
    };
    return {
      kind: 'calendar_event',
      summary: 'Resolved "next Tuesday at 3 PM for 45 minutes" using local system clock.',
      warnings: [],
      payload: {
        ...base,
        icsContent: buildIcsContent(base),
        googleCalendarUrl: buildGoogleCalendarUrl(base),
      },
    };
  }

  if (destination === 'editor_error' && normalized.includes('keyerror')) {
    return {
      kind: 'error_solution',
      summary: "KeyError: 'qty' when iterating over orders with missing 'qty' key.",
      warnings: ['Suggested fix is illustrative and has not been executed.'],
      payload: {
        diagnosis:
          "The second item in `orders` (`{'name': 'Desk', 'price': 8000}`) is missing the `'qty'` key, causing `item['qty']` to raise `KeyError: 'qty'`.",
        evidence: [
          'Traceback points to `invoice_calc.py`, line 4: `total += item["price"] * item["qty"]`',
          "Exception type: `KeyError: 'qty'`",
        ],
        uncertainty: 'Assumes missing `qty` should default to `0` (or `1` if a single item is implied).',
        steps: [
          "Use `item.get('qty', 0)` to safely default missing quantities.",
          'Optionally validate required keys when constructing `orders`.',
        ],
        suggestedCode: `def calculate_total(items):
    total = 0
    for item in items:
        total += item["price"] * item.get("qty", 0)
    return total

orders = [
    {"name": "Chair", "price": 5000, "qty": 20},
    {"name": "Desk", "price": 8000},
]
print(calculate_total(orders))`,
        language: 'python',
        commandSuggestions: ['python3 invoice_calc.py'],
        isTestedFix: false,
        targetFileName: editor?.fileName ?? 'invoice_calc.py',
        expectedVersion: editor?.version ?? 1,
      },
    };
  }

  if (destination === 'n8n' && normalized.includes('lead') && normalized.includes('slack')) {
    const workflowObj = {
      name: 'Daily Qualified Leads to Slack',
      active: false as const,
      nodes: [
        {
          id: 'node-1',
          name: 'Every Morning at 9',
          type: 'n8n-nodes-base.scheduleTrigger',
          typeVersion: 1.2,
          position: [200, 300] as [number, number],
          parameters: {
            rule: { interval: [{ field: 'cronExpression', expression: '0 9 * * *' }] },
          },
        },
        {
          id: 'node-2',
          name: 'Fetch New Leads',
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 4.2,
          position: [440, 300] as [number, number],
          parameters: {
            url: 'https://api.example.com/leads',
            method: 'GET',
          },
        },
        {
          id: 'node-3',
          name: 'Filter Qualified Leads',
          type: 'n8n-nodes-base.if',
          typeVersion: 2,
          position: [680, 300] as [number, number],
          parameters: {
            conditions: {
              boolean: [{ value1: '={{ $json.qualified }}', value2: true }],
            },
          },
        },
        {
          id: 'node-4',
          name: 'Send Slack Notification',
          type: 'n8n-nodes-base.slack',
          typeVersion: 2.2,
          position: [920, 300] as [number, number],
          parameters: {
            channel: '#leads',
            text: '=New qualified lead: {{ $json.name }}',
          },
        },
      ],
      connections: {
        'Every Morning at 9': {
          main: [[{ node: 'Fetch New Leads', type: 'main' as const, index: 0 }]],
        },
        'Fetch New Leads': {
          main: [[{ node: 'Filter Qualified Leads', type: 'main' as const, index: 0 }]],
        },
        'Filter Qualified Leads': {
          main: [[{ node: 'Send Slack Notification', type: 'main' as const, index: 0 }]],
        },
      },
      settings: { executionOrder: 'v1' as const },
    };

    return {
      kind: 'n8n_workflow',
      summary: '4-node inactive n8n workflow: Schedule (9 AM) -> HTTP Request -> IF -> Slack.',
      warnings: [
        'Placeholder HTTP endpoint (`https://api.example.com/leads`) and Slack channel (`#leads`) must be configured.',
        'Workflow will be created inactive (`active: false`).',
      ],
      payload: {
        ...workflowObj,
        missingConfigWarnings: [
          'Set your real leads endpoint URL in "Fetch New Leads".',
          'Attach Slack credentials in "Send Slack Notification".',
        ],
        workflowJson: JSON.stringify(workflowObj, null, 2),
      },
    };
  }

  return null;
}
