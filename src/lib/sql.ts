/**
 * Replaces comments, string literals and quoted identifiers with blanks, so the
 * checks below only see real SQL tokens. A value such as 'drop; table' must not
 * trip them.
 */
export function maskSql(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      out += ' ';
    } else if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      out += ' ';
    } else if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
      const close = ch === '[' ? ']' : ch;
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === close) {
          if (close !== ']' && sql[j + 1] === close) j += 2;
          else break;
        } else j++;
      }
      out += ch === "'" ? "''" : ' x ';
      i = j + 1;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

/** Trims the statement and drops trailing semicolons. */
export function normalizeSql(sql: string): string {
  return sql.trim().replace(/[;\s]+$/, '');
}

// A statement that starts with WITH can still end in a write, so these are
// checked anywhere. Everything else that writes is ruled out by the first word.
const WRITES: [RegExp, string][] = [
  [/\b(?:INSERT|REPLACE)\s+(?:OR\s+\w+\s+)?INTO\b/i, 'INSERT'],
  [/\bDELETE\s+FROM\b/i, 'DELETE'],
  [/\bUPDATE\b[\s\S]*\bSET\b/i, 'UPDATE'],
];

/**
 * The first of three guards. It gives the assistant a clear reason to fix its
 * SQL. The database itself also refuses writes, and runs in a worker thread
 * that is stopped when a query takes too long.
 *
 * Returns the reason a statement may not run, or null when it may.
 */
export function checkReadOnly(sql: string): string | null {
  const masked = normalizeSql(maskSql(sql));
  if (!masked) return 'The SQL is empty.';
  if (masked.includes(';')) return 'Only one statement is allowed per call.';
  if (!/^(SELECT|WITH)\b/i.test(masked)) return 'Only read-only queries are allowed. Start with SELECT or WITH.';
  for (const [pattern, word] of WRITES) {
    if (pattern.test(masked)) return `${word} is not allowed. This database is read-only.`;
  }
  if (/\bpragma_\w+/i.test(masked)) return 'PRAGMA functions are not allowed. Use describe_data to see the schema.';
  if (/\bload_extension\s*\(/i.test(masked)) return 'load_extension() is not allowed.';
  return null;
}
