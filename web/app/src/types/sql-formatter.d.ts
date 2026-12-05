declare module "sql-formatter" {
  export type SqlLanguage =
    | "sql"
    | "bigquery"
    | "db2"
    | "db2i"
    | "hive"
    | "mariadb"
    | "mysql"
    | "n1ql"
    | "plsql"
    | "postgresql"
    | "redshift"
    | "singlestoredb"
    | "snowflake"
    | "spark"
    | "sqlite"
    | "transactsql"
    | "trino"
    | "tsql"
    | "duckdb";

  export interface FormatOptions {
    language?: SqlLanguage;
    tabWidth?: number;
    useTabs?: boolean;
    keywordCase?: "preserve" | "upper" | "lower";
    dataTypeCase?: "preserve" | "upper" | "lower";
    functionCase?: "preserve" | "upper" | "lower";
    linesBetweenQueries?: number;
    indentStyle?: "standard" | "tabularLeft" | "tabularRight";
    logicalOperatorNewline?: "before" | "after";
    expressionWidth?: number;
    denseOperators?: boolean;
    newlineBeforeSemicolon?: boolean;
    paramTypes?: Record<string, unknown>;
  }

  export function format(query: string, cfg?: FormatOptions): string;
}
