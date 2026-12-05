export type SqlDialect =
  | "sqlite"
  | "duckdb"
  | "couchbase"
  | "postgres"
  | "mssql"
  | "oracle"
  | "mysql"
  | "mariadb"
  | "all";

export interface SqlFunctionParam {
  name: string;
  desc: string;
}

export interface SqlFunctionDef {
  name: string;
  syntax: string;
  snippet: string;
  desc: string;
  dialects: (
    | "sqlite"
    | "duckdb"
    | "couchbase"
    | "postgres"
    | "mssql"
    | "oracle"
    | "mysql"
    | "mariadb"
    | "all"
  )[];
  category:
    | "aggregate"
    | "date"
    | "string"
    | "json"
    | "math"
    | "window"
    | "array"
    | "object"
    | "system"
    | "table";
  parameters?: SqlFunctionParam[];
  example?: string;
}

export const SQL_FUNCTION_CATALOG: SqlFunctionDef[] = [
  // =========================================================================
  // STANDARD / UNIVERSAL AGGREGATE FUNCTIONS
  // =========================================================================
  {
    name: "COUNT",
    syntax: "COUNT(expression | *)",
    snippet: "COUNT(${1:*})",
    desc: "Returns the number of rows or non-null values matching the query.",
    category: "aggregate",
    dialects: ["all"],
    parameters: [{ name: "expression", desc: "Column name, expression, or * for all rows" }],
  },
  {
    name: "SUM",
    syntax: "SUM(expression)",
    snippet: "SUM(${1:column})",
    desc: "Calculates the total mathematical sum of non-null numeric values.",
    category: "aggregate",
    dialects: ["all"],
    parameters: [{ name: "expression", desc: "Numeric column or expression" }],
  },
  {
    name: "AVG",
    syntax: "AVG(expression)",
    snippet: "AVG(${1:column})",
    desc: "Calculates the arithmetic average (mean) of numeric values.",
    category: "aggregate",
    dialects: ["all"],
    parameters: [{ name: "expression", desc: "Numeric column or expression" }],
  },
  {
    name: "MIN",
    syntax: "MIN(expression)",
    snippet: "MIN(${1:column})",
    desc: "Returns the minimum value in a group.",
    category: "aggregate",
    dialects: ["all"],
    parameters: [{ name: "expression", desc: "Column or expression" }],
  },
  {
    name: "MAX",
    syntax: "MAX(expression)",
    snippet: "MAX(${1:column})",
    desc: "Returns the maximum value in a group.",
    category: "aggregate",
    dialects: ["all"],
    parameters: [{ name: "expression", desc: "Column or expression" }],
  },
  {
    name: "COALESCE",
    syntax: "COALESCE(val1, val2, ...)",
    snippet: "COALESCE(${1:val}, ${2:default})",
    desc: "Returns the first non-null argument among its inputs.",
    category: "system",
    dialects: ["all"],
    parameters: [
      { name: "val1", desc: "First expression to test" },
      { name: "val2", desc: "Fallback expression if first is null" },
    ],
  },
  {
    name: "NULLIF",
    syntax: "NULLIF(expr1, expr2)",
    snippet: "NULLIF(${1:expr1}, ${2:expr2})",
    desc: "Returns NULL if expr1 equals expr2; otherwise returns expr1.",
    category: "system",
    dialects: ["all"],
    parameters: [
      { name: "expr1", desc: "Primary expression" },
      { name: "expr2", desc: "Expression to compare against" },
    ],
  },

  // =========================================================================
  // SQLITE FUNCTIONS
  // =========================================================================
  {
    name: "json_extract",
    syntax: "json_extract(json_doc, path)",
    snippet: "json_extract(${1:column}, '$.${2:path}')",
    desc: "Extracts a value or object from a JSON string using a JSONPath expression.",
    category: "json",
    dialects: ["sqlite", "duckdb"],
    parameters: [
      { name: "json_doc", desc: "Column or literal containing valid JSON text" },
      { name: "path", desc: "JSONPath expression, starting with '$'" },
    ],
    example: "json_extract(metadata, '$.user.id')",
  },
  {
    name: "json_array",
    syntax: "json_array(val1, val2, ...)",
    snippet: "json_array(${1:val1}, ${2:val2})",
    desc: "Constructs a JSON array text from given expressions.",
    category: "json",
    dialects: ["sqlite"],
    parameters: [{ name: "values", desc: "Elements to place in JSON array" }],
  },
  {
    name: "json_object",
    syntax: "json_object(key1, val1, key2, val2, ...)",
    snippet: "json_object('${1:key1}', ${2:val1})",
    desc: "Constructs a JSON object text from key/value pairs.",
    category: "json",
    dialects: ["sqlite"],
    parameters: [
      { name: "key", desc: "Object key name string" },
      { name: "value", desc: "Associated value expression" },
    ],
  },
  {
    name: "json_array_length",
    syntax: "json_array_length(json_doc, [path])",
    snippet: "json_array_length(${1:column})",
    desc: "Returns the number of elements in a JSON array.",
    category: "json",
    dialects: ["sqlite", "duckdb"],
    parameters: [
      { name: "json_doc", desc: "JSON array text" },
      { name: "path", desc: "Optional JSON path to target array" },
    ],
  },
  {
    name: "json_group_array",
    syntax: "json_group_array(expression)",
    snippet: "json_group_array(${1:column})",
    desc: "Aggregate function returning a JSON array composed of values in the group.",
    category: "aggregate",
    dialects: ["sqlite"],
    parameters: [{ name: "expression", desc: "Column values to aggregate into a JSON array" }],
  },
  {
    name: "json_group_object",
    syntax: "json_group_object(key, value)",
    snippet: "json_group_object(${1:key_col}, ${2:val_col})",
    desc: "Aggregate function constructing a JSON object from key and value columns.",
    category: "aggregate",
    dialects: ["sqlite"],
    parameters: [
      { name: "key", desc: "Column with property names" },
      { name: "value", desc: "Column with property values" },
    ],
  },
  {
    name: "group_concat",
    syntax: "group_concat(expression, [separator])",
    snippet: "group_concat(${1:column}, '${2:, }')",
    desc: "Concatenates all non-null values in a group with a separator.",
    category: "aggregate",
    dialects: ["sqlite", "duckdb"],
    parameters: [
      { name: "expression", desc: "Column or string to concatenate" },
      { name: "separator", desc: "Delimiter string (default comma)" },
    ],
  },
  {
    name: "strftime",
    syntax: "strftime(format, timestring, modifier, ...)",
    snippet: "strftime('${1:%Y-%m-%d %H:%M:%S}', ${2:timestamp})",
    desc: "Formats a timestamp according to format specifiers (%Y, %m, %d, %H, %M, %S).",
    category: "date",
    dialects: ["sqlite", "duckdb"],
    parameters: [
      { name: "format", desc: "Format string like '%Y-%m-%d'" },
      { name: "timestring", desc: "Timestamp or date column/expression" },
    ],
  },
  {
    name: "unixepoch",
    syntax: "unixepoch([timestring, modifier, ...])",
    snippet: "unixepoch(${1:timestamp})",
    desc: "Returns seconds since 1970-01-01 00:00:00 UTC (Unix timestamp).",
    category: "date",
    dialects: ["sqlite"],
    parameters: [{ name: "timestring", desc: "Optional date string (defaults to 'now')" }],
  },
  {
    name: "timediff",
    syntax: "timediff(timestring1, timestring2)",
    snippet: "timediff(${1:time1}, ${2:time2})",
    desc: "Returns duration string '+/-YYYY-MM-DD HH:MM:SS.SSS' between two timestamps.",
    category: "date",
    dialects: ["sqlite"],
    parameters: [
      { name: "time1", desc: "First timestamp" },
      { name: "time2", desc: "Second timestamp" },
    ],
  },
  {
    name: "instr",
    syntax: "instr(string, substring)",
    snippet: "instr(${1:string}, '${2:search}')",
    desc: "Finds the 1-based index of the first occurrence of substring in string.",
    category: "string",
    dialects: ["sqlite", "duckdb"],
    parameters: [
      { name: "string", desc: "Text to search in" },
      { name: "substring", desc: "Substring to search for" },
    ],
  },
  {
    name: "substr",
    syntax: "substr(string, start, [length])",
    snippet: "substr(${1:string}, ${2:1}, ${3:length})",
    desc: "Returns a substring starting at 1-based index start for length characters.",
    category: "string",
    dialects: ["sqlite", "duckdb", "couchbase"],
    parameters: [
      { name: "string", desc: "Source string" },
      { name: "start", desc: "1-based starting position" },
      { name: "length", desc: "Optional character length" },
    ],
  },
  {
    name: "printf",
    syntax: "printf(format, arg1, arg2, ...)",
    snippet: "printf('${1:%s: %.2f}', ${2:col1}, ${3:col2})",
    desc: "Returns a formatted string like C's printf.",
    category: "string",
    dialects: ["sqlite", "duckdb"],
    parameters: [
      { name: "format", desc: "Format specifier string" },
      { name: "args", desc: "Values to format" },
    ],
  },
  {
    name: "total",
    syntax: "total(expression)",
    snippet: "total(${1:column})",
    desc: "Floating-point sum that always returns a float (never NULL on empty sets).",
    category: "aggregate",
    dialects: ["sqlite"],
    parameters: [{ name: "expression", desc: "Numeric column or expression" }],
  },
  {
    name: "typeof",
    syntax: "typeof(expression)",
    snippet: "typeof(${1:column})",
    desc: "Returns SQLite storage datatype: 'null', 'integer', 'real', 'text', or 'blob'.",
    category: "system",
    dialects: ["sqlite", "duckdb"],
    parameters: [{ name: "expression", desc: "Value or column to inspect" }],
  },
  {
    name: "iif",
    syntax: "iif(condition, true_val, false_val)",
    snippet: "iif(${1:condition}, ${2:true_val}, ${3:false_val})",
    desc: "Shorthand inline conditional: returns true_val if condition is true, else false_val.",
    category: "system",
    dialects: ["sqlite", "duckdb"],
    parameters: [
      { name: "condition", desc: "Boolean condition" },
      { name: "true_val", desc: "Value if true" },
      { name: "false_val", desc: "Value if false" },
    ],
  },
  {
    name: "random",
    syntax: "random()",
    snippet: "random()",
    desc: "Returns a pseudo-random integer between -9223372036854775808 and +9223372036854775807.",
    category: "math",
    dialects: ["sqlite", "duckdb"],
  },

  // =========================================================================
  // DUCKDB ANALYTICAL & PARQUET / CSV / JSON FUNCTIONS
  // =========================================================================
  {
    name: "read_parquet",
    syntax: "read_parquet('filename.parquet')",
    snippet: "read_parquet('${1:filename.parquet}')",
    desc: "Queries an Apache Parquet file directly with columnar projection and predicate pushdown.",
    category: "table",
    dialects: ["duckdb"],
    parameters: [{ name: "filename", desc: "Path or URL to .parquet file" }],
    example: "SELECT * FROM read_parquet('data.parquet') LIMIT 50;",
  },
  {
    name: "read_csv_auto",
    syntax: "read_csv_auto('filename.csv', [delim=...])",
    snippet: "read_csv_auto('${1:filename.csv}')",
    desc: "Automatically detects delimiter, headers, date formats, and schema of CSV/TSV files.",
    category: "table",
    dialects: ["duckdb"],
    parameters: [{ name: "filename", desc: "Path or virtual name of CSV file" }],
    example: "SELECT * FROM read_csv_auto('sales.csv');",
  },
  {
    name: "read_json_auto",
    syntax: "read_json_auto('filename.json', [format=...])",
    snippet: "read_json_auto('${1:filename.json}')",
    desc: "Automatically infers schema and loads JSON or newline-delimited JSON (NDJSON) files.",
    category: "table",
    dialects: ["duckdb"],
    parameters: [{ name: "filename", desc: "Path to JSON or JSONL file" }],
    example: "SELECT * FROM read_json_auto('events.jsonl');",
  },
  {
    name: "sniff_csv",
    syntax: "sniff_csv('filename.csv')",
    snippet: "sniff_csv('${1:filename.csv}')",
    desc: "Returns table describing dialect, columns, types, and delimiter of a CSV.",
    category: "table",
    dialects: ["duckdb"],
    parameters: [{ name: "filename", desc: "Target CSV filename" }],
  },
  {
    name: "date_trunc",
    syntax: "date_trunc('part', timestamp)",
    snippet: "date_trunc('${1:month}', ${2:timestamp})",
    desc: "Truncates timestamp to specified granularity ('year', 'month', 'day', 'hour', 'minute', 'second').",
    category: "date",
    dialects: ["duckdb", "couchbase"],
    parameters: [
      { name: "part", desc: "Unit: 'year', 'quarter', 'month', 'week', 'day', 'hour', 'minute'" },
      { name: "timestamp", desc: "Timestamp or date column" },
    ],
    example: "SELECT date_trunc('month', created_at), COUNT(*) FROM events GROUP BY 1;",
  },
  {
    name: "date_diff",
    syntax: "date_diff('part', start_date, end_date)",
    snippet: "date_diff('${1:day}', ${2:start_date}, ${3:end_date})",
    desc: "Calculates the difference between two timestamps in specified units.",
    category: "date",
    dialects: ["duckdb", "couchbase"],
    parameters: [
      { name: "part", desc: "Unit ('year', 'month', 'day', 'hour', etc.)" },
      { name: "start_date", desc: "Start date/timestamp" },
      { name: "end_date", desc: "End date/timestamp" },
    ],
  },
  {
    name: "time_bucket",
    syntax: "time_bucket(INTERVAL 'interval', timestamp)",
    snippet: "time_bucket(INTERVAL '${1:5 minutes}', ${2:timestamp})",
    desc: "Groups timestamps into arbitrary fixed-width time buckets (e.g., 5-minute intervals).",
    category: "date",
    dialects: ["duckdb"],
    parameters: [
      { name: "interval", desc: "Bucket size, e.g. INTERVAL '10 minutes'" },
      { name: "timestamp", desc: "Timestamp column" },
    ],
  },
  {
    name: "unnest",
    syntax: "unnest(list_or_array)",
    snippet: "unnest(${1:list_column})",
    desc: "Expands an array, list, or struct into a set of individual rows.",
    category: "array",
    dialects: ["duckdb"],
    parameters: [{ name: "list_or_array", desc: "Array or List column to flatten into rows" }],
    example: "SELECT unnest(tags) AS tag FROM posts;",
  },
  {
    name: "list_transform",
    syntax: "list_transform(list, x -> lambda)",
    snippet: "list_transform(${1:list}, ${2:x} -> ${3:x * 2})",
    desc: "Applies a lambda transformation to every element of a list.",
    category: "array",
    dialects: ["duckdb"],
    parameters: [
      { name: "list", desc: "Source list column" },
      { name: "lambda", desc: "Lambda expression like x -> upper(x)" },
    ],
  },
  {
    name: "list_filter",
    syntax: "list_filter(list, x -> condition)",
    snippet: "list_filter(${1:list}, ${2:x} -> ${3:x > 0})",
    desc: "Filters a list keeping only elements matching the lambda condition.",
    category: "array",
    dialects: ["duckdb"],
    parameters: [
      { name: "list", desc: "Source list column" },
      { name: "condition", desc: "Boolean lambda like x -> x IS NOT NULL" },
    ],
  },
  {
    name: "list_extract",
    syntax: "list_extract(list, index)",
    snippet: "list_extract(${1:list}, ${2:1})",
    desc: "Extracts the element at 1-based index from a list (or list[index]).",
    category: "array",
    dialects: ["duckdb"],
    parameters: [
      { name: "list", desc: "List column" },
      { name: "index", desc: "1-based element index" },
    ],
  },
  {
    name: "arg_max",
    syntax: "arg_max(arg, val)",
    snippet: "arg_max(${1:target_col}, ${2:rank_col})",
    desc: "Returns the value of arg corresponding to the maximum value of val in the group.",
    category: "aggregate",
    dialects: ["duckdb"],
    parameters: [
      { name: "arg", desc: "Column value to return" },
      { name: "val", desc: "Column to maximize" },
    ],
    example: "arg_max(user_name, score)",
  },
  {
    name: "arg_min",
    syntax: "arg_min(arg, val)",
    snippet: "arg_min(${1:target_col}, ${2:rank_col})",
    desc: "Returns the value of arg corresponding to the minimum value of val in the group.",
    category: "aggregate",
    dialects: ["duckdb"],
    parameters: [
      { name: "arg", desc: "Column value to return" },
      { name: "val", desc: "Column to minimize" },
    ],
  },
  {
    name: "approx_count_distinct",
    syntax: "approx_count_distinct(expression)",
    snippet: "approx_count_distinct(${1:column})",
    desc: "HyperLogLog approximate distinct count for massive datasets with 1-2% error.",
    category: "aggregate",
    dialects: ["duckdb"],
    parameters: [{ name: "expression", desc: "Column to count uniquely" }],
  },
  {
    name: "quantile_cont",
    syntax: "quantile_cont(expression, percentile)",
    snippet: "quantile_cont(${1:column}, ${2:0.95})",
    desc: "Continuous percentile calculation (e.g. 0.5 for median, 0.95 for p95, 0.99 for p99).",
    category: "aggregate",
    dialects: ["duckdb"],
    parameters: [
      { name: "expression", desc: "Numeric column" },
      { name: "percentile", desc: "Percentile between 0.0 and 1.0" },
    ],
  },
  {
    name: "median",
    syntax: "median(expression)",
    snippet: "median(${1:column})",
    desc: "Returns the exact median (50th percentile) of a numeric column.",
    category: "aggregate",
    dialects: ["duckdb", "couchbase"],
    parameters: [{ name: "expression", desc: "Numeric column" }],
  },
  {
    name: "stddev",
    syntax: "stddev(expression)",
    snippet: "stddev(${1:column})",
    desc: "Calculates the statistical sample standard deviation.",
    category: "aggregate",
    dialects: ["duckdb", "couchbase"],
    parameters: [{ name: "expression", desc: "Numeric column" }],
  },
  {
    name: "regexp_matches",
    syntax: "regexp_matches(string, pattern)",
    snippet: "regexp_matches(${1:string}, '${2:^[a-z]+$}')",
    desc: "Returns true if string matches regular expression pattern.",
    category: "string",
    dialects: ["duckdb"],
    parameters: [
      { name: "string", desc: "Target string" },
      { name: "pattern", desc: "Regex pattern" },
    ],
  },
  {
    name: "regexp_replace",
    syntax: "regexp_replace(string, pattern, replacement, [flags])",
    snippet: "regexp_replace(${1:string}, '${2:pattern}', '${3:replacement}')",
    desc: "Replaces text matching a regex pattern with replacement.",
    category: "string",
    dialects: ["duckdb", "couchbase"],
    parameters: [
      { name: "string", desc: "Input text" },
      { name: "pattern", desc: "Regex pattern to match" },
      { name: "replacement", desc: "Replacement string" },
    ],
  },
  {
    name: "regexp_extract",
    syntax: "regexp_extract(string, pattern, [group_index])",
    snippet: "regexp_extract(${1:string}, '${2:(\\d+)}', ${3:1})",
    desc: "Extracts regex capture group from string.",
    category: "string",
    dialects: ["duckdb"],
    parameters: [
      { name: "string", desc: "Input text" },
      { name: "pattern", desc: "Regex with capture groups" },
      { name: "group_index", desc: "Optional group index (default 0 for whole match)" },
    ],
  },
  {
    name: "generate_series",
    syntax: "generate_series(start, stop, [step])",
    snippet: "generate_series(${1:1}, ${2:100})",
    desc: "Generates table of sequence numbers or timestamps.",
    category: "table",
    dialects: ["duckdb"],
    parameters: [
      { name: "start", desc: "Start number or date" },
      { name: "stop", desc: "End number or date" },
    ],
  },
  {
    name: "duckdb_functions",
    syntax: "duckdb_functions()",
    snippet: "duckdb_functions()",
    desc: "System view listing all available built-in functions in DuckDB.",
    category: "system",
    dialects: ["duckdb"],
  },

  // =========================================================================
  // COUCHBASE (N1QL / SQL++) FUNCTIONS
  // =========================================================================
  {
    name: "META",
    syntax: "META([keyspace])",
    snippet: "META().id",
    desc: "Returns metadata for a Couchbase document, including document key (.id) and CAS (.cas).",
    category: "system",
    dialects: ["couchbase"],
    parameters: [{ name: "keyspace", desc: "Optional bucket or keyspace alias" }],
    example: "SELECT META().id, name FROM `travel-sample`._default.users;",
  },
  {
    name: "ARRAY_AGG",
    syntax: "ARRAY_AGG(expression)",
    snippet: "ARRAY_AGG(${1:column})",
    desc: "Aggregates values into a JSON array for the current grouping in N1QL.",
    category: "aggregate",
    dialects: ["couchbase"],
    parameters: [{ name: "expression", desc: "Field or document expression" }],
  },
  {
    name: "ARRAY_CONCAT",
    syntax: "ARRAY_CONCAT(array1, array2)",
    snippet: "ARRAY_CONCAT(${1:arr1}, ${2:arr2})",
    desc: "Concatenates two JSON arrays into a single array.",
    category: "array",
    dialects: ["couchbase"],
    parameters: [
      { name: "array1", desc: "First JSON array" },
      { name: "array2", desc: "Second JSON array" },
    ],
  },
  {
    name: "ARRAY_CONTAINS",
    syntax: "ARRAY_CONTAINS(array, value)",
    snippet: "ARRAY_CONTAINS(${1:array}, ${2:val})",
    desc: "Returns true if array contains value.",
    category: "array",
    dialects: ["couchbase"],
    parameters: [
      { name: "array", desc: "Target JSON array" },
      { name: "value", desc: "Value to search for" },
    ],
  },
  {
    name: "ARRAY_COUNT",
    syntax: "ARRAY_COUNT(array)",
    snippet: "ARRAY_COUNT(${1:array})",
    desc: "Returns the number of non-null and non-missing elements in the array.",
    category: "array",
    dialects: ["couchbase"],
    parameters: [{ name: "array", desc: "Target JSON array" }],
  },
  {
    name: "ARRAY_DISTINCT",
    syntax: "ARRAY_DISTINCT(array)",
    snippet: "ARRAY_DISTINCT(${1:array})",
    desc: "Returns a new array containing unique elements from the original array.",
    category: "array",
    dialects: ["couchbase"],
    parameters: [{ name: "array", desc: "Array with duplicate elements" }],
  },
  {
    name: "ARRAY_FLATTEN",
    syntax: "ARRAY_FLATTEN(array, depth)",
    snippet: "ARRAY_FLATTEN(${1:nested_array}, ${2:1})",
    desc: "Flattens nested arrays up to specified depth.",
    category: "array",
    dialects: ["couchbase"],
    parameters: [
      { name: "array", desc: "Nested JSON array" },
      { name: "depth", desc: "Flattening depth integer" },
    ],
  },
  {
    name: "OBJECT_NAMES",
    syntax: "OBJECT_NAMES(object)",
    snippet: "OBJECT_NAMES(${1:doc})",
    desc: "Returns a string array of top-level field names within a JSON object.",
    category: "object",
    dialects: ["couchbase"],
    parameters: [{ name: "object", desc: "JSON document or object" }],
  },
  {
    name: "OBJECT_VALUES",
    syntax: "OBJECT_VALUES(object)",
    snippet: "OBJECT_VALUES(${1:doc})",
    desc: "Returns an array containing all property values of a JSON object.",
    category: "object",
    dialects: ["couchbase"],
    parameters: [{ name: "object", desc: "JSON document or object" }],
  },
  {
    name: "OBJECT_PAIRS",
    syntax: "OBJECT_PAIRS(object)",
    snippet: "OBJECT_PAIRS(${1:doc})",
    desc: "Returns an array of {name, val} objects representing key-value pairs in the object.",
    category: "object",
    dialects: ["couchbase"],
    parameters: [{ name: "object", desc: "JSON document or object" }],
  },
  {
    name: "OBJECT_ADD",
    syntax: "OBJECT_ADD(object, field, value)",
    snippet: "OBJECT_ADD(${1:doc}, '${2:field}', ${3:value})",
    desc: "Adds a new field and value to a JSON object.",
    category: "object",
    dialects: ["couchbase"],
    parameters: [
      { name: "object", desc: "Target JSON object" },
      { name: "field", desc: "New attribute name" },
      { name: "value", desc: "Attribute value" },
    ],
  },
  {
    name: "MILLIS_TO_STR",
    syntax: "MILLIS_TO_STR(epoch_millis, [format])",
    snippet: "MILLIS_TO_STR(${1:timestamp_ms})",
    desc: "Converts Unix epoch milliseconds to an ISO-8601 UTC date string.",
    category: "date",
    dialects: ["couchbase"],
    parameters: [
      { name: "epoch_millis", desc: "Timestamp in milliseconds" },
      { name: "format", desc: "Optional format string" },
    ],
  },
  {
    name: "STR_TO_MILLIS",
    syntax: "STR_TO_MILLIS(date_string)",
    snippet: "STR_TO_MILLIS(${1:iso_date_string})",
    desc: "Converts an ISO-8601 date string to Unix epoch milliseconds.",
    category: "date",
    dialects: ["couchbase"],
    parameters: [{ name: "date_string", desc: "ISO-8601 date text (e.g. '2026-10-20T12:00:00Z')" }],
  },
  {
    name: "NOW_MILLIS",
    syntax: "NOW_MILLIS()",
    snippet: "NOW_MILLIS()",
    desc: "Returns the current UTC timestamp in milliseconds.",
    category: "date",
    dialects: ["couchbase"],
  },
  {
    name: "NOW_STR",
    syntax: "NOW_STR()",
    snippet: "NOW_STR()",
    desc: "Returns the current date and time as an ISO-8601 formatted UTC string.",
    category: "date",
    dialects: ["couchbase"],
  },
  {
    name: "REGEXP_CONTAINS",
    syntax: "REGEXP_CONTAINS(expression, pattern)",
    snippet: "REGEXP_CONTAINS(${1:string}, '${2:regex}')",
    desc: "Returns true if the string matches or contains the regular expression pattern.",
    category: "string",
    dialects: ["couchbase"],
    parameters: [
      { name: "expression", desc: "String field to check" },
      { name: "pattern", desc: "Regex pattern string" },
    ],
  },
  {
    name: "TONUMBER",
    syntax: "TONUMBER(expression)",
    snippet: "TONUMBER(${1:value})",
    desc: "Parses and converts a string or boolean into a numeric value.",
    category: "system",
    dialects: ["couchbase"],
    parameters: [{ name: "expression", desc: "Value to convert to number" }],
  },
  {
    name: "TOSTRING",
    syntax: "TOSTRING(expression)",
    snippet: "TOSTRING(${1:value})",
    desc: "Converts a value of any data type to string.",
    category: "system",
    dialects: ["couchbase"],
    parameters: [{ name: "expression", desc: "Value to convert to string" }],
  },
  {
    name: "TOARRAY",
    syntax: "TOARRAY(expression)",
    snippet: "TOARRAY(${1:value})",
    desc: "Wraps a scalar value in an array, returns array as-is, or returns empty array on null.",
    category: "array",
    dialects: ["couchbase"],
    parameters: [{ name: "expression", desc: "Input expression" }],
  },
  {
    name: "IFMISSING",
    syntax: "IFMISSING(val1, val2, ...)",
    snippet: "IFMISSING(${1:field}, ${2:default})",
    desc: "Returns the first non-MISSING value among its arguments.",
    category: "system",
    dialects: ["couchbase"],
    parameters: [
      { name: "val1", desc: "Primary field that might be MISSING in JSON" },
      { name: "val2", desc: "Fallback value" },
    ],
  },
  {
    name: "IFNULL",
    syntax: "IFNULL(val1, val2, ...)",
    snippet: "IFNULL(${1:field}, ${2:default})",
    desc: "Returns the first non-NULL value among its arguments (ignoring MISSING).",
    category: "system",
    dialects: ["couchbase"],
    parameters: [
      { name: "val1", desc: "Primary field" },
      { name: "val2", desc: "Fallback value" },
    ],
  },
  {
    name: "IFMISSINGORNULL",
    syntax: "IFMISSINGORNULL(val1, val2, ...)",
    snippet: "IFMISSINGORNULL(${1:field}, ${2:default})",
    desc: "Returns the first argument that is neither NULL nor MISSING.",
    category: "system",
    dialects: ["couchbase"],
    parameters: [
      { name: "val1", desc: "Field to check" },
      { name: "val2", desc: "Fallback value" },
    ],
  },
  {
    name: "NVL",
    syntax: "NVL(expr1, expr2)",
    snippet: "NVL(${1:expr1}, ${2:expr2})",
    desc: "Oracle/Couchbase synonym for IFNULL; returns expr1 if not null, otherwise expr2.",
    category: "system",
    dialects: ["couchbase"],
    parameters: [
      { name: "expr1", desc: "Primary value" },
      { name: "expr2", desc: "Value to return if expr1 is null" },
    ],
  },
  {
    name: "ISMISSING",
    syntax: "ISMISSING(expression)",
    snippet: "ISMISSING(${1:field})",
    desc: "Returns true if the field does not exist in the JSON document.",
    category: "system",
    dialects: ["couchbase"],
    parameters: [{ name: "expression", desc: "Field to test for presence in document" }],
  },
  {
    name: "ISVALUED",
    syntax: "ISVALUED(expression)",
    snippet: "ISVALUED(${1:field})",
    desc: "Returns true if the field exists and is neither NULL nor MISSING.",
    category: "system",
    dialects: ["couchbase"],
    parameters: [{ name: "expression", desc: "Field expression" }],
  },

  // =========================================================================
  // WINDOW FUNCTIONS (Common to SQLite, DuckDB, Couchbase)
  // =========================================================================
  {
    name: "ROW_NUMBER",
    syntax: "ROW_NUMBER() OVER ([PARTITION BY ...] ORDER BY ...)",
    snippet: "ROW_NUMBER() OVER (${1:ORDER BY id})",
    desc: "Assigns a sequential 1-based integer to each row within the partition.",
    category: "window",
    dialects: ["all"],
  },
  {
    name: "RANK",
    syntax: "RANK() OVER ([PARTITION BY ...] ORDER BY ...)",
    snippet: "RANK() OVER (ORDER BY ${1:score} DESC)",
    desc: "Assigns rank with gaps for tie values within the partition.",
    category: "window",
    dialects: ["all"],
  },
  {
    name: "DENSE_RANK",
    syntax: "DENSE_RANK() OVER ([PARTITION BY ...] ORDER BY ...)",
    snippet: "DENSE_RANK() OVER (ORDER BY ${1:score} DESC)",
    desc: "Assigns rank without gaps for tie values within the partition.",
    category: "window",
    dialects: ["all"],
  },
  {
    name: "NTILE",
    syntax: "NTILE(num_buckets) OVER ([PARTITION BY ...] ORDER BY ...)",
    snippet: "NTILE(${1:4}) OVER (ORDER BY ${2:score})",
    desc: "Divides partition rows into num_buckets roughly equal groups.",
    category: "window",
    dialects: ["all"],
    parameters: [
      {
        name: "num_buckets",
        desc: "Positive integer number of buckets (e.g. 4 for quartiles, 10 for deciles)",
      },
    ],
  },
  {
    name: "LAG",
    syntax: "LAG(expression, [offset], [default]) OVER ([PARTITION BY ...] ORDER BY ...)",
    snippet: "LAG(${1:col}, ${2:1}) OVER (${3:ORDER BY date})",
    desc: "Accesses data from a preceding row at a given physical offset within the partition.",
    category: "window",
    dialects: ["all"],
    parameters: [
      { name: "expression", desc: "Column to retrieve from prior row" },
      { name: "offset", desc: "Number of rows prior (default 1)" },
    ],
  },
  {
    name: "LEAD",
    syntax: "LEAD(expression, [offset], [default]) OVER ([PARTITION BY ...] ORDER BY ...)",
    snippet: "LEAD(${1:col}, ${2:1}) OVER (${3:ORDER BY date})",
    desc: "Accesses data from a subsequent row at a given physical offset within the partition.",
    category: "window",
    dialects: ["all"],
    parameters: [
      { name: "expression", desc: "Column to retrieve from following row" },
      { name: "offset", desc: "Number of rows ahead (default 1)" },
    ],
  },
  {
    name: "FIRST_VALUE",
    syntax: "FIRST_VALUE(expression) OVER ([PARTITION BY ...] ORDER BY ...)",
    snippet: "FIRST_VALUE(${1:col}) OVER (${2:PARTITION BY group_id ORDER BY date})",
    desc: "Returns the expression evaluated at the first row of the window frame.",
    category: "window",
    dialects: ["all"],
    parameters: [{ name: "expression", desc: "Target column" }],
  },
  {
    name: "LAST_VALUE",
    syntax: "LAST_VALUE(expression) OVER ([PARTITION BY ...] ORDER BY ...)",
    snippet: "LAST_VALUE(${1:col}) OVER (${2:PARTITION BY group_id ORDER BY date})",
    desc: "Returns the expression evaluated at the last row of the window frame.",
    category: "window",
    dialects: ["all"],
    parameters: [{ name: "expression", desc: "Target column" }],
  },

  // =========================================================================
  // POSTGRESQL SPECIFIC FUNCTIONS
  // =========================================================================
  {
    name: "GEN_RANDOM_UUID",
    syntax: "GEN_RANDOM_UUID()",
    snippet: "GEN_RANDOM_UUID()",
    desc: "Generates a version 4 (random) UUID.",
    category: "system",
    dialects: ["postgres"],
  },
  {
    name: "JSONB_BUILD_OBJECT",
    syntax: "JSONB_BUILD_OBJECT(key, value [, ...])",
    snippet: "JSONB_BUILD_OBJECT('${1:key}', ${2:value})",
    desc: "Builds a JSONB object from a variable argument list of alternating keys and values.",
    category: "json",
    dialects: ["postgres"],
  },
  {
    name: "JSONB_BUILD_ARRAY",
    syntax: "JSONB_BUILD_ARRAY(val1 [, ...])",
    snippet: "JSONB_BUILD_ARRAY(${1:val})",
    desc: "Builds a JSONB array from a variable argument list of values.",
    category: "json",
    dialects: ["postgres"],
  },
  {
    name: "JSONB_EXTRACT_PATH",
    syntax: "JSONB_EXTRACT_PATH(jsonb, path_elem [, ...])",
    snippet: "JSONB_EXTRACT_PATH(${1:jsonb_col}, '${2:key}')",
    desc: "Extracts a nested JSONB sub-object at the specified path.",
    category: "json",
    dialects: ["postgres"],
  },
  {
    name: "DATE_TRUNC",
    syntax: "DATE_TRUNC('precision', timestamp)",
    snippet: "DATE_TRUNC('${1:day}', ${2:timestamp_col})",
    desc: "Truncates timestamp to specified precision ('year', 'month', 'day', 'hour', 'minute', 'second').",
    category: "date",
    dialects: ["postgres", "duckdb"],
  },
  {
    name: "STRING_AGG",
    syntax: "STRING_AGG(expression, delimiter [ORDER BY ...])",
    snippet: "STRING_AGG(${1:col}, '${2:, '})",
    desc: "Concatenates non-null values into a string, separated by delimiter.",
    category: "aggregate",
    dialects: ["postgres", "duckdb", "mssql"],
  },
  {
    name: "UNNEST",
    syntax: "UNNEST(array)",
    snippet: "UNNEST(${1:array_col})",
    desc: "Expands an array into a set of rows.",
    category: "table",
    dialects: ["postgres", "duckdb"],
  },

  // =========================================================================
  // ORACLE SPECIFIC FUNCTIONS
  // =========================================================================
  {
    name: "NVL",
    syntax: "NVL(expr1, expr2)",
    snippet: "NVL(${1:expr1}, ${2:expr2})",
    desc: "Replaces null with a specified value if expr1 is null.",
    category: "system",
    dialects: ["oracle"],
  },
  {
    name: "NVL2",
    syntax: "NVL2(expr1, expr2, expr3)",
    snippet: "NVL2(${1:expr1}, ${2:value_if_not_null}, ${3:value_if_null})",
    desc: "Returns expr2 if expr1 is not null; returns expr3 if expr1 is null.",
    category: "system",
    dialects: ["oracle"],
  },
  {
    name: "DECODE",
    syntax: "DECODE(value, if1, then1, [if2, then2, ...], default)",
    snippet: "DECODE(${1:col}, ${2:search}, ${3:result}, ${4:default})",
    desc: "Oracle procedural if-then-else comparison function.",
    category: "system",
    dialects: ["oracle"],
  },
  {
    name: "LISTAGG",
    syntax:
      "LISTAGG(measure_expr [, 'delimiter'] [listagg_overflow_clause]) WITHIN GROUP (order_by_clause)",
    snippet: "LISTAGG(${1:col}, '${2:, }') WITHIN GROUP (ORDER BY ${1:col})",
    desc: "Aggregates a set of string values within each group specified in the order by clause.",
    category: "aggregate",
    dialects: ["oracle"],
  },
  {
    name: "SYS_GUID",
    syntax: "SYS_GUID()",
    snippet: "SYS_GUID()",
    desc: "Generates and returns a globally unique identifier (RAW 16-byte value).",
    category: "system",
    dialects: ["oracle"],
  },

  // =========================================================================
  // MSSQL (T-SQL) SPECIFIC FUNCTIONS
  // =========================================================================
  {
    name: "ISNULL",
    syntax: "ISNULL(check_expression, replacement_value)",
    snippet: "ISNULL(${1:col}, ${2:replacement})",
    desc: "Replaces NULL with the specified replacement value.",
    category: "system",
    dialects: ["mssql"],
  },
  {
    name: "NEWID",
    syntax: "NEWID()",
    snippet: "NEWID()",
    desc: "Generates a unique value of type uniqueidentifier.",
    category: "system",
    dialects: ["mssql"],
  },
  {
    name: "DATEADD",
    syntax: "DATEADD(datepart, number, date)",
    snippet: "DATEADD(${1:day}, ${2:1}, ${3:getdate()})",
    desc: "Adds a specified number value to a specified datepart of an input date.",
    category: "date",
    dialects: ["mssql"],
  },
  {
    name: "DATEDIFF",
    syntax: "DATEDIFF(datepart, startdate, enddate)",
    snippet: "DATEDIFF(${1:day}, ${2:start_date}, ${3:end_date})",
    desc: "Returns the count of the specified datepart boundaries crossed between startdate and enddate.",
    category: "date",
    dialects: ["mssql"],
  },
  {
    name: "GETDATE",
    syntax: "GETDATE()",
    snippet: "GETDATE()",
    desc: "Returns the current database system timestamp as a datetime value without the database timezone offset.",
    category: "date",
    dialects: ["mssql"],
  },
  // =========================================================================
  // MYSQL & MARIADB SPECIFIC FUNCTIONS
  // =========================================================================
  {
    name: "IFNULL",
    syntax: "IFNULL(expression, alt_value)",
    snippet: "IFNULL(${1:expression}, ${2:alt_value})",
    desc: "Returns alt_value if expression is NULL, otherwise returns expression.",
    category: "system",
    dialects: ["mysql", "mariadb"],
    parameters: [
      { name: "expression", desc: "Value to test for null" },
      { name: "alt_value", desc: "Fallback value if null" },
    ],
  },
  {
    name: "GROUP_CONCAT",
    syntax: "GROUP_CONCAT([DISTINCT] expr [,expr ...] [ORDER BY ...] [SEPARATOR str_val])",
    snippet: "GROUP_CONCAT(${1:column} SEPARATOR ', ')",
    desc: "Returns a string result with the concatenated non-NULL values from a group.",
    category: "aggregate",
    dialects: ["mysql", "mariadb"],
    parameters: [{ name: "column", desc: "Expression or column to aggregate" }],
  },
  {
    name: "CONCAT_WS",
    syntax: "CONCAT_WS(separator, str1, str2, ...)",
    snippet: "CONCAT_WS(${1:', '}, ${2:str1}, ${3:str2})",
    desc: "Concatenate with separator. The first argument is the separator for the rest of the arguments.",
    category: "string",
    dialects: ["mysql", "mariadb"],
  },
];

// O(1) case-insensitive index for fast signature lookups
export const SQL_FUNCTION_MAP = new Map<string, SqlFunctionDef>();
for (const fn of SQL_FUNCTION_CATALOG) {
  SQL_FUNCTION_MAP.set(fn.name.toLowerCase(), fn);
}

/**
 * Returns functions relevant to the current database dialect.
 * If dialect is "all", returns all cataloged functions.
 */
export function getFunctionsForDialect(dialect: SqlDialect = "all"): SqlFunctionDef[] {
  if (dialect === "all") return SQL_FUNCTION_CATALOG;

  // Exact dialect match or universal ("all") functions
  return SQL_FUNCTION_CATALOG.filter(
    (fn) => fn.dialects.includes("all") || fn.dialects.includes(dialect),
  );
}
