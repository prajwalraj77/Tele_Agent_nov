"use strict";

const { test, describe } = require("node:test");
const assert = require("assert");
const path = require("path");

// Load env before requiring testDbHelper so MONGODB_URI is available
const fs = require("fs");
const envCandidates = [
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "backend", ".env"),
];
for (const candidate of envCandidates) {
  if (fs.existsSync(candidate)) {
    require("dotenv").config({ path: candidate });
    break;
  }
}

// Set a safe base URI for testing getSuiteUri/getTestUri
// This points to TeleAgent (the application DB), which getSuiteUri
// then substitutes with the approved test database name.
process.env.MONGODB_URI = "mongodb+srv://user:pass@cluster0.example.net/TeleAgent?retryWrites=true&w=majority";

const {
  extractDatabaseName,
  failFastGuard,
  getSuiteUri,
  ALLOWED_TEST_DATABASES,
} = require("./testDbHelper");

// Clear any cached env-based state between tests if needed

describe("failFastGuard — MongoDB database name validation", () => {
  // ====================================================================
  // 1. Each approved database is accepted
  // ====================================================================

  for (const approvedDb of ALLOWED_TEST_DATABASES) {
    test(`accepts approved database ${approvedDb}`, () => {
      const uri = `mongodb+srv://user:pass@cluster0.example.net/${approvedDb}?retryWrites=true`;
      assert.doesNotThrow(() => failFastGuard(uri));
    });
  }

  test("extractDatabaseName returns correct name for each approved DB", () => {
    for (const approvedDb of ALLOWED_TEST_DATABASES) {
      const uri = `mongodb+srv://user:pass@cluster0.example.net/${approvedDb}?retryWrites=true`;
      assert.strictEqual(extractDatabaseName(uri), approvedDb);
    }
  });

  // ====================================================================
  // 2. Production database is rejected
  // ====================================================================

  test("rejects production TeleAgent database", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/TeleAgent?retryWrites=true";
    assert.throws(() => failFastGuard(uri), /not an approved test database/);
  });

  test("rejects TeleAgent_Dev database", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Dev?retryWrites=true";
    assert.throws(() => failFastGuard(uri), /not an approved test database/);
  });

  // ====================================================================
  // 3. Database containing "TeleAgent" but not in allowlist is rejected
  // ====================================================================

  test("rejects TeleAgent_Backup (contains TeleAgent but not allowlisted)", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Backup?retryWrites=true";
    assert.throws(() => failFastGuard(uri), /not an approved test database/);
  });

  test("rejects TeleAgent_Test_Extra (contains prefix but not exact match)", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Test_Extra?retryWrites=true";
    assert.throws(() => failFastGuard(uri), /not an approved test database/);
  });

  test("rejects OtherDatabase with no TeleAgent", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/OtherDatabase?retryWrites=true";
    assert.throws(() => failFastGuard(uri), /not an approved test database/);
  });

  // ====================================================================
  // 4. Missing database name is rejected
  // ====================================================================

  test("rejects URI with no database path segment", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/";
    assert.throws(() => failFastGuard(uri), /does not specify a database name/);
  });

  test("rejects URI with only host and no path", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net";
    assert.throws(() => failFastGuard(uri), /does not specify a database name/);
  });

  test("rejects null URI", () => {
    assert.throws(() => failFastGuard(null), /missing or malformed/);
  });

  test("rejects undefined URI", () => {
    assert.throws(() => failFastGuard(undefined), /missing or malformed/);
  });

  test("rejects empty string URI", () => {
    assert.throws(() => failFastGuard(""), /missing or malformed/);
  });

  // ====================================================================
  // 5. Malformed URI is rejected
  // ====================================================================

  test("rejects malformed URI with no host", () => {
    const uri = "not-a-uri";
    assert.throws(() => failFastGuard(uri), /database name|malformed/);
  });

  // ====================================================================
  // 6. Query parameters cannot bypass validation
  // ====================================================================

  test("query parameters do not bypass allowlist for production DB", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/TeleAgent?db=TeleAgent_Test_Finalizer&retryWrites=true";
    assert.throws(() => failFastGuard(uri), /not an approved test database/);
  });

  test("query parameters do not bypass allowlist for unknown DB", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/EvilDB?db=TeleAgent_Test_Finalizer";
    assert.throws(() => failFastGuard(uri), /not an approved test database/);
  });

  test("fragment does not bypass allowlist", () => {
    const uri = "mongodb+srv://user:pass@cluster0.example.net/TeleAgent#db=TeleAgent_Test_Finalizer";
    assert.throws(() => failFastGuard(uri), /not an approved test database/);
  });

  test("approved DB with extra query params is accepted", () => {
    const uri = `mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Test_Finalizer?retryWrites=true&w=majority&ssl=true`;
    assert.doesNotThrow(() => failFastGuard(uri));
    assert.strictEqual(extractDatabaseName(uri), "TeleAgent_Test_Finalizer");
  });

  // ====================================================================
  // 7. getSuiteUri produces valid URIs for all suites
  // ====================================================================

  test("getSuiteUri returns valid URI for each suite key", () => {
    const expectedUris = {
      finalizer: "mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Test_Finalizer?retryWrites=true&w=majority",
      provider: "mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Test_Provider?retryWrites=true&w=majority",
      verification: "mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Test_Verification?retryWrites=true&w=majority",
      dnc: "mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Test_DNC?retryWrites=true&w=majority",
      inbound: "mongodb+srv://user:pass@cluster0.example.net/TeleAgent_Test_Inbound?retryWrites=true&w=majority",
    };

    for (const [suiteKey, expectedUri] of Object.entries(expectedUris)) {
      const uri = getSuiteUri(suiteKey);
      assert.strictEqual(uri, expectedUri);
      assert.doesNotThrow(() => failFastGuard(uri));
    }
  });

  test("getSuiteUri rejects unknown suite key", () => {
    assert.throws(() => getSuiteUri("nonexistent"), /Unknown suite key/);
  });
});
