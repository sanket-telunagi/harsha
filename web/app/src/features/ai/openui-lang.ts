/**
 * openui-lang.ts
 * Streaming-first parser and AST resolver for OpenUI Lang.
 */

export type OpenUIAction = {
  type: "action";
  name: "ToAssistant" | "Navigate" | string;
  payload: unknown;
};

export type OpenUIComponentNode = {
  type: "component";
  component: string;
  args: unknown[];
  kwargs: Record<string, unknown>;
};

export type OpenUIRef = {
  type: "ref";
  id: string;
};

export type RawOpenUIValue =
  | string
  | number
  | boolean
  | null
  | OpenUIAction
  | OpenUIComponentNode
  | OpenUIRef
  | RawOpenUIValue[];

export type OpenUIAst = {
  declarations: Map<string, RawOpenUIValue>;
  errors: string[];
};

class SimpleScanner {
  private pos = 0;
  constructor(private src: string) {}

  eof(): boolean {
    return this.pos >= this.src.length;
  }

  peek(): string {
    return this.src[this.pos] || "";
  }

  next(): string {
    return this.src[this.pos++] || "";
  }

  skipWhitespace(): void {
    while (!this.eof() && /\s/.test(this.peek())) {
      this.pos++;
    }
  }

  parseValue(): RawOpenUIValue {
    this.skipWhitespace();
    if (this.eof()) return null;

    const char = this.peek();

    // String literal
    if (char === '"' || char === "'") {
      const quote = this.next();
      let str = "";
      while (!this.eof()) {
        const c = this.next();
        if (c === quote) break;
        if (c === "\\") {
          str += this.next();
        } else {
          str += c;
        }
      }
      return str;
    }

    // Array literal
    if (char === "[") {
      this.next(); // skip '['
      const items: RawOpenUIValue[] = [];
      while (!this.eof()) {
        const loopStartPos = this.pos;
        this.skipWhitespace();
        if (this.peek() === "]") {
          this.next();
          return items;
        }
        items.push(this.parseValue());
        this.skipWhitespace();
        if (this.peek() === ",") {
          this.next();
        } else if (this.peek() === "]") {
          this.next();
          return items;
        } else if (this.eof()) {
          break;
        } else if (this.pos === loopStartPos) {
          this.next();
        }
      }
      return items;
    }

    // Action decorator @ActionName(...)
    if (char === "@") {
      this.next(); // skip '@'
      let actionName = "";
      while (!this.eof() && /[A-Za-z0-9_]/.test(this.peek())) {
        actionName += this.next();
      }
      this.skipWhitespace();
      let payload: unknown = null;
      if (this.peek() === "(") {
        this.next(); // skip '('
        payload = this.parseValue();
        this.skipWhitespace();
        if (this.peek() === ")") this.next();
      }
      return { type: "action", name: actionName, payload };
    }

    // Number or boolean
    let token = "";
    while (!this.eof() && !/[,\s()[\]{}:]/.test(this.peek())) {
      token += this.next();
    }

    if (token === "true") return true;
    if (token === "false") return false;
    if (token === "null") return null;
    if (!isNaN(Number(token)) && token !== "") return Number(token);

    this.skipWhitespace();
    // Component invocation: Name(...)
    if (this.peek() === "(") {
      this.next(); // skip '('
      const args: RawOpenUIValue[] = [];
      const kwargs: Record<string, RawOpenUIValue> = {};

      while (!this.eof()) {
        const loopStartPos = this.pos;
        this.skipWhitespace();
        if (this.peek() === ")") {
          this.next();
          return { type: "component", component: token, args, kwargs };
        }

        // Check if keyword arg: key: val
        const checkpoint = this.pos;
        let possibleKey = "";
        while (!this.eof() && /[A-Za-z0-9_]/.test(this.peek())) {
          possibleKey += this.next();
        }
        this.skipWhitespace();
        if (possibleKey && this.peek() === ":") {
          this.next(); // skip ':'
          kwargs[possibleKey] = this.parseValue();
        } else {
          this.pos = checkpoint;
          args.push(this.parseValue());
        }

        this.skipWhitespace();
        if (this.peek() === ",") {
          this.next();
        } else if (this.peek() === ")") {
          this.next();
          return { type: "component", component: token, args, kwargs };
        } else if (this.eof()) {
          break;
        } else if (this.pos === loopStartPos) {
          this.next();
        }
      }
      return { type: "component", component: token, args, kwargs };
    }

    if (token === "" && !this.eof()) {
      const badChar = this.next();
      return { type: "ref", id: badChar };
    }

    // Reference identifier
    return { type: "ref", id: token };
  }
}

/**
 * Parse an OpenUI Lang script line-by-line into an AST.
 */
export function parseOpenUILang(source: string): OpenUIAst {
  const declarations = new Map<string, RawOpenUIValue>();
  const errors: string[] = [];

  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]?.trim();
    if (!line) continue;

    // Remove comments
    if (line.startsWith("//") || line.startsWith("#")) continue;
    const commentIdx = line.indexOf("//");
    if (commentIdx > 0) line = line.substring(0, commentIdx).trim();

    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;

    const id = line.substring(0, eqIdx).trim();
    const expr = line.substring(eqIdx + 1).trim();

    if (!id || !expr) continue;

    try {
      const scanner = new SimpleScanner(expr);
      const val = scanner.parseValue();
      declarations.set(id, val);
    } catch (err) {
      errors.push(`Line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { declarations, errors };
}

/**
 * Recursively resolve references in the AST starting from the root identifier.
 */
export function resolveOpenUIAst(
  ast: OpenUIAst,
  rootId = "root",
  visited = new Set<string>(),
): OpenUIComponentNode | null {
  const rootRaw = ast.declarations.get(rootId);
  if (!rootRaw) return null;

  function resolveValue(val: RawOpenUIValue): unknown {
    if (val === null || val === undefined) return null;
    if (typeof val !== "object") return val;

    if (Array.isArray(val)) {
      return val.map((item) => resolveValue(item));
    }

    if ("type" in val) {
      if (val.type === "ref") {
        if (visited.has(val.id)) return null; // cycle prevention
        visited.add(val.id);
        const resolved = ast.declarations.get(val.id);
        const result = resolved ? resolveValue(resolved) : null;
        visited.delete(val.id);
        return result;
      }
      if (val.type === "action") {
        return val;
      }
      if (val.type === "component") {
        const comp = val as OpenUIComponentNode;
        return {
          type: "component",
          component: comp.component,
          args: comp.args.map((a) => resolveValue(a as RawOpenUIValue)),
          kwargs: Object.fromEntries(
            Object.entries(comp.kwargs).map(([k, v]) => [k, resolveValue(v as RawOpenUIValue)]),
          ),
        };
      }
    }
    return val;
  }

  visited.add(rootId);
  const resolved = resolveValue(rootRaw);
  visited.delete(rootId);

  if (resolved && typeof resolved === "object" && (resolved as any).type === "component") {
    return resolved as OpenUIComponentNode;
  }
  return null;
}
