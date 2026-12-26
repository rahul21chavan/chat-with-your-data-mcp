import { expect, it } from 'vitest';
import { csvToTable, parseCsv } from '../src/lib/csv';

it('parses quotes, commas, newlines and Windows line endings', () => {
  expect(parseCsv('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n\r\n,z')).toEqual([['a', 'b'], ['x, "y"', '1\n2'], ['', 'z']]);
});

it('names and types the columns', () => {
  const t = csvToTable('Sales 2026', 'Order Date,Total ($),Qty,Postcode,Total,2nd,\n2026-01-01,9.5,2,01234,1,x,\n2026-01-02,,3,02345,2,y,');
  expect(t.name).toBe('sales_2026');
  expect(t.columns.map((c) => `${c.name} ${c.type}`)).toEqual([
    'order_date TEXT', 'total REAL', 'qty INTEGER', 'postcode TEXT', 'total_2 INTEGER', '_2nd TEXT', 'column_7 TEXT',
  ]);
  expect(t.rows[1]).toEqual(['2026-01-02', null, 3, '02345', 2, 'y', null]);
});

it('finds semicolon and tab separators', () => {
  expect(csvToTable('a', 'x;y\n1;2').rows).toEqual([[1, 2]]);
  expect(csvToTable('a', 'x\ty\n1\t2').rows).toEqual([[1, 2]]);
});
