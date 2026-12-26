import { describe, expect, it } from 'vitest';
import { checkReadOnly, normalizeSql } from '../src/lib/sql';

describe('checkReadOnly', () => {
  it.each([
    'SELECT 1',
    '  with t as (select 1) select * from t ;',
    "SELECT 'DELETE FROM orders; DROP TABLE x'",
    'SELECT "delete from", [update], `set` FROM t',
    "SELECT 'it''s; fine'",
    'SELECT 1 -- ; DROP TABLE orders',
    'SELECT /* ; */ 1',
    "SELECT replace(name, 'a', 'b') FROM products",
    'SELECT release, begin, updated FROM t',
  ])('allows %s', (sql) => expect(checkReadOnly(sql)).toBeNull());

  it.each([
    ['', /empty/],
    ['-- nothing', /empty/],
    ['DELETE FROM orders', /read-only/],
    ['DROP TABLE orders', /read-only/],
    ['PRAGMA query_only = OFF', /read-only/],
    ["ATTACH 'x.db' AS x", /read-only/],
    ['SELECT 1; DROP TABLE orders', /one statement/],
    ["SELECT '1'; DELETE FROM orders", /one statement/],
    ['WITH t AS (SELECT 1) DELETE FROM orders', /DELETE/],
    ['WITH t AS (SELECT 1) INSERT OR IGNORE INTO orders SELECT 1', /INSERT/],
    ['WITH t AS (SELECT 1) REPLACE INTO orders SELECT 1', /INSERT/],
    ["WITH t AS (SELECT 1) UPDATE orders SET status = 'x'", /UPDATE/],
    ["SELECT * FROM pragma_table_info('orders')", /PRAGMA/],
    ["SELECT load_extension('x')", /load_extension/],
  ])('refuses %s', (sql, reason) => expect(checkReadOnly(sql)).toMatch(reason));
});

it('drops trailing semicolons', () => expect(normalizeSql(' SELECT 1 ; ; ')).toBe('SELECT 1'));
