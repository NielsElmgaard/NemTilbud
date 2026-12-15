import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const SYNC_WORKFLOW_PATH = path.join(REPO_ROOT, ".github/workflows/sync.yml");
const CLOUD_SETUP_DOC_PATH = path.join(REPO_ROOT, "docs/cloud-setup.md");

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function readSyncWorkflow(): string {
  return fs.readFileSync(SYNC_WORKFLOW_PATH, "utf8");
}

function readCloudSetupDoc(): string {
  return fs.readFileSync(CLOUD_SETUP_DOC_PATH, "utf8");
}

describe("Nightly encrypted D1 backup workflow (.github/workflows/sync.yml)", () => {
  it("declares an optional boolean backup workflow_dispatch input defaulting to false", () => {
    const workflow = readSyncWorkflow();

    expect(workflow).toMatch(/workflow_dispatch:\s*[\s\S]*?inputs:\s*[\s\S]*?\bbackup:/);
    const backupBlockMatch = workflow.match(/\bbackup:\s*\n(?:\s+.*\n)*/);
    expect(backupBlockMatch).not.toBeNull();
    const backupBlock = backupBlockMatch![0];
    expect(backupBlock).toMatch(/required:\s*false/);
    expect(backupBlock).toMatch(/type:\s*boolean/);
    expect(backupBlock).toMatch(/default:\s*false/);
  });

  it("configures wrangler.jsonc, checks BACKUP_PASSPHRASE, exports D1, encrypts with OpenSSL PBKDF2, and removes plaintext before artifact upload", () => {
    const workflow = readSyncWorkflow();

    // Runs backup on schedule or explicit backup=true
    const scheduleMatches = workflow.match(/if:\s*[^\n]*github\.event_name == 'schedule'[^\n]*inputs\.backup == true/g);
    expect(scheduleMatches?.length).toBeGreaterThanOrEqual(3);

    const syncIndex = workflow.indexOf("Run D1 sync");
    const configureIndex = workflow.indexOf("Configure D1 database ID from secret");
    const passphraseCheckIndex = workflow.indexOf("BACKUP_PASSPHRASE");
    const exportIndex = workflow.indexOf(
      "npx --yes wrangler@4 d1 export nemtilbud --remote --output=backups/nemtilbud-backup.sql",
    );
    const encryptIndex = workflow.indexOf("openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt");
    const removePlaintextIndex = workflow.lastIndexOf("rm -f backups/nemtilbud-backup.sql");
    const uploadIndex = workflow.indexOf("actions/upload-artifact@v4");

    expect(syncIndex).toBeGreaterThan(-1);
    expect(configureIndex).toBeGreaterThan(syncIndex);
    expect(passphraseCheckIndex).toBeGreaterThan(configureIndex);
    expect(exportIndex).toBeGreaterThan(passphraseCheckIndex);
    expect(encryptIndex).toBeGreaterThan(exportIndex);
    expect(removePlaintextIndex).toBeGreaterThan(encryptIndex);
    expect(uploadIndex).toBeGreaterThan(removePlaintextIndex);

    // Fails cleanly if BACKUP_PASSPHRASE is empty
    expect(workflow).toMatch(/if\s+\[\s*-z\s+"\$\{BACKUP_PASSPHRASE:-\}"\s*\];\s*then[\s\S]*?exit 1/);
    // Uses env:BACKUP_PASSPHRASE rather than exposing passphrase in CLI arguments
    expect(workflow).toContain("-pass env:BACKUP_PASSPHRASE");
  });

  it("uploads only the encrypted .enc file with retention-days between 30 and 90", () => {
    const workflow = readSyncWorkflow();

    const uploadSectionMatch = workflow.match(/uses:\s*actions\/upload-artifact@v4[\s\S]*$/);
    expect(uploadSectionMatch).not.toBeNull();
    const uploadSection = uploadSectionMatch![0];

    expect(uploadSection).toMatch(/name:\s*nemtilbud-d1-backup-\$\{\{\s*github\.run_id\s*\}\}/);
    expect(uploadSection).toMatch(/path:\s*backups\/nemtilbud-backup\.sql\.enc\b/);
    expect(uploadSection).toMatch(/if-no-files-found:\s*error/);

    const retentionMatch = uploadSection.match(/retention-days:\s*(\d+)/);
    expect(retentionMatch).not.toBeNull();
    const retentionDays = Number(retentionMatch![1]);
    expect(retentionDays).toBeGreaterThanOrEqual(30);
    expect(retentionDays).toBeLessThanOrEqual(90);
  });
});

describe("Backup documentation and OpenSSL roundtrip (docs/cloud-setup.md)", () => {
  it("documents BACKUP_PASSPHRASE secret, one-line decryption command, and wrangler d1 execute restore command", () => {
    const doc = readCloudSetupDoc();

    expect(doc).toContain("`BACKUP_PASSPHRASE`");
    expect(doc).toMatch(/^openssl enc -d [^\n]+$/m);
    expect(doc).toContain("npx wrangler@4 d1 execute nemtilbud --remote --file=nemtilbud-backup.sql");
  });

  it("roundtrips a sample SQL dump identically using workflow encryption and the exact documented decryption command", () => {
    const workflow = readSyncWorkflow();
    const doc = readCloudSetupDoc();

    const encryptFlagsMatch = workflow.match(/openssl enc (-aes-256-cbc -pbkdf2 -iter \d+ -salt)/);
    expect(encryptFlagsMatch).not.toBeNull();
    const workflowEncryptFlags = encryptFlagsMatch![1]!.split(/\s+/);

    const decryptCmdMatch = doc.match(/^(openssl enc -d [^\n]+)$/m);
    expect(decryptCmdMatch).not.toBeNull();
    const documentedDecryptCmd = decryptCmdMatch![1]!;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-backup-test-"));
    tempDirs.push(tmpDir);

    const sampleSql = [
      "-- NemTilbud D1 Backup Test",
      "CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, name TEXT NOT NULL);",
      "INSERT INTO products (id, name) VALUES (1, 'Lurpak Smør 200g');",
      "INSERT INTO products (id, name) VALUES (2, 'Skrabeæg 10 stk. (365discount)');",
      "INSERT INTO products (id, name) VALUES (3, 'Økologisk sødmælk 1 l — ''god pris''');",
      "",
    ].join("\n");

    const plainPath = path.join(tmpDir, "source.sql");
    const encryptedPath = path.join(tmpDir, "nemtilbud-backup.sql.enc");
    const restoredPath = path.join(tmpDir, "nemtilbud-backup.sql");
    const passphrase = "test-passphrase-æøå-!@#42";

    fs.writeFileSync(plainPath, sampleSql, "utf8");

    execFileSync(
      "openssl",
      [
        "enc",
        ...workflowEncryptFlags,
        "-in",
        plainPath,
        "-out",
        encryptedPath,
        "-pass",
        "env:BACKUP_PASSPHRASE",
      ],
      {
        cwd: tmpDir,
        env: { ...process.env, BACKUP_PASSPHRASE: passphrase },
      },
    );

    fs.rmSync(plainPath);
    expect(fs.existsSync(restoredPath)).toBe(false);

    const encryptedBytes = fs.readFileSync(encryptedPath);
    expect(encryptedBytes.toString("utf8")).not.toContain("Lurpak Smør");

    execSync(documentedDecryptCmd, {
      cwd: tmpDir,
      env: { ...process.env, BACKUP_PASSPHRASE: passphrase },
    });

    expect(fs.readFileSync(restoredPath, "utf8")).toBe(sampleSql);

    // Wrong passphrase must fail
    fs.rmSync(restoredPath);
    expect(() =>
      execSync(documentedDecryptCmd, {
        cwd: tmpDir,
        env: { ...process.env, BACKUP_PASSPHRASE: "wrong-passphrase" },
        stdio: "pipe",
      }),
    ).toThrow();
  });
});
