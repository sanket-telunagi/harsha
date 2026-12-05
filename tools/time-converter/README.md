# Timezone Converter Tool

The **Timezone Converter** is an in-tree workbench tool for Tester that provides instant, high-precision time conversion across global timezones.

---

## Features

- **Authoritative Conversion Engine**: Sub-millisecond calculation powered by `Intl.DateTimeFormat` with automatic Daylight Saving Time (DST) detection.
- **Bento Dashboard Native**: Default 3x2 tile layout with inline live clock preview, relative day offsets (`Today`, `Tomorrow +1d`, `Yesterday -1d`), and fractional offsets (e.g., India UTC+05:30, Nepal UTC+05:45, Chatham Islands UTC+13:45).
- **Multi-Format One-Click Copying**:
  - ISO 8601 (`2026-11-06T15:30:00.000Z`)
  - Epoch Seconds (`1762443000`)
  - Discord Timestamp (`<t:1762443000:F>`)
  - Full Human-Readable String
- **Sandboxed Python Script Backend**:
  Server-side AST-supervised conversion using Python 3.9+ `zoneinfo.ZoneInfo` without network or filesystem access.
- **Global Major Hubs Matrix**:
  Instant comparison across New York, London, Dubai, Mumbai, Tokyo, and Sydney.

---

## How to Import

1. Navigate to `/tools` in the Tester web interface.
2. Click **"Import Tool"** in the top navigation bar.
3. Select `tools/time-converter/tool.json`.
4. The tool is automatically provisioned and opened in your Bento workspace.
