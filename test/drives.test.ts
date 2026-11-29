import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectCloudDrives, linkCloudDrives } from "../src/drives.ts";

test("detectCloudDrives e linkCloudDrives detectam iCloud, Google Drive, OneDrive e Dropbox", () => {
  const home = mkdtempSync(join(tmpdir(), "termpad-drives-"));
  try {
    mkdirSync(join(home, "Library", "Mobile Documents", "com~apple~CloudDocs"), { recursive: true });
    mkdirSync(join(home, "Library", "CloudStorage", "GoogleDrive-dev@gmail.com", "My Drive"), { recursive: true });
    mkdirSync(join(home, "Library", "CloudStorage", "OneDrive-Personal"), { recursive: true });
    mkdirSync(join(home, "Dropbox"), { recursive: true });

    const found = detectCloudDrives(home);
    assert.deepEqual(
      found.map((d) => d.slug),
      ["icloud", "gdrive", "onedrive", "dropbox"],
    );

    const linksDir = join(home, "termpad-drives");
    linkCloudDrives(home, linksDir);
    assert.equal(
      readlinkSync(join(linksDir, "icloud")),
      join(home, "Library", "Mobile Documents", "com~apple~CloudDocs"),
    );
    assert.equal(
      readlinkSync(join(linksDir, "gdrive")),
      join(home, "Library", "CloudStorage", "GoogleDrive-dev@gmail.com", "My Drive"),
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
