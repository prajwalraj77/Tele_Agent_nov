'use strict';

const { test, describe, before, after } = require("node:test");
const assert = require("assert");

const { connectTestDb, disconnectTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Call = require("../models/Call");
const { verifyFinalizedCallPersistence } = require("../services/call/bulkCallProcessor");

describe("Bulk persistence gate (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  test("gate passes only when summaryStatus is completed and record is fully persisted", async () => {
    const callId = uniqueId("CALL_GATE");
    const phoneNumber = uniquePhone();

    // Pending finalization: gate must reject.
    const pending = await new Call({
      callId,
      customerId: uniqueId("CUS_GATE"),
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt: new Date(),
      endedAt: null,
      durationSeconds: 0,
      summaryStatus: "pending",
      finalizationClaimed: false,
      customerProjectionApplied: false,
    }).save();

    await assert.rejects(
      verifyFinalizedCallPersistence(callId),
      /summaryStatus/,
      "gate must reject a pending finalization",
    );

    // Mark finalization completed with full persistence.
    await Call.updateOne(
      { callId },
      {
        $set: {
          summaryStatus: "completed",
          endedAt: new Date(),
          durationSeconds: 45,
        },
      },
    );

    const persisted = await verifyFinalizedCallPersistence(callId);
    assert.strictEqual(persisted.summaryStatus, "completed");
    assert.strictEqual(persisted.status, "completed");
    assert.ok(persisted.endedAt);
    assert.strictEqual(persisted.durationSeconds, 45);
  });

  test("gate rejects a call whose finalization failed (summaryStatus failed)", async () => {
    const callId = uniqueId("CALL_GATE_FAIL");
    const phoneNumber = uniquePhone();

    await new Call({
      callId,
      customerId: uniqueId("CUS_GATE_FAIL"),
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "failed",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 0,
      summaryStatus: "failed",
      finalizationClaimed: false,
      customerProjectionApplied: false,
    }).save();

    await assert.rejects(
      verifyFinalizedCallPersistence(callId),
      /summaryStatus/,
      "gate must reject a failed finalization",
    );
  });

  test("gate rejects a missing call record", async () => {
    await assert.rejects(
      verifyFinalizedCallPersistence(uniqueId("CALL_GATE_MISSING")),
      /not found/,
      "gate must reject a missing call record",
    );
  });
});
