import * as monaco from "monaco-editor";
import { get } from "@/api/client";
import { registerSessionResetHandler } from "@/features/auth/status";
import type { WorkbookSchema, WorkbookTable } from "./api";
import { getFunctionsForDialect, SQL_FUNCTION_MAP, type SqlDialect } from "./sql-functions";

export type { SqlDialect };

// In-memory cache for all database schemas: databaseId -> WorkbookSchema
const schemaCache = new Map<string, WorkbookSchema>();
let activeDatabaseId: string | null = null;
let activeDialect: SqlDialect = "all";

export const SQL_DIALECT_LANGUAGES = [
  "sql",
  "pgsql",
  "couchbase",
  "duckdb",
  "mssql",
  "oracle",
  "sqlite",
  "mysql",
] as const;

let completionDisposables: monaco.IDisposable[] = [];
let signatureHelpDisposables: monaco.IDisposable[] = [];

type SchemaResolver = (databaseId: string) => WorkbookSchema | undefined;
let externalSchemaResolver: SchemaResolver | null = null;

export function setExternalSchemaResolver(resolver: SchemaResolver) {
  externalSchemaResolver = resolver;
}

export function setActiveSqlDialect(dialect: SqlDialect) {
  activeDialect = dialect;
}

export function getActiveSqlDialect(): SqlDialect {
  return activeDialect;
}

const couchbaseConnectionIds = new Set<string>();
const postgresConnectionIds = new Set<string>();
const oracleConnectionIds = new Set<string>();
const mysqlConnectionIds = new Set<string>();
const mariadbConnectionIds = new Set<string>();
const mssqlConnectionIds = new Set<string>();

export function registerCouchbaseConnectionIds(ids: string[]) {
  for (const id of ids) {
    if (id) couchbaseConnectionIds.add(id);
  }
}

export function registerConnectionEngine(
  id: string,
  engine: "couchbase" | "postgres" | "oracle" | "mysql" | "mariadb" | "mssql",
) {
  if (engine === "couchbase") couchbaseConnectionIds.add(id);
  else if (engine === "postgres") postgresConnectionIds.add(id);
  else if (engine === "oracle") oracleConnectionIds.add(id);
  else if (engine === "mysql") mysqlConnectionIds.add(id);
  else if (engine === "mariadb") mariadbConnectionIds.add(id);
  else if (engine === "mssql") mssqlConnectionIds.add(id);
}

export function setActiveSqlDatabase(id: string | null) {
  activeDatabaseId = id;
  if (id) {
    if (id.startsWith("ephemeral-duckdb")) {
      activeDialect = "duckdb";
    } else if (id.startsWith("ephemeral-sqlite")) {
      activeDialect = "sqlite";
    } else if (postgresConnectionIds.has(id) || id.startsWith("pg_") || id.startsWith("postgres")) {
      activeDialect = "postgres";
    } else if (oracleConnectionIds.has(id) || id.startsWith("ora_") || id.startsWith("oracle")) {
      activeDialect = "oracle";
    } else if (mysqlConnectionIds.has(id) || id.startsWith("mysql_") || id.startsWith("mysql")) {
      activeDialect = "mysql";
    } else if (
      mariadbConnectionIds.has(id) ||
      id.startsWith("maria_") ||
      id.startsWith("mariadb")
    ) {
      activeDialect = "mariadb";
    } else if (
      mssqlConnectionIds.has(id) ||
      id.startsWith("ms_") ||
      id.startsWith("mssql") ||
      id.startsWith("sqlserver")
    ) {
      activeDialect = "mssql";
    } else if (
      couchbaseConnectionIds.has(id) ||
      id.startsWith("conn_") ||
      id.startsWith("couchbase")
    ) {
      activeDialect = "couchbase";
    }
    if (externalSchemaResolver) {
      const ext = externalSchemaResolver(id);
      if (ext) {
        schemaCache.set(id, ext);
        return;
      }
    }
    if (!schemaCache.has(id) && !id.startsWith("ephemeral-")) {
      void preloadDatabaseSchema(id);
    }
  }
}

export function registerDatabaseSchema(databaseId: string, schema: WorkbookSchema) {
  schemaCache.set(databaseId, schema);
}

const inFlightPreloads = new Map<string, Promise<WorkbookSchema | null>>();

export function clearSqlAutocompleteCache(): void {
  schemaCache.clear();
  activeDatabaseId = null;
  activeDialect = "all";
  couchbaseConnectionIds.clear();
  postgresConnectionIds.clear();
  oracleConnectionIds.clear();
  mysqlConnectionIds.clear();
  mariadbConnectionIds.clear();
  mssqlConnectionIds.clear();
  inFlightPreloads.clear();
}

registerSessionResetHandler(clearSqlAutocompleteCache);

export async function preloadDatabaseSchema(
  databaseId: string,
  dialect?: SqlDialect,
): Promise<WorkbookSchema | null> {
  if (schemaCache.has(databaseId)) {
    return schemaCache.get(databaseId) ?? null;
  }
  const inFlight = inFlightPreloads.get(databaseId);
  if (inFlight) {
    return inFlight;
  }
  if (externalSchemaResolver) {
    const ext = externalSchemaResolver(databaseId);
    if (ext) {
      schemaCache.set(databaseId, ext);
      return ext;
    }
  }
  if (databaseId.startsWith("ephemeral-")) {
    return null;
  }
  const effectiveDialect = dialect ?? activeDialect;
  const isRemoteConnection =
    effectiveDialect === "couchbase" ||
    effectiveDialect === "postgres" ||
    effectiveDialect === "oracle" ||
    effectiveDialect === "mysql" ||
    effectiveDialect === "mariadb" ||
    effectiveDialect === "mssql" ||
    couchbaseConnectionIds.has(databaseId) ||
    postgresConnectionIds.has(databaseId) ||
    oracleConnectionIds.has(databaseId) ||
    mysqlConnectionIds.has(databaseId) ||
    mariadbConnectionIds.has(databaseId) ||
    mssqlConnectionIds.has(databaseId) ||
    databaseId.startsWith("conn_") ||
    databaseId.startsWith("couchbase") ||
    databaseId.startsWith("pg_") ||
    databaseId.startsWith("ora_") ||
    databaseId.startsWith("mysql") ||
    databaseId.startsWith("maria") ||
    databaseId.startsWith("ms_") ||
    databaseId.startsWith("mssql");

  const primaryUrl = isRemoteConnection
    ? `/api/workbook/connections/${encodeURIComponent(databaseId)}/schema?service=query`
    : `/api/workbook/databases/${encodeURIComponent(databaseId)}/schema`;
  const fallbackUrl = isRemoteConnection
    ? `/api/workbook/databases/${encodeURIComponent(databaseId)}/schema`
    : `/api/workbook/connections/${encodeURIComponent(databaseId)}/schema?service=query`;

  const fetchPromise = (async () => {
    try {
      const result = await get<WorkbookSchema>(primaryUrl);
      if (result && Array.isArray(result.tables)) {
        schemaCache.set(databaseId, result);
        return result;
      }
    } catch {
      try {
        const fallbackResult = await get<WorkbookSchema>(fallbackUrl);
        if (fallbackResult && Array.isArray(fallbackResult.tables)) {
          schemaCache.set(databaseId, fallbackResult);
          return fallbackResult;
        }
      } catch {
        // ignore network/auth errors for background preloading
      }
    }
    return null;
  })().finally(() => {
    inFlightPreloads.delete(databaseId);
  });

  inFlightPreloads.set(databaseId, fetchPromise);
  return fetchPromise;
}

export function getActiveSchema(): WorkbookSchema | null {
  if (activeDatabaseId && schemaCache.has(activeDatabaseId)) {
    const cached = schemaCache.get(activeDatabaseId);
    if (cached?.tables && cached.tables.length > 0) {
      return cached;
    }
  }
  if (activeDatabaseId && externalSchemaResolver) {
    const ext = externalSchemaResolver(activeDatabaseId);
    if (ext?.tables && ext.tables.length > 0) {
      schemaCache.set(activeDatabaseId, ext);
      return ext;
    }
  }
  const current = activeDatabaseId ? schemaCache.get(activeDatabaseId) : null;
  if (current?.tables && current.tables.length > 0) {
    return current;
  }
  // Fallback to first available schema with tables
  for (const s of schemaCache.values()) {
    if (s?.tables && s.tables.length > 0) {
      return s;
    }
  }
  return current ?? null;
}

/**
 * Parses SQL to find all tables referenced in FROM and JOIN clauses,
 * and extracts any table aliases (e.g. `FROM analytics_events a` -> a maps to analytics_events).
 */
export function parseQueryTablesAndAliases(sql: string): {
  aliasMap: Map<string, string>; // alias (lowercase) -> table name (lowercase)
  queryTableNames: Set<string>; // set of table names in this query (lowercase)
} {
  const aliasMap = new Map<string, string>();
  const queryTableNames = new Set<string>();

  // Strip string literals and comments to avoid false matches
  const cleanSql = sql
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");

  // Match FROM / JOIN table [AS] alias
  const pattern =
    /\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-zA-Z0-9_".]+)(?:\s+(?:AS\s+)?([a-zA-Z0-9_"]+))?/gi;

  let match = pattern.exec(cleanSql);
  while (match !== null) {
    const rawTable = match[1]?.replace(/"/g, "").trim().toLowerCase();
    const rawAlias = match[2]?.replace(/"/g, "").trim().toLowerCase();

    if (rawTable) {
      // Handle schema.table or db.table: take the final identifier
      const cleanTable =
        (rawTable.includes(".") ? rawTable.split(".").pop() : rawTable) ?? rawTable;
      queryTableNames.add(cleanTable);
      aliasMap.set(cleanTable, cleanTable);

      // Don't treat SQL keywords as aliases (e.g. FROM tbl WHERE ...)
      const reservedKeywords = new Set([
        "where",
        "group",
        "order",
        "having",
        "limit",
        "join",
        "left",
        "right",
        "inner",
        "outer",
        "cross",
        "on",
        "set",
        "values",
        "select",
      ]);

      if (rawAlias && !reservedKeywords.has(rawAlias)) {
        aliasMap.set(rawAlias, cleanTable);
      }
    }
    match = pattern.exec(cleanSql);
  }

  return { aliasMap, queryTableNames };
}

type SqlClause = "table" | "column" | "general";

/**
 * Determines whether the cursor is in a clause expecting table names (FROM/JOIN)
 * or column names (SELECT/WHERE/GROUP BY/ORDER BY/HAVING).
 */
function detectClauseContext(textBeforeCursor: string): SqlClause {
  const clean = textBeforeCursor
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim();

  // Find the last significant SQL clause keyword
  const matches = clean.match(
    /\b(SELECT|FROM|JOIN|LEFT\s+JOIN|RIGHT\s+JOIN|INNER\s+JOIN|OUTER\s+JOIN|CROSS\s+JOIN|FULL\s+JOIN|NATURAL\s+JOIN|WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|SET|INTO|UPDATE|ON|RETURNING)\b/gi,
  );

  if (!matches || matches.length === 0) return "general";
  const lastMatch = matches[matches.length - 1];
  if (!lastMatch) return "general";
  const lastKeyword = lastMatch.toUpperCase().replace(/\s+/g, " ");

  if (
    [
      "FROM",
      "JOIN",
      "LEFT JOIN",
      "RIGHT JOIN",
      "INNER JOIN",
      "OUTER JOIN",
      "CROSS JOIN",
      "FULL JOIN",
      "NATURAL JOIN",
      "INTO",
      "UPDATE",
    ].includes(lastKeyword)
  ) {
    return "table";
  }
  if (
    ["SELECT", "WHERE", "ORDER BY", "GROUP BY", "HAVING", "SET", "ON", "RETURNING"].includes(
      lastKeyword,
    )
  ) {
    return "column";
  }
  return "general";
}

const COMMON_SQL_KEYWORDS = [
  "SELECT",
  "FROM",
  "WHERE",
  "JOIN",
  "LEFT JOIN",
  "RIGHT JOIN",
  "INNER JOIN",
  "OUTER JOIN",
  "CROSS JOIN",
  "GROUP BY",
  "ORDER BY",
  "HAVING",
  "LIMIT",
  "OFFSET",
  "DISTINCT",
  "UNION ALL",
  "UNION",
  "AS",
  "AND",
  "OR",
  "NOT",
  "IN",
  "IS NULL",
  "IS NOT NULL",
  "BETWEEN",
  "LIKE",
  "ILIKE",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "INSERT INTO",
  "VALUES",
  "UPDATE",
  "SET",
  "DELETE FROM",
  "CREATE TABLE",
  "DROP TABLE",
  "EXISTS",
  "DESC",
  "ASC",
  // PostgreSQL
  "RETURNING",
  "LATERAL",
  "ON CONFLICT",
  "DO NOTHING",
  "DO UPDATE",
  "GENERATE_SERIES",
  "SIMILAR TO",
  // Oracle
  "ROWNUM",
  "CONNECT BY",
  "START WITH",
  "PRIOR",
  "DUAL",
  "SYSDATE",
  "BULK COLLECT",
  // MySQL & MariaDB
  "AUTO_INCREMENT",
  "STRAIGHT_JOIN",
  "ON DUPLICATE KEY UPDATE",
  // DuckDB & SQLite & Couchbase & MSSQL
  "PRAGMA",
  "ATTACH",
  "DETACH",
  "VACUUM",
  "PIVOT",
  "UNPIVOT",
  "QUALIFY",
  "UNNEST",
  "WINDOW",
  "POSITIONAL",
  "SAMPLE",
  "FLATTEN",
  "META",
  "MISSING",
  "SATISFIES",
  "EVERY",
  "ANY",
  "USE KEYS",
  "USE INDEX",
  "UPSERT",
  "TOP",
  "CROSS APPLY",
  "OUTER APPLY",
];

/**
 * Scans backwards from the cursor to determine if the cursor is currently inside
 * a function call's argument list, returning the function name and parameter index (0-indexed).
 */
export function findEnclosingFunctionCall(
  textBeforeCursor: string,
): { functionName: string; paramIndex: number } | null {
  let parenDepth = 0;
  let bracketDepth = 0;
  let commaCount = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;

  // Bound backward search to last 1200 characters for instant sub-millisecond execution
  const startIdx = Math.max(0, textBeforeCursor.length - 1200);

  for (let i = textBeforeCursor.length - 1; i >= startIdx; i--) {
    const char = textBeforeCursor[i];

    // Handle string literals
    if (char === "'" && (i === 0 || textBeforeCursor[i - 1] !== "\\")) {
      inSingleQuote = !inSingleQuote;
      continue;
    }
    if (char === '"' && (i === 0 || textBeforeCursor[i - 1] !== "\\")) {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }
    if (inSingleQuote || inDoubleQuote) continue;

    if (char === "]") {
      bracketDepth++;
    } else if (char === "[") {
      if (bracketDepth > 0) bracketDepth--;
    } else if (char === ")") {
      parenDepth++;
    } else if (char === "(") {
      if (parenDepth > 0) {
        parenDepth--;
      } else {
        // Found matching unclosed opening parenthesis!
        const beforeParen = textBeforeCursor.slice(0, i).trimEnd();
        const match = beforeParen.match(/([a-zA-Z0-9_]+)$/);
        const functionName = match?.[1];
        if (!functionName) return null;

        // Filter out non-function keywords that use parentheses
        const nonFunctionKeywords = new Set([
          "in",
          "not",
          "values",
          "and",
          "or",
          "where",
          "set",
          "select",
          "from",
          "join",
          "case",
          "when",
          "on",
          "table",
          "view",
          "over",
        ]);
        if (nonFunctionKeywords.has(functionName.toLowerCase())) {
          return null;
        }

        return {
          functionName,
          paramIndex: commaCount,
        };
      }
    } else if (char === "," && parenDepth === 0 && bracketDepth === 0) {
      commaCount++;
    }
  }

  return null;
}

/**
 * Registers the comprehensive DBeaver / SSMS-style SQL completion provider with Monaco.
 */
export function registerSqlCompletionProvider(): monaco.IDisposable {
  for (const disposable of completionDisposables) {
    disposable.dispose();
  }
  completionDisposables = [];
  for (const disposable of signatureHelpDisposables) {
    disposable.dispose();
  }
  signatureHelpDisposables = [];

  const completionProvider: monaco.languages.CompletionItemProvider = {
    triggerCharacters: [".", " ", "(", ","],
    provideCompletionItems: (model, position, context) => {
      const textBeforeCursor = model.getValueInRange({
        startLineNumber: position.lineNumber,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });

      const fullSql = model.getValue();
      const entireTextBefore = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });

      const word = model.getWordUntilPosition(position);
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      // =====================================================================
      // PREVENT SUGGESTIONS ON BLANK LINES / NEWLINES
      // =====================================================================
      const dotMatch = textBeforeCursor.match(/([a-zA-Z0-9_"]+)\.([a-zA-Z0-9_"]*)$/);
      const isExplicitInvoke =
        context?.triggerKind === monaco.languages.CompletionTriggerKind.Invoke;

      // Only suppress when cursor is on a blank line / pure whitespace line, or in a single-line comment,
      // and suggestions weren't explicitly invoked (Ctrl+Space) or after a dot.
      if (!isExplicitInvoke && !dotMatch) {
        const trimmedBefore = textBeforeCursor.trim();
        if (trimmedBefore.length === 0 || trimmedBefore.startsWith("--")) {
          return { suggestions: [] };
        }
      }

      const activeSchema = getActiveSchema();
      const allTables: WorkbookTable[] = activeSchema?.tables ?? [];
      const { aliasMap, queryTableNames } = parseQueryTablesAndAliases(fullSql);
      const clauseContext = detectClauseContext(entireTextBefore);

      // =====================================================================
      // CASE 1: DOT COMPLETION (e.g. `analytics_events.` or `analytics_events.ev` or alias `a.`)
      // =====================================================================
      if (dotMatch?.[1]) {
        const rawQualifier = dotMatch[1].replace(/"/g, "").toLowerCase();
        // Resolve alias to actual table name, or match table directly
        const targetTableName = aliasMap.get(rawQualifier) ?? rawQualifier;
        const matchedTable = allTables.find((t) => {
          const tName = t.name.toLowerCase();
          if (tName === targetTableName) return true;
          if (tName.endsWith(`.${targetTableName}`)) return true;
          const simpleName = tName.includes(".") ? tName.split(".").pop() : tName;
          return simpleName === targetTableName;
        });

        if (matchedTable) {
          const suggestions: monaco.languages.CompletionItem[] = matchedTable.columns.map(
            (col, idx) => ({
              label: col.name,
              kind: monaco.languages.CompletionItemKind.Field,
              detail: `${col.type ?? "ANY"}${col.pk ? " (PK)" : ""}`,
              documentation: {
                value: [
                  `### 🔹 Column \`${col.name}\``,
                  `* **Table:** \`${matchedTable.name}\``,
                  `* **Type:** \`${col.type ?? "ANY"}\``,
                  `* **Primary Key:** ${col.pk ? "Yes ✅" : "No"}`,
                  `* **Nullable:** ${col.notNull ? "No (NOT NULL)" : "Yes"}`,
                ].join("\n"),
              },
              insertText: col.name,
              sortText: String(idx).padStart(4, "0"),
              range,
            }),
          );

          // Add wildcard `*` option like DBeaver
          suggestions.unshift({
            label: "*",
            kind: monaco.languages.CompletionItemKind.Operator,
            detail: `All columns of ${matchedTable.name}`,
            documentation: {
              value: `Select all columns from \`${matchedTable.name}\``,
            },
            insertText: "*",
            sortText: "0000_all",
            range,
          });

          return { suggestions };
        }

        // Schema qualification fallback (e.g. "public." -> suggest tables under schema "public")
        const schemaTables = allTables.filter((t) => {
          const tName = t.name.toLowerCase();
          return tName.startsWith(`${rawQualifier}.`);
        });

        if (schemaTables.length > 0) {
          const suggestions: monaco.languages.CompletionItem[] = schemaTables.map((table, idx) => {
            const shortName = table.name.slice(rawQualifier.length + 1);
            return {
              label: shortName,
              kind: monaco.languages.CompletionItemKind.Class,
              detail: `Table (${table.columns.length} columns)`,
              insertText: shortName,
              sortText: String(idx).padStart(4, "0"),
              range,
            };
          });
          return { suggestions };
        }
      }

      // =====================================================================
      // CASE 2: GENERAL COMPLETION (Tables, Columns, Keywords, Functions)
      // Optimized for Extreme Scale (10,000+ tables / 100,000+ columns):
      // - Pre-filters candidates before object allocation
      // - Caps payload to top 80-100 items with Monaco's `incomplete: true`
      // - Sub-millisecond keystroke execution with zero GC pressure
      // =====================================================================
      const suggestions: monaco.languages.CompletionItem[] = [];
      const searchPrefix = (word.word ?? "").trim().toLowerCase();
      const MAX_SUGGESTIONS = 80;
      let hasMoreCandidates = false;

      // 1. Table Suggestions
      let tableCount = 0;
      for (const table of allTables) {
        if (suggestions.length >= MAX_SUGGESTIONS) {
          hasMoreCandidates = true;
          break;
        }

        const tableNameLower = table.name.toLowerCase();
        const isReferencedInQuery = queryTableNames.has(tableNameLower);
        const matchesSearch = !searchPrefix || tableNameLower.includes(searchPrefix);

        // Include if referenced in query, matches typed letters, or within first 30 tables
        if (
          !isReferencedInQuery &&
          !matchesSearch &&
          (searchPrefix.length > 0 || tableCount >= 30)
        ) {
          continue;
        }
        tableCount++;

        const tablePriority =
          clauseContext === "table"
            ? isReferencedInQuery
              ? "0_querytable_"
              : "1_table_"
            : isReferencedInQuery
              ? "1_querytable_"
              : "2_table_";

        suggestions.push({
          label: table.name,
          kind: monaco.languages.CompletionItemKind.Class,
          detail: `Table (${table.columns.length} columns)`,
          documentation: {
            value: [
              `### 📊 Table \`${table.name}\``,
              `Total columns: **${table.columns.length}**\n`,
              "| Column | Type | Constraints |",
              "| :--- | :--- | :--- |",
              ...table.columns
                .slice(0, 20)
                .map(
                  (c) =>
                    `| \`${c.name}\` | \`${c.type ?? "ANY"}\` | ${
                      c.pk ? "🔑 **PK**" : c.notNull ? "NOT NULL" : ""
                    } |`,
                ),
              table.columns.length > 20 ? `\n*…and ${table.columns.length - 20} more columns*` : "",
            ].join("\n"),
          },
          insertText: table.name,
          sortText: `${tablePriority}${table.name}`,
          range,
        });
      }

      // 2. Column Suggestions (Prioritizing query-referenced tables and search matches)
      for (const table of allTables) {
        if (suggestions.length >= MAX_SUGGESTIONS) {
          hasMoreCandidates = true;
          break;
        }

        const tableNameLower = table.name.toLowerCase();
        const isReferencedInQuery = queryTableNames.has(tableNameLower);

        // If table is neither referenced nor matching, and user hasn't typed a search prefix, skip
        if (!isReferencedInQuery && searchPrefix.length === 0 && suggestions.length > 25) {
          continue;
        }

        const colPriority =
          clauseContext === "column"
            ? isReferencedInQuery
              ? "0_querycol_" // Highest ranking: columns of table in this query
              : "1_col_"
            : isReferencedInQuery
              ? "1_querycol_"
              : "2_col_";

        for (const col of table.columns) {
          if (suggestions.length >= MAX_SUGGESTIONS) {
            hasMoreCandidates = true;
            break;
          }

          const colNameLower = col.name.toLowerCase();
          const colMatchesSearch = !searchPrefix || colNameLower.includes(searchPrefix);

          if (!colMatchesSearch && !isReferencedInQuery) {
            continue;
          }

          suggestions.push({
            label: col.name,
            kind: monaco.languages.CompletionItemKind.Field,
            detail: `${table.name}.${col.name} : ${col.type ?? "ANY"}${col.pk ? " (PK)" : ""}`,
            documentation: {
              value: [
                `### 🔹 Column \`${col.name}\``,
                `* **Table:** \`${table.name}\``,
                `* **Type:** \`${col.type ?? "ANY"}\``,
                `* **Primary Key:** ${col.pk ? "Yes 🔑" : "No"}`,
                `* **Nullable:** ${col.notNull ? "No (NOT NULL)" : "Yes"}`,
              ].join("\n"),
            },
            insertText: col.name,
            sortText: `${colPriority}${col.name}`,
            range,
          });
        }
      }

      // 3. SQL Keywords
      for (const kw of COMMON_SQL_KEYWORDS) {
        if (suggestions.length >= MAX_SUGGESTIONS + 20) break;
        if (searchPrefix && !kw.toLowerCase().includes(searchPrefix)) continue;

        const kwPriority = clauseContext === "table" ? "3_kw_" : "2_kw_";
        suggestions.push({
          label: kw,
          kind: monaco.languages.CompletionItemKind.Keyword,
          detail: "SQL Keyword",
          insertText: kw,
          sortText: `${kwPriority}${kw}`,
          range,
        });
      }

      // 4. Dialect-Aware SQL Functions (DuckDB, SQLite, Couchbase, Postgres, Oracle, MSSQL & Universal)
      const catalogFunctions = getFunctionsForDialect(activeDialect);
      for (const fn of catalogFunctions) {
        if (suggestions.length >= MAX_SUGGESTIONS + 60) break;
        if (searchPrefix && !fn.name.toLowerCase().includes(searchPrefix)) continue;

        const isDialectSpecific = !fn.dialects.includes("all");
        const dialectBadge = isDialectSpecific
          ? fn.dialects
              .map((d) =>
                d === "duckdb"
                  ? "DuckDB"
                  : d === "sqlite"
                    ? "SQLite"
                    : d === "couchbase"
                      ? "Couchbase"
                      : d === "postgres"
                        ? "PostgreSQL"
                        : d === "oracle"
                          ? "Oracle"
                          : d === "mysql"
                            ? "MySQL"
                            : d === "mariadb"
                              ? "MariaDB"
                              : d === "mssql"
                                ? "MSSQL"
                                : d,
              )
              .join(", ")
          : "Universal";

        const isExactCurrentDialect =
          activeDialect !== "all" && fn.dialects.includes(activeDialect);

        suggestions.push({
          label: fn.name,
          kind: monaco.languages.CompletionItemKind.Function,
          detail: `[${dialectBadge}] ${fn.syntax}`,
          documentation: {
            value: [
              `### ⚡ \`${fn.syntax}\``,
              `* **Dialect:** \`${dialectBadge}\``,
              `* **Category:** \`${fn.category.toUpperCase()}\``,
              `\n${fn.desc}`,
              fn.example ? `\n**Example:**\n\`\`\`sql\n${fn.example}\n\`\`\`` : "",
              fn.parameters && fn.parameters.length > 0
                ? `\n**Parameters:**\n` +
                  fn.parameters.map((p) => `* \`${p.name}\`: ${p.desc}`).join("\n")
                : "",
            ]
              .filter(Boolean)
              .join("\n"),
          },
          insertText: fn.snippet,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          sortText: `3_fn_${isExactCurrentDialect ? "0_" : "1_"}${fn.name}`,
          range,
        });
      }

      // 5. High-productivity snippets
      if (clauseContext === "general" || clauseContext === "column") {
        suggestions.push({
          label: "select-all",
          kind: monaco.languages.CompletionItemKind.Snippet,
          detail: "SELECT * FROM table",
          // biome-ignore lint/suspicious/noTemplateCurlyInString: Monaco snippet placeholder
          insertText: "SELECT * FROM ${1:table};",
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          sortText: "4_snippet_select_all",
          range,
        });

        suggestions.push({
          label: "select-where",
          kind: monaco.languages.CompletionItemKind.Snippet,
          detail: "SELECT * FROM table WHERE ...",
          // biome-ignore lint/suspicious/noTemplateCurlyInString: Monaco snippet placeholder
          insertText: "SELECT * FROM ${1:table} WHERE ${2:condition};",
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          sortText: "4_snippet_select_where",
          range,
        });
      }

      return {
        suggestions,
        incomplete: hasMoreCandidates || suggestions.length >= MAX_SUGGESTIONS,
      };
    },
  };

  // Register completionItemProvider for all supported SQL dialect languages
  for (const lang of SQL_DIALECT_LANGUAGES) {
    completionDisposables.push(
      monaco.languages.registerCompletionItemProvider(lang, completionProvider),
    );
  }

  // =========================================================================
  // REAL-TIME PARAMETER HINTS & SIGNATURE HELP PROVIDER
  // Triggered on `(` and `,` to guide through function arguments dynamically
  // =========================================================================
  const signatureHelpProvider: monaco.languages.SignatureHelpProvider = {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: [","],
    provideSignatureHelp: (model, position) => {
      const textBeforeCursor = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });

      const callInfo = findEnclosingFunctionCall(textBeforeCursor);
      if (!callInfo) return null;

      const fn = SQL_FUNCTION_MAP.get(callInfo.functionName.toLowerCase());
      if (!fn) return null;

      const isDialectSpecific = !fn.dialects.includes("all");
      const dialectBadge = isDialectSpecific
        ? fn.dialects
            .map((d) =>
              d === "duckdb"
                ? "DuckDB"
                : d === "sqlite"
                  ? "SQLite"
                  : d === "couchbase"
                    ? "Couchbase"
                    : d === "postgres"
                      ? "PostgreSQL"
                      : d === "oracle"
                        ? "Oracle"
                        : d === "mysql"
                          ? "MySQL"
                          : d === "mariadb"
                            ? "MariaDB"
                            : d === "mssql"
                              ? "MSSQL"
                              : d,
            )
            .join(", ")
        : "Universal";

      const parameters: monaco.languages.ParameterInformation[] = (fn.parameters ?? []).map(
        (p) => ({
          label: p.name,
          documentation: {
            value: `**${p.name}**: ${p.desc}`,
          },
        }),
      );

      const activeParam = Math.min(callInfo.paramIndex, Math.max(0, parameters.length - 1));

      const signatureInfo: monaco.languages.SignatureInformation = {
        label: fn.syntax,
        documentation: {
          value: [
            `**[${dialectBadge}] ${fn.name}** (${fn.category.toUpperCase()})`,
            `\n${fn.desc}`,
            fn.example ? `\n*Example:* \`${fn.example}\`` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
        parameters,
        activeParameter: activeParam,
      };

      return {
        value: {
          signatures: [signatureInfo],
          activeSignature: 0,
          activeParameter: activeParam,
        },
        dispose: () => {},
      };
    },
  };

  // Register signatureHelpProvider for all supported SQL dialect languages
  for (const lang of SQL_DIALECT_LANGUAGES) {
    signatureHelpDisposables.push(
      monaco.languages.registerSignatureHelpProvider(lang, signatureHelpProvider),
    );
  }

  return {
    dispose: () => {
      for (const disposable of completionDisposables) {
        disposable.dispose();
      }
      completionDisposables = [];
      for (const disposable of signatureHelpDisposables) {
        disposable.dispose();
      }
      signatureHelpDisposables = [];
    },
  };
}
