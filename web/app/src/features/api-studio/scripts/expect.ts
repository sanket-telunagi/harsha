/** A small Chai-style `expect`, covering the assertions Postman scripts commonly use. */

export class AssertionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssertionError";
  }
}

export function describe(value: unknown): string {
  if (typeof value === "string")
    return JSON.stringify(value.length > 120 ? `${value.slice(0, 120)}…` : value);
  if (typeof value === "number" || typeof value === "boolean" || value == null)
    return String(value);
  if (typeof value === "function") return "[function]";
  if (value instanceof RegExp) return String(value);
  try {
    const text = JSON.stringify(value);
    return text.length > 160 ? `${text.slice(0, 160)}…` : text;
  } catch {
    return Object.prototype.toString.call(value);
  }
}

export function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (value instanceof Date) return "date";
  if (value instanceof RegExp) return "regexp";
  return typeof value;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
}

function lengthOf(value: unknown): number | null {
  if (typeof value === "string" || Array.isArray(value)) return value.length;
  if (value instanceof Map || value instanceof Set) return value.size;
  return null;
}

export class Assertion {
  private negated = false;
  private deep = false;

  constructor(private readonly actual: unknown) {}

  private assert(pass: boolean, message: string, negatedMessage: string): this {
    if (pass === this.negated) throw new AssertionError(this.negated ? negatedMessage : message);
    return this;
  }

  private get subject(): string {
    return describe(this.actual);
  }

  // Language chains.
  get to(): this {
    return this;
  }
  get be(): this {
    return this;
  }
  get been(): this {
    return this;
  }
  get is(): this {
    return this;
  }
  get that(): this {
    return this;
  }
  get which(): this {
    return this;
  }
  get and(): this {
    return this;
  }
  get has(): this {
    return this;
  }
  get have(): this {
    return this;
  }
  get with(): this {
    return this;
  }
  get at(): this {
    return this;
  }
  get of(): this {
    return this;
  }
  get same(): this {
    return this;
  }
  get does(): this {
    return this;
  }
  get all(): this {
    return this;
  }

  get not(): this {
    this.negated = !this.negated;
    return this;
  }

  get deeply(): this {
    this.deep = true;
    return this;
  }

  get ok(): this {
    return this.assert(
      Boolean(this.actual),
      `expected ${this.subject} to be truthy`,
      `expected ${this.subject} to be falsy`,
    );
  }

  get true(): this {
    return this.assert(
      this.actual === true,
      `expected ${this.subject} to be true`,
      `expected ${this.subject} not to be true`,
    );
  }

  get false(): this {
    return this.assert(
      this.actual === false,
      `expected ${this.subject} to be false`,
      `expected ${this.subject} not to be false`,
    );
  }

  get null(): this {
    return this.assert(
      this.actual === null,
      `expected ${this.subject} to be null`,
      `expected ${this.subject} not to be null`,
    );
  }

  get undefined(): this {
    return this.assert(
      this.actual === undefined,
      `expected ${this.subject} to be undefined`,
      `expected ${this.subject} not to be undefined`,
    );
  }

  get NaN(): this {
    return this.assert(
      Number.isNaN(this.actual),
      `expected ${this.subject} to be NaN`,
      `expected ${this.subject} not to be NaN`,
    );
  }

  get exist(): this {
    return this.assert(
      this.actual != null,
      `expected ${this.subject} to exist`,
      `expected ${this.subject} not to exist`,
    );
  }

  get empty(): this {
    const size =
      lengthOf(this.actual) ??
      (typeof this.actual === "object" && this.actual !== null
        ? Object.keys(this.actual).length
        : null);
    if (size === null)
      throw new AssertionError(`expected ${this.subject} to be a string, array, or object`);
    return this.assert(
      size === 0,
      `expected ${this.subject} to be empty`,
      `expected ${this.subject} not to be empty`,
    );
  }

  equal(expected: unknown): this {
    const pass = this.deep ? deepEqual(this.actual, expected) : this.actual === expected;
    return this.assert(
      pass,
      `expected ${this.subject} to equal ${describe(expected)}`,
      `expected ${this.subject} not to equal ${describe(expected)}`,
    );
  }
  equals(expected: unknown): this {
    return this.equal(expected);
  }
  eq(expected: unknown): this {
    return this.equal(expected);
  }

  eql(expected: unknown): this {
    return this.assert(
      deepEqual(this.actual, expected),
      `expected ${this.subject} to deeply equal ${describe(expected)}`,
      `expected ${this.subject} not to deeply equal ${describe(expected)}`,
    );
  }

  private number(name: string): number {
    if (typeof this.actual !== "number")
      throw new AssertionError(`expected ${this.subject} to be a number for ${name}`);
    return this.actual;
  }

  above(limit: number): this {
    return this.assert(
      this.number("above") > limit,
      `expected ${this.subject} to be above ${limit}`,
      `expected ${this.subject} to be at most ${limit}`,
    );
  }
  gt(limit: number): this {
    return this.above(limit);
  }
  greaterThan(limit: number): this {
    return this.above(limit);
  }

  least(limit: number): this {
    return this.assert(
      this.number("least") >= limit,
      `expected ${this.subject} to be at least ${limit}`,
      `expected ${this.subject} to be below ${limit}`,
    );
  }
  gte(limit: number): this {
    return this.least(limit);
  }

  below(limit: number): this {
    return this.assert(
      this.number("below") < limit,
      `expected ${this.subject} to be below ${limit}`,
      `expected ${this.subject} to be at least ${limit}`,
    );
  }
  lt(limit: number): this {
    return this.below(limit);
  }
  lessThan(limit: number): this {
    return this.below(limit);
  }

  most(limit: number): this {
    return this.assert(
      this.number("most") <= limit,
      `expected ${this.subject} to be at most ${limit}`,
      `expected ${this.subject} to be above ${limit}`,
    );
  }
  lte(limit: number): this {
    return this.most(limit);
  }

  within(low: number, high: number): this {
    const value = this.number("within");
    return this.assert(
      value >= low && value <= high,
      `expected ${this.subject} to be within ${low}..${high}`,
      `expected ${this.subject} not to be within ${low}..${high}`,
    );
  }

  closeTo(expected: number, delta: number): this {
    const value = this.number("closeTo");
    return this.assert(
      Math.abs(value - expected) <= delta,
      `expected ${this.subject} to be close to ${expected} ± ${delta}`,
      `expected ${this.subject} not to be close to ${expected} ± ${delta}`,
    );
  }

  a(type: string): this {
    const actualType = typeOf(this.actual);
    const wanted = type.toLowerCase();
    return this.assert(
      actualType === wanted,
      `expected ${this.subject} to be ${/^[aeiou]/.test(wanted) ? "an" : "a"} ${wanted}`,
      `expected ${this.subject} not to be ${/^[aeiou]/.test(wanted) ? "an" : "a"} ${wanted}`,
    );
  }
  an(type: string): this {
    return this.a(type);
  }

  instanceOf(type: abstract new (...args: never[]) => unknown): this {
    return this.assert(
      this.actual instanceof type,
      `expected ${this.subject} to be an instance of ${type.name}`,
      `expected ${this.subject} not to be an instance of ${type.name}`,
    );
  }

  include(expected: unknown): this {
    let pass: boolean;
    if (typeof this.actual === "string") {
      pass = this.actual.includes(String(expected));
    } else if (Array.isArray(this.actual)) {
      pass = this.actual.some((item) =>
        this.deep ? deepEqual(item, expected) : item === expected,
      );
    } else if (
      typeof this.actual === "object" &&
      this.actual !== null &&
      typeof expected === "object" &&
      expected !== null
    ) {
      const subject = this.actual as Record<string, unknown>;
      pass = Object.entries(expected).every(([key, value]) =>
        this.deep ? deepEqual(subject[key], value) : subject[key] === value,
      );
    } else {
      throw new AssertionError(`expected ${this.subject} to be a string, array, or object`);
    }
    return this.assert(
      pass,
      `expected ${this.subject} to include ${describe(expected)}`,
      `expected ${this.subject} not to include ${describe(expected)}`,
    );
  }
  includes(expected: unknown): this {
    return this.include(expected);
  }
  contain(expected: unknown): this {
    return this.include(expected);
  }
  contains(expected: unknown): this {
    return this.include(expected);
  }

  string(expected: string): this {
    if (typeof this.actual !== "string")
      throw new AssertionError(`expected ${this.subject} to be a string`);
    return this.include(expected);
  }

  property(name: string, ...value: [unknown?]): Assertion {
    const subject = this.actual;
    const has = subject != null && typeof subject === "object" && name in subject;
    if (value.length === 0) {
      this.assert(
        has,
        `expected ${this.subject} to have property ${describe(name)}`,
        `expected ${this.subject} not to have property ${describe(name)}`,
      );
      return new Assertion(has ? (subject as Record<string, unknown>)[name] : undefined);
    }
    const actualValue = has ? (subject as Record<string, unknown>)[name] : undefined;
    const pass = has && (this.deep ? deepEqual(actualValue, value[0]) : actualValue === value[0]);
    this.assert(
      pass,
      `expected ${this.subject} to have property ${describe(name)} of ${describe(value[0])}, but got ${describe(actualValue)}`,
      `expected ${this.subject} not to have property ${describe(name)} of ${describe(value[0])}`,
    );
    return new Assertion(actualValue);
  }

  lengthOf(expected: number): this {
    const size = lengthOf(this.actual);
    if (size === null) throw new AssertionError(`expected ${this.subject} to have a length`);
    return this.assert(
      size === expected,
      `expected ${this.subject} to have length ${expected} but got ${size}`,
      `expected ${this.subject} not to have length ${expected}`,
    );
  }

  keys(...expected: (string | string[])[]): this {
    const wanted = expected.flat();
    if (typeof this.actual !== "object" || this.actual === null)
      throw new AssertionError(`expected ${this.subject} to be an object`);
    const actualKeys = Object.keys(this.actual).sort();
    const pass =
      actualKeys.length === wanted.length &&
      [...wanted].sort().every((key, index) => key === actualKeys[index]);
    return this.assert(
      pass,
      `expected ${this.subject} to have keys ${describe(wanted)}`,
      `expected ${this.subject} not to have keys ${describe(wanted)}`,
    );
  }

  members(expected: unknown[]): this {
    if (!Array.isArray(this.actual))
      throw new AssertionError(`expected ${this.subject} to be an array`);
    const actual = this.actual;
    const pass =
      actual.length === expected.length &&
      expected.every((item) => actual.some((candidate) => deepEqual(candidate, item)));
    return this.assert(
      pass,
      `expected ${this.subject} to have the same members as ${describe(expected)}`,
      `expected ${this.subject} not to have the same members as ${describe(expected)}`,
    );
  }

  oneOf(list: unknown[]): this {
    const pass = list.some((item) =>
      this.deep ? deepEqual(item, this.actual) : item === this.actual,
    );
    return this.assert(
      pass,
      `expected ${this.subject} to be one of ${describe(list)}`,
      `expected ${this.subject} not to be one of ${describe(list)}`,
    );
  }

  match(pattern: RegExp): this {
    return this.assert(
      typeof this.actual === "string" && pattern.test(this.actual),
      `expected ${this.subject} to match ${pattern}`,
      `expected ${this.subject} not to match ${pattern}`,
    );
  }

  satisfy(predicate: (value: unknown) => boolean): this {
    return this.assert(
      Boolean(predicate(this.actual)),
      `expected ${this.subject} to satisfy the predicate`,
      `expected ${this.subject} not to satisfy the predicate`,
    );
  }

  throw(expected?: string | RegExp): this {
    if (typeof this.actual !== "function")
      throw new AssertionError(`expected ${this.subject} to be a function`);
    let thrown: unknown = null;
    try {
      (this.actual as () => unknown)();
    } catch (error) {
      thrown = error ?? new Error("undefined");
    }
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    const matches =
      thrown !== null &&
      (expected === undefined ||
        (typeof expected === "string" ? message.includes(expected) : expected.test(message)));
    return this.assert(
      matches,
      `expected the function to throw${expected ? ` ${describe(expected)}` : ""}`,
      `expected the function not to throw${expected ? ` ${describe(expected)}` : ""}`,
    );
  }
}

export function expect(actual: unknown): Assertion {
  return new Assertion(actual);
}
