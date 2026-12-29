/**
 * Shared helpers for backup-konto.cjs and restore-konto.cjs.
 *
 * A backup is a plain SQL dump. To restore it into an empty database in one
 * pass, statements must be ordered:
 *   1. CREATE TABLE (parents first)
 *   2. INSERT rows (parents before children, following foreign keys)
 *   3. CREATE INDEX / VIEW / TRIGGER (after rows, so triggers do not fire
 *      during the restore)
 * restoreSql() re-orders the statements itself, so backups written before
 * this ordering existed also restore correctly.
 */

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NULL';
    if (value === Infinity) return '9e999';
    if (value === -Infinity) return '-9e999';
    return String(value);
  }
  if (value === true) return '1';
  if (value === false) return '0';
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
    let hex = '';
    for (const b of bytes) hex += b.toString(16).padStart(2, '0');
    return `X'${hex}'`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Order tables so every table comes after the tables it references through
 * foreign keys. Self-references are ignored (rows in one table are dumped in
 * table order). Ties are broken alphabetically so the output is stable.
 */
function orderTablesByReferences(tableNames, refsByTable) {
  const all = [...new Set(tableNames)].map(String);
  const known = new Set(all);
  const deps = new Map();
  for (const tbl of all) {
    const refs = refsByTable && (refsByTable.get ? refsByTable.get(tbl) : refsByTable[tbl]) || [];
    const set = new Set();
    for (const parent of refs) {
      const p = String(parent);
      if (p !== tbl && known.has(p)) set.add(p);
    }
    deps.set(tbl, set);
  }

  const remaining = new Set(all);
  const ordered = [];
  while (remaining.size) {
    const ready = [...remaining]
      .filter((tbl) => [...deps.get(tbl)].every((parent) => !remaining.has(parent)))
      .sort(compareNames);
    if (!ready.length) {
      // Circular foreign keys: no valid insertion order exists. Emit the rest
      // deterministically so the dump stays stable.
      ordered.push(...[...remaining].sort(compareNames));
      break;
    }
    for (const tbl of ready) {
      ordered.push(tbl);
      remaining.delete(tbl);
    }
  }
  return ordered;
}

/**
 * Split a SQL script into statements. Tracks quoted strings/identifiers and
 * comments so semicolons inside them do not split, and keeps CREATE TRIGGER
 * ... BEGIN ...; END; bodies as one statement.
 */
function splitSqlStatements(sql) {
  const statements = [];
  const text = String(sql);
  let buf = '';
  let word = '';
  let depth = 0; // nesting inside a CREATE TRIGGER body (BEGIN ... END)
  let i = 0;
  const n = text.length;

  const endWord = () => {
    if (!word) return;
    const upper = word.toUpperCase();
    const before = buf.slice(0, buf.length - word.length);
    word = '';
    if (upper === 'BEGIN') {
      if (depth > 0) depth++;
      else if (/^\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i.test(before)) {
        depth = 1;
      }
    } else if (upper === 'CASE') {
      if (depth > 0) depth++;
    } else if (upper === 'END') {
      if (depth > 0) depth--;
    }
  };

  while (i < n) {
    const ch = text[i];

    if (ch === "'" || ch === '"' || ch === '`') {
      endWord();
      const quote = ch;
      buf += text[i++];
      while (i < n) {
        const c = text[i++];
        buf += c;
        if (c === quote) {
          if (text[i] === quote) buf += text[i++];
          else break;
        }
      }
      continue;
    }

    if (ch === '[') {
      endWord();
      buf += text[i++];
      while (i < n) {
        const c = text[i++];
        buf += c;
        if (c === ']') break;
      }
      continue;
    }

    if (ch === '-' && text[i + 1] === '-') {
      endWord();
      while (i < n && text[i] !== '\n') buf += text[i++];
      continue;
    }

    if (ch === '/' && text[i + 1] === '*') {
      endWord();
      buf += text[i++];
      buf += text[i++];
      while (i < n) {
        const c = text[i++];
        buf += c;
        if (c === '*' && text[i] === '/') {
          buf += text[i++];
          break;
        }
      }
      continue;
    }

    if (/[A-Za-z0-9_$]/.test(ch)) {
      word += ch;
      buf += ch;
      i++;
      continue;
    }

    endWord();
    if (ch === ';' && depth === 0) {
      buf += ch;
      const stmt = buf.trim();
      if (stmt) statements.push(stmt);
      buf = '';
      i++;
      continue;
    }
    buf += ch;
    i++;
  }

  endWord();
  const tail = buf.trim();
  if (tail) statements.push(tail);
  return statements;
}

const IDENT_SRC = '(?:"(?:[^"]|"")*"|`(?:[^`]|``)*`|\\[[^\\]]*\\]|[A-Za-z_][A-Za-z0-9_$]*)';
const QUALIFIED_SRC = IDENT_SRC + '(?:\\s*\\.\\s*' + IDENT_SRC + ')*';
const CREATE_TABLE_RE = new RegExp(
  '^CREATE\\s+(?:TEMP(?:ORARY)?\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(' + QUALIFIED_SRC + ')',
  'i'
);
const CREATE_INDEX_RE = /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i;
const CREATE_VIEW_RE = /^CREATE\s+(?:TEMP(?:ORARY)?\s+)?VIEW\b/i;
const CREATE_TRIGGER_RE = /^CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i;
const INSERT_RE = new RegExp(
  '^INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO\\s+(' + QUALIFIED_SRC + ')',
  'i'
);

function unquoteIdentifier(raw) {
  if (raw.startsWith('"') && raw.endsWith('"')) return raw.slice(1, -1).replace(/""/g, '"');
  if (raw.startsWith('`') && raw.endsWith('`')) return raw.slice(1, -1).replace(/``/g, '`');
  if (raw.startsWith('[') && raw.endsWith(']')) return raw.slice(1, -1);
  return raw;
}

function tableNameFromQualified(raw) {
  const parts = raw.match(new RegExp(IDENT_SRC, 'g'));
  if (!parts || !parts.length) return null;
  return unquoteIdentifier(parts[parts.length - 1]);
}

function stripLeadingComments(stmt) {
  let s = String(stmt);
  for (;;) {
    s = s.replace(/^\s+/, '');
    if (s.startsWith('--')) {
      const nl = s.indexOf('\n');
      s = nl === -1 ? '' : s.slice(nl + 1);
      continue;
    }
    if (s.startsWith('/*')) {
      const end = s.indexOf('*/', 2);
      s = end === -1 ? '' : s.slice(end + 2);
      continue;
    }
    return s;
  }
}

function classifyStatement(stmt) {
  const s = stripLeadingComments(stmt);
  if (!s) return { kind: 'empty', table: null };
  let m = CREATE_TABLE_RE.exec(s);
  if (m) {
    const table = tableNameFromQualified(m[1]);
    // sqlite_sequence is an internal table that cannot be created; old dumps
    // contained its CREATE TABLE, which made a restore log an error.
    if (table && table.toLowerCase() === 'sqlite_sequence') return { kind: 'empty', table: null };
    return { kind: 'table', table };
  }
  if (CREATE_INDEX_RE.test(s)) return { kind: 'index', table: null };
  if (CREATE_VIEW_RE.test(s)) return { kind: 'view', table: null };
  if (CREATE_TRIGGER_RE.test(s)) return { kind: 'trigger', table: null };
  m = INSERT_RE.exec(s);
  if (m) return { kind: 'insert', table: tableNameFromQualified(m[1]) };
  return { kind: 'other', table: null };
}

async function foreignKeysByTable(client, tableNames) {
  const refs = new Map();
  for (const tbl of tableNames) {
    const deps = new Set();
    try {
      const res = await client.execute(`PRAGMA foreign_key_list(${quoteIdent(tbl)})`);
      for (const row of res.rows || []) {
        if (row.table && String(row.table) !== String(tbl)) deps.add(String(row.table));
      }
    } catch {
      // Missing table: the INSERT itself will report the error.
    }
    refs.set(String(tbl), deps);
  }
  return refs;
}

/**
 * Dump schema and data of a libsql/SQLite database to ordered SQL text.
 * Everything is read in one read transaction so parent and child rows come
 * from the same snapshot: a row created between two SELECTs could otherwise
 * make the restored data violate a foreign key.
 */
async function dumpDatabase(client) {
  const tx = await client.transaction('read');
  try {
    const tableRows = await tx.execute(
      "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    );
    const tableSql = new Map();
    for (const r of tableRows.rows) {
      if (r.sql) tableSql.set(String(r.name), String(r.sql));
    }
    const tableNames = [...tableSql.keys()];
    const refs = await foreignKeysByTable(tx, tableNames);
    const orderedTables = orderTablesByReferences(tableNames, refs);

    let dump = '';
    for (const tbl of orderedTables) {
      dump += `${tableSql.get(tbl)};\n\n`;
    }

    for (const tbl of orderedTables) {
      const cols = (await tx.execute(`PRAGMA table_info(${quoteIdent(tbl)})`)).rows.map((r) =>
        String(r.name)
      );
      if (!cols.length) continue;
      const data = await tx.execute(`SELECT * FROM ${quoteIdent(tbl)}`);
      for (const row of data.rows) {
        const vals = cols.map((c) => sqlLiteral(row[c]));
        dump += `INSERT INTO ${quoteIdent(tbl)} (${cols.map(quoteIdent).join(',')}) VALUES (${vals.join(',')});\n`;
      }
    }

    const extraRows = await tx.execute(
      "SELECT type, name, sql FROM sqlite_master WHERE type IN ('index','view','trigger') AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY name"
    );
    const extras = [...extraRows.rows].sort((a, b) => {
      const rank = (r) => (r.type === 'trigger' ? 1 : 0);
      return rank(a) - rank(b) || compareNames(String(a.name), String(b.name));
    });
    for (const r of extras) dump += `${r.sql};\n\n`;

    return dump;
  } finally {
    try { await tx.close(); } catch {}
  }
}

function isSkippableError(message, kind) {
  if (message.includes('already exists')) return true;
  return kind === 'insert' && message.includes('UNIQUE constraint failed');
}

/**
 * Execute a backup dump against a database. Tables are created first, rows
 * are inserted in foreign-key order (parents first), then indexes, views and
 * triggers are created. Duplicate rows/schema objects (append mode) are
 * skipped; any other error, including a foreign key violation, is counted.
 */
async function restoreSql(client, sql, options = {}) {
  const log = options.log || ((line) => console.log(line));
  const statements = splitSqlStatements(sql);
  const tables = [];
  const inserts = [];
  const indexes = [];
  const views = [];
  const triggers = [];
  const others = [];

  for (const stmt of statements) {
    const c = classifyStatement(stmt);
    if (c.kind === 'empty') continue;
    if (c.kind === 'table') tables.push(stmt);
    else if (c.kind === 'insert') inserts.push({ stmt, table: c.table });
    else if (c.kind === 'index') indexes.push(stmt);
    else if (c.kind === 'view') views.push(stmt);
    else if (c.kind === 'trigger') triggers.push(stmt);
    else others.push(stmt);
  }

  const stats = { executed: 0, skipped: 0, errors: 0 };
  const run = async (stmt, kind = 'other') => {
    try {
      await client.execute(stmt);
      stats.executed++;
    } catch (e) {
      const message = String((e && e.message) || e);
      if (isSkippableError(message, kind)) stats.skipped++;
      else {
        stats.errors++;
        log(`  ERR: ${message.slice(0, 160)}`);
      }
    }
  };

  for (const stmt of tables) await run(stmt, 'table');
  for (const stmt of others) await run(stmt, 'other');
  for (const stmt of views) await run(stmt, 'view');

  const byTable = new Map();
  const looseInserts = [];
  for (const item of inserts) {
    if (!item.table) {
      looseInserts.push(item.stmt);
      continue;
    }
    if (!byTable.has(item.table)) byTable.set(item.table, []);
    byTable.get(item.table).push(item.stmt);
  }
  const insertTables = [...byTable.keys()];
  const refs = await foreignKeysByTable(client, insertTables);
  for (const tbl of orderTablesByReferences(insertTables, refs)) {
    for (const stmt of byTable.get(tbl)) await run(stmt, 'insert');
  }
  for (const stmt of looseInserts) await run(stmt, 'insert');
  for (const stmt of indexes) await run(stmt, 'index');
  for (const stmt of triggers) await run(stmt, 'trigger');

  return stats;
}

module.exports = {
  quoteIdent,
  sqlLiteral,
  orderTablesByReferences,
  splitSqlStatements,
  classifyStatement,
  dumpDatabase,
  restoreSql,
};
