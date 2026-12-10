import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toXlsx } from './xlsx.ts';

// The reader is Python's openpyxl; skip where it isn't installed (e.g. a Windows dev PC).
const PY = ['python3', 'python'].find((py) => { try { execFileSync(py, ['-c', 'import openpyxl'], { stdio: 'ignore' }); return true; } catch { return false; } });

describe('xlsx export', () => {
  const rows = [
    { candidate_id: 'SRM020001', name: 'Asha <R> & "K"', total: 81.5, percentile: '92.40', mobile: '0412', formula: '=HYPERLINK("x")', empty: null },
    { candidate_id: 'SRM020002', name: 'Ravi\u0007', total: 0, percentile: '-3', mobile: '9000000001', formula: '+1', empty: '' },
  ];

  it.skipIf(!PY)('is a zip that a spreadsheet library reads back: numbers as numbers, codes and formulas as text', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
    try {
      const file = join(dir, 'a.xlsx');
      writeFileSync(file, toXlsx(rows, 'Merit: SRM/2027'));
      // openpyxl is the strictest reader to hand; it refuses malformed OOXML.
      const out = execFileSync(PY!, ['-c', `
import json, sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb.active
print(json.dumps({"title": ws.title, "rows": [[c.value for c in r] for r in ws.iter_rows()], "freeze": ws.freeze_panes, "bold": ws["A1"].font.b}))
`, file]).toString();
      const got = JSON.parse(out);
      expect(got.title).toBe('Merit  SRM 2027');
      expect(got.freeze).toBe('A2');
      expect(got.bold).toBe(true);
      expect(got.rows[0]).toEqual(['candidate_id', 'name', 'total', 'percentile', 'mobile', 'formula', 'empty']);
      expect(got.rows[1]).toEqual(['SRM020001', 'Asha <R> & "K"', 81.5, 92.4, '0412', '=HYPERLINK("x")', null]);
      expect(got.rows[2]).toEqual(['SRM020002', 'Ravi', 0, -3, '9000000001', '+1', null]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
