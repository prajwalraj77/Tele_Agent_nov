// ============================================================
// TEST DATABASE HELPER
// ============================================================
// Connects the default mongoose connection to isolated test databases.
// Each MongoDB-dependent test suite uses its own database name so that
// concurrent `node --test` execution never deletes another suite's data.
//
// Database mapping:
//   TeleAgent_Test_Finalizer  -> callFinalizerIdempotency.test.js
//   TeleAgent_Test_Provider   -> postCallAnalysisProvider.test.js
//   TeleAgent_Test_Verification -> postCallVerification.test.js
//   TeleAgent_Test_DNC        -> dncSafety.test.js
//   TeleAgent_Test_Inbound    -> inboundCustomerLinking.test.js
//
// Dev/prod TeleAgent data is never touched. All model operations in the
// application code use this default connection, so tests exercise the real
// code path against the test database.
//
// Test isolation is achieved by using a separate database per suite, plus
// unique customerId/callId values per test (via uniqueId()).
// ============================================================

const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");

// Exact set of database names that tests are allowed to connect to.
// Any other database (production, dev, unknown) is rejected outright.
const ALLOWED_TEST_DATABASES = new Set([
  "TeleAgent_Test",
  "TeleAgent_Test_Finalizer",
  "TeleAgent_Test_Provider",
  "TeleAgent_Test_Verification",
  "TeleAgent_Test_DNC",
  "TeleAgent_Test_Inbound",
]);

const SUITE_DATABASES = {
  finalizer: "TeleAgent_Test_Finalizer",
  provider: "TeleAgent_Test_Provider",
  verification: "TeleAgent_Test_Verification",
  dnc: "TeleAgent_Test_DNC",
  inbound: "TeleAgent_Test_Inbound",
};

function loadEnv() {
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "backend", ".env"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      require("dotenv").config({ path: candidate });
      return;
    }
  }
}

loadEnv();

function baseUri() {
  if (process.env.MONGODB_URI_TEST) {
    return process.env.MONGODB_URI_TEST;
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      "MONGODB_URI_TEST or MONGODB_URI must be set to run service tests",
    );
  }

  return uri;
}

// Parse the database name from a MongoDB connection URI.
//
// URI format: mongodb+srv://user:pass@host/database?options
// The database name is the path segment after the host, before ? or #.
// Query parameters and fragments do not affect the database name.
function extractDatabaseName(uri) {
  if (!uri || typeof uri !== "string") {
    return null;
  }

  // Strip query string and fragment so they cannot bypass validation.
  let pathPart = uri.split("?")[0].split("#")[0];

  // Remove the scheme (everything up to and including ://)
  const schemeIndex = pathPart.indexOf("://");
  if (schemeIndex === -1) {
    return null;
  }
  pathPart = pathPart.slice(schemeIndex + 3);

  // Remove the authority (user:pass@host:port) — everything up to the first /
  const slashIndex = pathPart.indexOf("/");
  if (slashIndex === -1) {
    return null; // No path means no database name
  }
  pathPart = pathPart.slice(slashIndex + 1);

  // Remove trailing slashes.
  pathPart = pathPart.replace(/\/+$/, "");

  if (!pathPart) {
    return null;
  }

  return pathPart;
}

// Reject any URI whose database name is not in the exact allowlist.
// Never log the URI or credentials — error messages omit the URI entirely.
function failFastGuard(uri) {
  if (!uri || typeof uri !== "string") {
    throw new Error(
      "Refusing to connect: MongoDB URI is missing or malformed",
    );
  }

  const dbName = extractDatabaseName(uri);

  if (!dbName) {
    throw new Error(
      "Refusing to connect: URI does not specify a database name",
    );
  }

  if (!ALLOWED_TEST_DATABASES.has(dbName)) {
    throw new Error(
      `Refusing to connect: database '${dbName}' is not an approved test database`,
    );
  }
}

// Substitute the database name into the base URI, then validate the FINAL
// URI against the allowlist so query parameters cannot bypass validation.
function getTestUri(dbSuffix = "Test") {
  const uri = baseUri();
  const finalUri = uri.replace(/\/TeleAgent(\?|$)/, `/TeleAgent_${dbSuffix}$1`);
  failFastGuard(finalUri);
  return finalUri;
}

function getSuiteUri(suiteKey) {
  const dbName = SUITE_DATABASES[suiteKey];
  if (!dbName) {
    throw new Error(
      `Unknown suite key: ${suiteKey}. Valid keys: ${Object.keys(SUITE_DATABASES).join(", ")}`,
    );
  }
  const uri = baseUri();
  const finalUri = uri.replace(/\/TeleAgent(\?|$)/, `/${dbName}$1`);
  failFastGuard(finalUri);
  return finalUri;
}

let connected = false;
let connectionPromise = null;

async function connectTestDb() {
  // If we think we're connected, verify the connection is actually alive
  if (connected) {
    try {
      const state = mongoose.connection.readyState;
      // 0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting
      if (state === 1) {
        return mongoose.connection;
      }
      // Connection is not actually alive - reset and reconnect
      connected = false;
      connectionPromise = null;
    } catch (e) {
      connected = false;
      connectionPromise = null;
    }
  }

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(getTestUri(), {
      serverSelectionTimeoutMS: 60000,
      socketTimeoutMS: 120000,
      connectTimeoutMS: 30000,
      family: 4,
    }).then(() => {
      connected = true;
    }).catch((e) => {
      connected = false;
      connectionPromise = null;
      throw e;
    });
  }

  await connectionPromise;
  return mongoose.connection;
}

/**
 * Connects to an isolated database for a specific test suite.
 * Each suite gets its own database so concurrent execution is safe.
 */
async function connectSuiteDb(suiteKey) {
  if (connected) {
    try {
      await mongoose.disconnect();
    } catch (e) {
      // Ignore disconnect errors
    }
    connected = false;
    connectionPromise = null;
  }

  const uri = getSuiteUri(suiteKey);

  connectionPromise = mongoose.connect(uri, {
    serverSelectionTimeoutMS: 60000,
    socketTimeoutMS: 120000,
    connectTimeoutMS: 30000,
    family: 4,
  }).then(() => {
    connected = true;
  }).catch((e) => {
    connected = false;
    connectionPromise = null;
    throw e;
  });

  await connectionPromise;
  return mongoose.connection;
}

async function disconnectTestDb() {
  // Keep the connection alive between tests to avoid MongoNotConnectedError
  // when async bulk processor operations are still pending.
  // Only disconnect when explicitly needed (e.g., between different suite databases).
  if (connected) {
    try {
      await mongoose.disconnect();
    } catch (e) {
      // Ignore disconnect errors
    }
    connected = false;
    connectionPromise = null;
  }
}

// Do not disconnect between individual tests within the same suite.
// The connection is only disconnected in after() when the entire suite finishes.
function keepConnectionAlive() {
  // No-op: connection remains open for the duration of the test suite
}

async function clearTestDb() {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
}

let counter = 0;

// Returns a unique identifier for test data so concurrent test files never
// collide on the shared test database.
function uniqueId(prefix) {
  counter += 1;
  return `${prefix}_${Date.now()}_${counter}`;
}

// Returns a unique 10-digit mobile number (unique across tests, files, and
// re-runs) to avoid colliding with the Customer.phoneNumber unique index.
// Combines the current time (millisecond-unique across processes) with a
// per-process counter (unique within a file).
function uniquePhone() {
  counter += 1;
  const nowTail = String(Date.now()).slice(-6).padStart(6, "0");
  const seq = String(counter).padStart(4, "0");
  return `+91${nowTail}${seq}`;
}

module.exports = {
  extractDatabaseName,
  failFastGuard,
  getTestUri,
  getSuiteUri,
  SUITE_DATABASES,
  ALLOWED_TEST_DATABASES,
  connectTestDb,
  connectSuiteDb,
  disconnectTestDb,
  clearTestDb,
  uniqueId,
  uniquePhone,
};
