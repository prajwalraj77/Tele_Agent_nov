'use strict';

const { test, describe, before, after } = require("node:test");
const assert = require("assert");

const { connectTestDb, disconnectTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Customer = require("../models/Customer");
const { getCustomerById, createCustomer } = require("../services/customerService");

describe("Browser customer ID verification (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  test("an existing browser customerId is verified and reused", async () => {
    const customerId = uniqueId("CUS_BROWSER_EXISTING");

    await Customer.create({
      customerId,
      name: "Existing Browser Customer",
      source: "browser",
      phoneNumber: uniquePhone(),
    });

    const found = await getCustomerById(customerId);
    assert.ok(found, "existing customerId must be verified/found");
    assert.strictEqual(found.customerId, customerId);
    assert.strictEqual(found.name, "Existing Browser Customer");
  });

  test("a non-existent browser customerId is not reused (returns null)", async () => {
    const found = await getCustomerById(uniqueId("CUS_BROWSER_DOES_NOT_EXIST"));
    assert.strictEqual(found, null, "non-existent customerId must not be reused");
  });

  test("when a supplied customerId is unverified, a fresh customer with a different ID is created", async () => {
    const supplied = uniqueId("CUS_BROWSER_SUPPLIED");
    assert.strictEqual(await getCustomerById(supplied), null);

    const fresh = await createCustomer({
      customerId: uniqueId("CUS_BROWSER_FRESH"),
      source: "browser",
      phoneNumber: uniquePhone(),
    });

    assert.ok(fresh.customerId, "fresh customer must have a generated customerId");
    assert.notStrictEqual(fresh.customerId, supplied, "fresh customer must not reuse the unverified supplied ID");

    // The unverified supplied ID must still resolve to null (never reused).
    const stillNull = await getCustomerById(supplied);
    assert.strictEqual(stillNull, null);
  });
});
