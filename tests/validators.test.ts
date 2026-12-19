import { describe, expect, it } from 'vitest';
import {
  buildGoogleCalendarUrl,
  buildIcsContent,
  encodeCsv,
  encodeTsv,
  redactLikelySecrets,
  sanitizeSpreadsheetCell,
  validateN8nWorkflow,
  validateSpreadsheetPatches,
} from '../src/core/validators';
import { buildDemoPlan, INITIAL_SPREADSHEET_GRID } from '../src/fixtures/scenarios';

describe('Spreadsheet safety & encoding', () => {
  it('escapes formula injection including leading whitespace/control chars', () => {
    expect(sanitizeSpreadsheetCell('=CMD()')).toEqual({ safeValue: "'=CMD()", escaped: true });
    expect(sanitizeSpreadsheetCell('  +1+1')).toEqual({ safeValue: "'  +1+1", escaped: true });
    expect(sanitizeSpreadsheetCell('\t@SUM(A1)')).toEqual({ safeValue: "'\t@SUM(A1)", escaped: true });
    expect(sanitizeSpreadsheetCell('-A1')).toEqual({ safeValue: "'-A1", escaped: true });
  });

  it('preserves actual negative numbers', () => {
    expect(sanitizeSpreadsheetCell('-42')).toEqual({ safeValue: -42, escaped: false });
    expect(sanitizeSpreadsheetCell('-3.14')).toEqual({ safeValue: -3.14, escaped: false });
    expect(sanitizeSpreadsheetCell(-100)).toEqual({ safeValue: -100, escaped: false });
  });

  it('encodes TSV and CSV safely', () => {
    const tsv = encodeTsv(['A', 'B'], [['hello\tworld', '=evil()']]);
    expect(tsv).toBe("A\tB\nhello world\t'=evil()");
    const csv = encodeCsv(['A', 'B'], [['a,b', 'c"d']]);
    expect(csv).toBe('A,B\r\n"a,b","c""d"');
  });
});

describe('Spreadsheet patch validation', () => {
  it('rejects stale version, duplicate targets, and formula overwrites', () => {
    const stale = validateSpreadsheetPatches(INITIAL_SPREADSHEET_GRID, 99, []);
    expect(stale.valid).toBe(false);
    expect(stale.errors[0]).toContain('Stale snapshot');

    const formulaTarget = validateSpreadsheetPatches(INITIAL_SPREADSHEET_GRID, 1, [
      {
        rowIndex: 0,
        colIndex: 5,
        columnName: 'Amount',
        expectedOldValue: 100000,
        newValue: 999,
        reason: 'test',
      },
    ]);
    expect(formulaTarget.valid).toBe(false);
    expect(formulaTarget.errors[0]).toContain('formula cell');

    const dup = validateSpreadsheetPatches(INITIAL_SPREADSHEET_GRID, 1, [
      { rowIndex: 0, colIndex: 2, columnName: 'Quantity', expectedOldValue: 20, newValue: 25, reason: 'a' },
      { rowIndex: 0, colIndex: 2, columnName: 'Quantity', expectedOldValue: 20, newValue: 30, reason: 'b' },
    ]);
    expect(dup.valid).toBe(false);
    expect(dup.errors[0]).toContain('Duplicate patch');
  });
});

describe('Calendar ICS & URL', () => {
  it('builds valid RFC 5545 ICS with CRLF and escaping', () => {
    const ics = buildIcsContent({
      title: 'Sync, Aanya; Roomy',
      startIso: '2026-12-22T09:30:00.000Z',
      endIso: '2026-12-22T10:15:00.000Z',
      timezone: 'Asia/Kolkata',
      allDay: false,
      location: 'Cyberpark',
      notes: 'Line 1\nLine 2',
      ambiguousFields: [],
    });
    expect(ics).toContain('SUMMARY:Sync\\, Aanya\\; Roomy\r\n');
    expect(ics).toContain('DESCRIPTION:Line 1\\nLine 2\r\n');
    const url = buildGoogleCalendarUrl({
      title: 'Meeting',
      startIso: '2026-12-22T09:30:00.000Z',
      endIso: '2026-12-22T10:15:00.000Z',
    });
    expect(url).toContain('https://calendar.google.com/calendar/render');
  });

  it('rejects invalid duration where end <= start', () => {
    expect(() =>
      buildIcsContent({
        title: 'Bad',
        startIso: '2026-12-22T10:00:00.000Z',
        endIso: '2026-12-22T09:00:00.000Z',
        timezone: 'UTC',
        allDay: false,
        ambiguousFields: [],
      })
    ).toThrow();
  });
});

describe('Error redaction & n8n validation', () => {
  it('redacts likely API keys and bearer tokens', () => {
    const redacted = redactLikelySecrets('Authorization: Bearer secret12345 api_key=sk-1234567890abcdef1234');
    expect(redacted).not.toContain('secret12345');
    expect(redacted).not.toContain('sk-1234567890abcdef1234');
  });

  it('validates all 5 demo scenarios cleanly', () => {
    const s1 = buildDemoPlan(
      'spreadsheet_new',
      'Rahul wants 20 office chairs at INR 5,000 each; Aman wants 10 desks at INR 8,000 each; Rahul gets a 10% discount.'
    );
    expect(s1?.kind).toBe('spreadsheet_rows');
    if (s1?.kind === 'spreadsheet_rows') {
      expect(s1.payload.rows[0][5]).toBe(90000);
      expect(s1.payload.rows[1][5]).toBe(80000);
    }

    const s2 = buildDemoPlan(
      'spreadsheet_modify',
      'make chairs 25, remove two desks, apply 10% discount',
      INITIAL_SPREADSHEET_GRID
    );
    expect(s2?.kind).toBe('spreadsheet_patch');

    const s3 = buildDemoPlan('calendar', 'Meeting with Aanya next Tuesday at 3 PM for 45 minutes at Cyberpark');
    expect(s3?.kind).toBe('calendar_event');

    const s4 = buildDemoPlan('editor_error', "KeyError: 'qty'");
    expect(s4?.kind).toBe('error_solution');

    const s5 = buildDemoPlan(
      'n8n',
      'Every morning at 9, fetch new leads from an HTTP endpoint, filter qualified leads, and send a Slack notification.'
    );
    expect(s5?.kind).toBe('n8n_workflow');
    if (s5?.kind === 'n8n_workflow') {
      expect(validateN8nWorkflow(s5.payload).valid).toBe(true);
    }
  });
});
