import type * as monaco from "monaco-editor";
import { format, type SqlLanguage } from "sql-formatter";
import type { SqlDialect } from "./sql-functions";

/**
 * Maps workbook SqlDialect to sql-formatter language string.
 */
export function dialectToFormatterLanguage(dialect?: SqlDialect | string | null): SqlLanguage {
  switch (dialect) {
    case "couchbase":
      return "n1ql";
    case "postgres":
    case "postgresql":
      return "postgresql";
    case "duckdb":
      return "duckdb";
    case "mssql":
      return "transactsql";
    case "oracle":
      return "plsql";
    case "mysql":
      return "mysql";
    case "mariadb":
      return "mariadb";
    case "sqlite":
      return "sqlite";
    default:
      return "sql";
  }
}

export interface FormatSqlOptions {
  dialect?: SqlDialect | string | null;
  tabWidth?: number;
  useTabs?: boolean;
  keywordCase?: "upper" | "lower" | "preserve";
  linesBetweenQueries?: number;
}

/**
 * Formats a SQL query string using sql-formatter.
 */
export function formatSqlQuery(sql: string, options?: FormatSqlOptions): string {
  if (!sql?.trim()) return sql;
  try {
    const lang = dialectToFormatterLanguage(options?.dialect);
    return format(sql, {
      language: lang,
      tabWidth: options?.tabWidth ?? 2,
      useTabs: options?.useTabs ?? false,
      keywordCase: options?.keywordCase ?? "upper",
      dataTypeCase: "upper",
      functionCase: "upper",
      linesBetweenQueries: options?.linesBetweenQueries ?? 2,
    });
  } catch (err) {
    console.warn("SQL formatting failed, keeping raw SQL:", err);
    return sql;
  }
}

/**
 * Registers document and range formatting edit providers for Monaco across all SQL languages.
 */
export function registerSqlDocumentFormattingProviders(
  m: typeof monaco,
  getActiveDialect: () => SqlDialect,
) {
  const languages = ["sql", "pgsql", "couchbase", "duckdb", "mssql", "oracle", "sqlite"];

  for (const langId of languages) {
    m.languages.registerDocumentFormattingEditProvider(langId, {
      provideDocumentFormattingEdits(model) {
        const text = model.getValue();
        const dialect = getActiveDialect();
        const formatted = formatSqlQuery(text, { dialect });
        return [
          {
            range: model.getFullModelRange(),
            text: formatted,
          },
        ];
      },
    });

    m.languages.registerDocumentRangeFormattingEditProvider(langId, {
      provideDocumentRangeFormattingEdits(model, range) {
        const selectedText = model.getValueInRange(range);
        const dialect = getActiveDialect();
        const formatted = formatSqlQuery(selectedText, { dialect });
        return [
          {
            range,
            text: formatted,
          },
        ];
      },
    });
  }
}
