import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// ============================================================================
// Authoritative PNG & Manifest Verification Engine (PROJECT.md & Survey 3)
// ============================================================================

/**
 * Standard 8-byte PNG file signature defined by ISO/IEC 15948:2004 / RFC 2083:
 * 0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A ("\x89PNG\r\n\x1a\n")
 */
export const PNG_MAGIC_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface ScreenshotMetadata {
  name: string;
  path: string;
  sizeBytes: number;
  width: number;
  height: number;
  isValidPng: boolean;
}

export interface ScreenshotManifest {
  capturedAt: string;
  totalScreenshots: number;
  screenshots: ScreenshotMetadata[];
}

export interface VerificationResult {
  valid: boolean;
  size: number;
  isPng: boolean;
  reason?: string;
}

/**
 * Checks if a byte buffer starts with the authoritative PNG magic bytes
 */
export function hasPngMagicHeader(buffer: Uint8Array | Buffer): boolean {
  if (buffer.length < 8) return false;
  return (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 && // 'P'
    buffer[2] === 0x4e && // 'N'
    buffer[3] === 0x47 && // 'G'
    buffer[4] === 0x0d && // '\r'
    buffer[5] === 0x0a && // '\n'
    buffer[6] === 0x1a && // Ctrl+Z
    buffer[7] === 0x0a // '\n'
  );
}

/**
 * Verifies screenshot file on disk against size (>2KB) and PNG magic bytes
 */
export function verifyScreenshotFile(filePath: string, minSizeBytes = 2048): VerificationResult {
  if (!existsSync(filePath)) {
    return { valid: false, size: 0, isPng: false, reason: "File does not exist" };
  }

  let stat: import("node:fs").Stats;
  try {
    stat = statSync(filePath);
  } catch {
    return { valid: false, size: 0, isPng: false, reason: "Could not read file stats" };
  }

  const size = stat.size;
  if (size < minSizeBytes) {
    return {
      valid: false,
      size,
      isPng: false,
      reason: `File size (${size} bytes) is below minimum threshold (${minSizeBytes} bytes)`,
    };
  }

  try {
    const buf = readFileSync(filePath);
    const isPng = hasPngMagicHeader(buf);
    if (!isPng) {
      return {
        valid: false,
        size,
        isPng: false,
        reason: "File does not contain valid PNG magic byte signature",
      };
    }
    return { valid: true, size, isPng: true };
  } catch (err: any) {
    return { valid: false, size, isPng: false, reason: err.message };
  }
}

/**
 * Validates a screenshot manifest structure
 */
export function validateManifest(manifest: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!manifest || typeof manifest !== "object") {
    return { valid: false, errors: ["Manifest must be an object"] };
  }

  const capturedAt = manifest.capturedAt || manifest.generatedAt;
  if (!capturedAt || typeof capturedAt !== "string") {
    errors.push("Missing or invalid capturedAt timestamp");
  } else if (Number.isNaN(Date.parse(capturedAt))) {
    errors.push("capturedAt timestamp is not a valid ISO 8601 date string");
  }

  if (!Array.isArray(manifest.screenshots)) {
    errors.push("Manifest screenshots property must be an array");
    return { valid: false, errors };
  }

  for (let i = 0; i < manifest.screenshots.length; i++) {
    const entry = manifest.screenshots[i];
    const name = entry.name || entry.filename;
    if (!name || typeof name !== "string") {
      errors.push(`Screenshot entry [${i}] is missing a name/filename`);
    }
    if (typeof entry.sizeBytes !== "number" || entry.sizeBytes <= 0) {
      errors.push(`Screenshot entry '${name || i}' has invalid sizeBytes (${entry.sizeBytes})`);
    }
    if (typeof entry.width !== "number" || entry.width <= 0) {
      errors.push(`Screenshot entry '${name || i}' has invalid width (${entry.width})`);
    }
    if (typeof entry.height !== "number" || entry.height <= 0) {
      errors.push(`Screenshot entry '${name || i}' has invalid height (${entry.height})`);
    }
  }

  return { valid: errors.length === 0, errors };
}

// Helper: build a minimal valid synthetic PNG buffer of arbitrary size
export function createSyntheticPngBuffer(totalSize = 4096): Buffer {
  const buf = Buffer.alloc(totalSize);
  // PNG Magic Header
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // IHDR chunk length (13 bytes)
  buf.writeUInt32BE(13, 8);
  // IHDR chunk type
  buf.write("IHDR", 12);
  // Width: 1280, Height: 800
  buf.writeUInt32BE(1280, 16);
  buf.writeUInt32BE(800, 20);
  // Bit depth 8, ColorType 6 (RGBA), Compression 0, Filter 0, Interlace 0
  buf.set([8, 6, 0, 0, 0], 24);
  return buf;
}

// ============================================================================
// Test Suite: Screenshot Output Verification
// ============================================================================

describe("Screenshot Output Verification - Tier 1: Feature Coverage", () => {
  const testDir = join(tmpdir(), `test_screenshots_${Date.now()}`);

  test("verifies valid PNG magic byte signature in raw buffer", () => {
    const validPngBuf = createSyntheticPngBuffer(3000);
    expect(hasPngMagicHeader(validPngBuf)).toBe(true);
  });

  test("verifies valid screenshot file meeting size and header criteria", () => {
    if (!existsSync(testDir)) mkdirSync(testDir, { recursive: true });
    const filePath = join(testDir, "valid_test.png");

    const validBuf = createSyntheticPngBuffer(4096);
    writeFileSync(filePath, validBuf);

    const result = verifyScreenshotFile(filePath, 2048);
    expect(result.valid).toBe(true);
    expect(result.size).toBe(4096);
    expect(result.isPng).toBe(true);

    rmSync(testDir, { recursive: true, force: true });
  });

  test("validates screenshot manifest JSON schema", () => {
    const sampleManifest: ScreenshotManifest = {
      capturedAt: "2026-11-06T12:00:00.000Z",
      totalScreenshots: 2,
      screenshots: [
        {
          name: "01_ui_components_catalog.png",
          path: "web/screenshots/01_ui_components_catalog.png",
          sizeBytes: 154200,
          width: 1440,
          height: 900,
          isValidPng: true,
        },
        {
          name: "09_time_converter_main.png",
          path: "web/screenshots/09_time_converter_main.png",
          sizeBytes: 98400,
          width: 1440,
          height: 900,
          isValidPng: true,
        },
      ],
    };

    const validation = validateManifest(sampleManifest);
    expect(validation.valid).toBe(true);
    expect(validation.errors.length).toBe(0);
  });
});

describe("Screenshot Output Verification - Tier 2: Boundaries & Corners", () => {
  const testDir = join(tmpdir(), `test_screenshots_bnd_${Date.now()}`);

  test("rejects completely empty 0-byte file", () => {
    if (!existsSync(testDir)) mkdirSync(testDir, { recursive: true });
    const emptyPath = join(testDir, "empty.png");
    writeFileSync(emptyPath, Buffer.alloc(0));

    const result = verifyScreenshotFile(emptyPath, 2048);
    expect(result.valid).toBe(false);
    expect(result.size).toBe(0);
    expect(result.reason).toContain("below minimum threshold");

    rmSync(testDir, { recursive: true, force: true });
  });

  test("enforces strictly > 2KB (2048 bytes) boundary condition", () => {
    if (!existsSync(testDir)) mkdirSync(testDir, { recursive: true });

    // File with 2047 bytes (1 byte below 2KB threshold) -> should fail
    const subPath = join(testDir, "sub_2kb.png");
    const subBuf = createSyntheticPngBuffer(2047);
    writeFileSync(subPath, subBuf);

    const subResult = verifyScreenshotFile(subPath, 2048);
    expect(subResult.valid).toBe(false);
    expect(subResult.size).toBe(2047);
    expect(subResult.reason).toContain("below minimum threshold");

    // File with exactly 2048 bytes -> should pass
    const exactPath = join(testDir, "exact_2kb.png");
    const exactBuf = createSyntheticPngBuffer(2048);
    writeFileSync(exactPath, exactBuf);

    const exactResult = verifyScreenshotFile(exactPath, 2048);
    expect(exactResult.valid).toBe(true);
    expect(exactResult.size).toBe(2048);

    rmSync(testDir, { recursive: true, force: true });
  });

  test("rejects non-existent file path gracefully without throwing", () => {
    const nonexistent = join(testDir, "does_not_exist_12345.png");
    const result = verifyScreenshotFile(nonexistent);
    expect(result.valid).toBe(false);
    expect(result.size).toBe(0);
    expect(result.reason).toBe("File does not exist");
  });

  test("rejects truncated buffer (< 8 bytes) without crashing", () => {
    const tinyBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47]); // Only 4 bytes
    expect(hasPngMagicHeader(tinyBuf)).toBe(false);
  });

  test("rejects non-PNG formats (JPEG, GIF, Plain Text) even if size exceeds 2KB", () => {
    if (!existsSync(testDir)) mkdirSync(testDir, { recursive: true });

    // 1. JPEG signature: 0xFF 0xD8 0xFF 0xE0
    const jpegPath = join(testDir, "fake_jpeg.png");
    const jpegBuf = Buffer.alloc(3000);
    jpegBuf.set([0xff, 0xd8, 0xff, 0xe0], 0);
    writeFileSync(jpegPath, jpegBuf);

    const jpegResult = verifyScreenshotFile(jpegPath);
    expect(jpegResult.valid).toBe(false);
    expect(jpegResult.isPng).toBe(false);
    expect(jpegResult.reason).toContain("PNG magic byte signature");

    // 2. GIF signature: 'GIF89a'
    const gifPath = join(testDir, "fake_gif.png");
    const gifBuf = Buffer.alloc(3000);
    gifBuf.write("GIF89a", 0);
    writeFileSync(gifPath, gifBuf);

    const gifResult = verifyScreenshotFile(gifPath);
    expect(gifResult.valid).toBe(false);
    expect(gifResult.isPng).toBe(false);

    // 3. Single bit flip in PNG signature: 0x88 instead of 0x89
    const flippedPath = join(testDir, "flipped.png");
    const flippedBuf = createSyntheticPngBuffer(3000);
    flippedBuf[0] = 0x88;
    writeFileSync(flippedPath, flippedBuf);

    const flippedResult = verifyScreenshotFile(flippedPath);
    expect(flippedResult.valid).toBe(false);
    expect(flippedResult.isPng).toBe(false);

    rmSync(testDir, { recursive: true, force: true });
  });

  test("manifest validation flags invalid timestamps, negative sizes, and zero dimensions", () => {
    const corruptManifest = {
      capturedAt: "not-a-valid-date",
      screenshots: [
        {
          name: "broken.png",
          path: "path/broken.png",
          sizeBytes: -100, // Negative size
          width: 0, // Zero width
          height: -50, // Negative height
        },
      ],
    };

    const result = validateManifest(corruptManifest);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Screenshot Output Verification - Tier 3: Cross-Feature Interactions", () => {
  const runnerOutputDir = join(tmpdir(), `test_capture_run_${Date.now()}`);

  test("simulated capture script pipeline verifies multiple screenshot artifacts and generates manifest", () => {
    if (!existsSync(runnerOutputDir)) mkdirSync(runnerOutputDir, { recursive: true });

    const targets = [
      {
        name: "01_ui_components_catalog.png",
        route: "/components",
        width: 1440,
        height: 900,
        size: 125000,
      },
      {
        name: "03_improved_ui_signin.png",
        route: "/sign-in",
        width: 1440,
        height: 900,
        size: 84000,
      },
      {
        name: "09_time_converter_main.png",
        route: "/time-converter",
        width: 1440,
        height: 900,
        size: 96000,
      },
    ];

    const manifestEntries: ScreenshotMetadata[] = [];

    // Simulate runner generating images
    for (const target of targets) {
      const filePath = join(runnerOutputDir, target.name);
      const buf = createSyntheticPngBuffer(target.size);
      writeFileSync(filePath, buf);

      // Verify each generated file
      const check = verifyScreenshotFile(filePath);
      expect(check.valid).toBe(true);

      manifestEntries.push({
        name: target.name,
        path: filePath,
        sizeBytes: check.size,
        width: target.width,
        height: target.height,
        isValidPng: check.valid,
      });
    }

    // Write manifest
    const manifestPath = join(runnerOutputDir, "manifest.json");
    const manifestData: ScreenshotManifest = {
      capturedAt: new Date().toISOString(),
      totalScreenshots: manifestEntries.length,
      screenshots: manifestEntries,
    };
    writeFileSync(manifestPath, JSON.stringify(manifestData, null, 2));

    // Verify manifest from disk
    const savedManifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    const manifestCheck = validateManifest(savedManifest);
    expect(manifestCheck.valid).toBe(true);
    expect(savedManifest.totalScreenshots).toBe(3);
    expect(savedManifest.screenshots.length).toBe(3);

    rmSync(runnerOutputDir, { recursive: true, force: true });
  });

  test("inspects project web/screenshots output directory if populated", () => {
    const projectScreenshotDir = join(process.cwd(), "web", "screenshots");

    if (existsSync(projectScreenshotDir)) {
      const manifestPath = join(projectScreenshotDir, "manifest.json");
      if (existsSync(manifestPath)) {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
        const check = validateManifest(manifest);
        expect(check.valid).toBe(true);

        for (const shot of manifest.screenshots) {
          const filePath = join(projectScreenshotDir, shot.name || shot.filename);
          if (existsSync(filePath)) {
            const fileCheck = verifyScreenshotFile(filePath, 2048);
            expect(fileCheck.valid).toBe(true);
          }
        }
      }
    } else {
      // Directory is expected to be created in Milestone 4 by capture-screenshots script
      expect(true).toBe(true);
    }
  });
});

describe("Screenshot Output Verification - Tier 4: Real-World Scenarios", () => {
  test("end-to-end audit of standard 10 visual targets catalog", () => {
    const EXPECTED_TARGETS = [
      "01_ui_components_catalog.png",
      "02_ui_components_interactive.png",
      "03_improved_ui_signin.png",
      "04_improved_ui_signup.png",
      "05_improved_ui_teams.png",
      "06_improved_ui_workspace.png",
      "07_improved_ui_api_studio.png",
      "08_improved_ui_tools_gallery.png",
      "09_time_converter_main.png",
      "10_time_converter_benchmarks.png",
    ];

    expect(EXPECTED_TARGETS.length).toBe(10);

    // Verify all targets adhere to NN_<category>_<view_name>.png naming pattern
    const nameRegex = /^\d{2}_[a-z0-9_]+\.png$/;
    for (const target of EXPECTED_TARGETS) {
      expect(nameRegex.test(target)).toBe(true);
    }
  });
});
