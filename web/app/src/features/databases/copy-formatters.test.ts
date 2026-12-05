import { describe, expect, it } from "bun:test";
import {
  cellToCsvField,
  cellToSqlLiteral,
  cellToTsvField,
  formatAsCsv,
  formatAsHtmlTable,
  formatAsJsonKeyValue,
  formatAsJsonMatrix,
  formatAsJsonObjects,
  formatAsMarkdownTable,
  formatAsSqlInClause,
  formatAsSqlInsert,
  formatAsSqlValues,
  formatAsTsv,
  inferTableNameFromQuery,
} from "./copy-formatters";

describe("cellToSqlLiteral", () => {
  it("handles null and undefined", () => {
    expect(cellToSqlLiteral(null)).toBe("NULL");
    expect(cellToSqlLiteral(undefined as any)).toBe("NULL");
  });

  it("handles booleans", () => {
    expect(cellToSqlLiteral(true)).toBe("TRUE");
    expect(cellToSqlLiteral(false)).toBe("FALSE");
  });

  it("handles numbers", () => {
    expect(cellToSqlLiteral(42)).toBe("42");
    expect(cellToSqlLiteral(3.14159)).toBe("3.14159");
    expect(cellToSqlLiteral(-100)).toBe("-100");
    expect(cellToSqlLiteral(NaN)).toBe("NULL");
  });

  it("handles strings with quote escaping", () => {
    expect(cellToSqlLiteral("hello")).toBe("'hello'");
    expect(cellToSqlLiteral("O'Reilly")).toBe("'O''Reilly'");
    expect(cellToSqlLiteral("It''s fine")).toBe("'It''''s fine'");
  });

  it("handles stringified numbers when column kind is numeric", () => {
    expect(cellToSqlLiteral("12345", "Integer")).toBe("12345");
    expect(cellToSqlLiteral("-98.76", "Double")).toBe("-98.76");
  });

  it("handles objects/JSON", () => {
    expect(cellToSqlLiteral({ a: 1, b: "test's" } as any)).toBe('\'{"a":1,"b":"test\'\'s"}\'');
  });
});

describe("CSV and TSV cell formatting", () => {
  it("escapes CSV fields with commas or quotes according to RFC 4180", () => {
    expect(cellToCsvField("simple")).toBe("simple");
    expect(cellToCsvField("has,comma")).toBe('"has,comma"');
    expect(cellToCsvField('has"quotes"')).toBe('"has""quotes"""');
    expect(cellToCsvField("has\nnewline")).toBe('"has\nnewline"');
    expect(cellToCsvField(null)).toBe("");
  });

  it("normalizes newlines and tabs for TSV fields", () => {
    expect(cellToTsvField("simple")).toBe("simple");
    expect(cellToTsvField("line1\nline2")).toBe("line1 line2");
    expect(cellToTsvField("col1\tcol2")).toBe("col1 col2");
    expect(cellToTsvField(null)).toBe("");
  });
});

describe("formatAsTsv and formatAsCsv", () => {
  const cols = [{ name: "id" }, { name: "name" }];
  const data = [
    [1, "Alice"],
    [2, "Bob, Builder"],
  ];

  it("formats TSV with headers", () => {
    const tsv = formatAsTsv(cols, data, true);
    expect(tsv).toBe("id\tname\n1\tAlice\n2\tBob, Builder");
  });

  it("formats TSV without headers for 1x1", () => {
    const tsv = formatAsTsv(cols, [["just text"]], false);
    expect(tsv).toBe("just text");
  });

  it("formats CSV with RFC 4180 quotes", () => {
    const csv = formatAsCsv(cols, data, true);
    expect(csv).toBe('id,name\n1,Alice\n2,"Bob, Builder"');
  });
});

describe("JSON formatters", () => {
  const cols = [{ name: "id" }, { name: "role" }];
  const matrix = [
    [1, "Admin"],
    [2, "Member"],
  ];

  it("formats as array of objects", () => {
    const json = JSON.parse(formatAsJsonObjects(cols, matrix));
    expect(json).toEqual([
      { id: 1, role: "Admin" },
      { id: 2, role: "Member" },
    ]);
  });

  it("formats as 2D matrix", () => {
    const json = JSON.parse(formatAsJsonMatrix(matrix));
    expect(json).toEqual([
      [1, "Admin"],
      [2, "Member"],
    ]);
  });

  it("formats as key-value map", () => {
    const json = JSON.parse(formatAsJsonKeyValue(matrix));
    expect(json).toEqual({
      "1": "Admin",
      "2": "Member",
    });
  });
});

describe("SQL formatters", () => {
  it("formats single-column SQL IN clause with deduplication", () => {
    const cols = [{ name: "id" }];
    const matrix = [[1], [2], [2], [3]];
    const sql = formatAsSqlInClause(cols, matrix, ["Integer"]);
    expect(sql).toBe("IN (1, 2, 3)");
  });

  it("formats multi-column SQL IN tuple clause", () => {
    const cols = [{ name: "dept" }, { name: "role" }];
    const matrix = [
      ["Sales", "Lead"],
      ["Eng", "Dev"],
    ];
    const sql = formatAsSqlInClause(cols, matrix, ["Varchar", "Varchar"]);
    expect(sql).toContain('("dept", "role") IN (');
    expect(sql).toContain("('Sales', 'Lead')");
    expect(sql).toContain("('Eng', 'Dev')");
  });

  it("formats SQL INSERT statements with escaped single quotes", () => {
    const cols = [{ name: "name" }, { name: "bio" }];
    const matrix = [["O'Reilly", "Publisher's note"]];
    const sql = formatAsSqlInsert("users", cols, matrix, ["Varchar", "Varchar"]);
    expect(sql).toContain('INSERT INTO "users" ("name", "bio") VALUES');
    expect(sql).toContain("('O''Reilly', 'Publisher''s note');");
  });

  it("formats SQL VALUES clause", () => {
    const matrix = [
      [10, "Alpha"],
      [20, "Beta"],
    ];
    const sql = formatAsSqlValues(matrix, ["Integer", "Varchar"]);
    expect(sql).toBe("VALUES\n  (10, 'Alpha'),\n  (20, 'Beta')");
  });
});

describe("Markdown and HTML formatters", () => {
  const cols = [{ name: "id" }, { name: "name" }];
  const matrix = [
    [1, "Alice"],
    [2, "Bob | Builder"],
  ];

  it("escapes pipes in Markdown tables", () => {
    const md = formatAsMarkdownTable(cols, matrix, ["Integer", "Varchar"]);
    expect(md).toContain("| id | name |");
    expect(md).toContain("| ---: | :--- |");
    expect(md).toContain("| 1 | Alice |");
    expect(md).toContain("| 2 | Bob \\| Builder |");
  });

  it("generates valid HTML table for clipboard", () => {
    const html = formatAsHtmlTable(cols, matrix);
    expect(html).toContain("<table");
    expect(html).toContain(">id</th>");
    expect(html).toContain(">name</th>");
    expect(html).toContain(">1</td>");
    expect(html).toContain(">Bob | Builder</td>");
  });
});

describe("inferTableNameFromQuery", () => {
  it("extracts table name from simple SELECT", () => {
    expect(inferTableNameFromQuery("SELECT * FROM users;")).toBe("users");
  });

  it("extracts schema-qualified table name", () => {
    expect(inferTableNameFromQuery("SELECT * FROM public.accounts WHERE id = 1")).toBe("accounts");
  });

  it("extracts quoted table names", () => {
    expect(inferTableNameFromQuery('SELECT * FROM "customer_orders"')).toBe("customer_orders");
  });

  it("handles join queries by picking the primary FROM table", () => {
    expect(
      inferTableNameFromQuery("SELECT u.id, o.id FROM users u JOIN orders o ON u.id = o.user_id"),
    ).toBe("users");
  });

  it("falls back to query_results when no FROM is present", () => {
    expect(inferTableNameFromQuery("SELECT 1 + 1;")).toBe("query_results");
    expect(inferTableNameFromQuery("")).toBe("query_results");
  });
});
