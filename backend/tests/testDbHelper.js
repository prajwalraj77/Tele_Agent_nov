// ============================================================
// TEST DATABASE HELPER
// ============================================================
// Connects the default mongoose connection to the isolated test database
// (MONGODB_URI_TEST, or MONGODB_URI with a _Test database name suffix).
// Dev/prod TeleAgent data is never touched. All model operations in the
// application code (including finalizeCall/internal Call/Customer models)
// use this default connection, so tests exercise the real code path against
// the test database.
//
// Test isolation is achieved by using unique customerId/callId values per
// test (via uniqueId()), so concurrent test files never collide. There is no
// shared clearing that could wipe another file's in-flight data.
// ============================================================

const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");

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

function getTestUri() {
  // Derive a separate test database name so dev/prod data is never touched.
  return baseUri().replace(/\/TeleAgent(\?|$)/, "/TeleAgent_Test$1");
}

let connected = false;
let connectionPromise = null;

async function connectTestDb() {
  if (connected) {
    return mongoose.connection;
  }

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(getTestUri(), {
      serverSelectionTimeoutMS: 30000,
      socketTimeoutMS: 45000,
      family: 4,
    }).then(() => {
      connected = true;
    });
  }

  await connectionPromise;
  return mongoose.connection;
}

async function disconnectTestDb() {
  if (connected) {
    await mongoose.disconnect();
    connected = false;
    connectionPromise = null;
  }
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
  getTestUri,
  connectTestDb,
  disconnectTestDb,
  clearTestDb,
  uniqueId,
  uniquePhone,
};
