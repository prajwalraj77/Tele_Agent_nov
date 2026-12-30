const { randomUUID } = require("crypto");

const {
  findDueCallbacks,
  markCallbackProcessing,
  markCallbackCompleted,
  markCallbackFailed,
} = require("./callbackService");

const {
  createCall,
  updateCall,
} = require("./callService");

const {
  getCustomerContext,
} = require("./customer/customerContext");


async function checkCallbacks() {

  try {

    const callbacks =
      await findDueCallbacks();


    if (
      callbacks.length === 0
    ) {

      console.log(
        "Callback scheduler: no callbacks due."
      );

      return;

    }


    console.log(
      `Callback scheduler: ${callbacks.length} callback(s) due.`
    );


    for (
      const originalCall of callbacks
    ) {

      // Atomically claim the original callback request
      const processingCall =
        await markCallbackProcessing(
          originalCall.callId
        );


      if (!processingCall) {

        console.log(
          "Callback already being processed:",
          originalCall.callId
        );

        continue;

      }


      console.log(
        "Callback marked as processing:",
        processingCall.callId
      );

      console.log(
        "Customer:",
        processingCall.customerId
      );

      console.log(
        "Follow-up:",
        processingCall.followUpAt
      );

      // ----------------------------------------------------------
      // IMMEDIATE DNC RE-CHECK BEFORE DIALING
      // ----------------------------------------------------------
      if (processingCall.customerId) {
        const customer = await require("../models/Customer").findOne(
          { customerId: processingCall.customerId },
        ).lean();

        if (customer?.doNotCall === true) {
          console.log(
            "Customer is now Do Not Call, skipping callback:",
            processingCall.customerId
          );

          await markCallbackFailed(
            processingCall.callId,
            "Customer is now Do Not Call",
          );

          continue;
        }
      }

      // ----------------------------------------------------------
      // CREATE NEW OUTBOUND CALLBACK CALL RECORD
      // ----------------------------------------------------------
      const callbackCallId = `CALL_${randomUUID()}`;

      let callbackCall = null;

      try {
        callbackCall = await createCall({
          callId: callbackCallId,
          customerId: processingCall.customerId,
          phoneNumber: processingCall.phoneNumber,
          direction: "outbound",
          status: "created",
          originalCallId: processingCall.callId,
          summaryStatus: "pending",
          // Only carry forward callback-specific fields
          callbackStatus: "pending",
          callbackReason: processingCall.callbackReason,
          followUpAt: processingCall.followUpAt,
          followUpDate: processingCall.followUpDate,
          followUpRequired: true,
        });

        console.log(
          "Created callback call record:",
          callbackCallId,
          "for original:",
          processingCall.callId
        );
      } catch (createError) {
        console.error(
          "Failed to create callback call record:",
          createError.message
        );

        await markCallbackFailed(
          processingCall.callId,
          `Failed to create callback call: ${createError.message}`,
        );

        continue;
      }

      // ----------------------------------------------------------
      // CALLBACK CALL RECORD CREATED - MANUAL DISPATCH REQUIRED
      // ----------------------------------------------------------
      // Automatic outbound dialing is disabled. The callback call
      // record is created and marked as pending manual dispatch.
      // Operators must manually initiate the outbound call via
      // the dashboard or API.
      await updateCall(callbackCallId, {
        status: "pending_dispatch",
        callbackStatus: "pending_dispatch",
      });

      // Link original callback to new callback call
      await updateCall(processingCall.callId, {
        callbackStatus: "pending_dispatch",
        callbackCallId: callbackCallId,
      });

      console.log(
        "Callback call record created for manual dispatch:",
        "original=",
        processingCall.callId,
        "attempt=",
        callbackCallId,
        "status=pending_dispatch"
      );

    }

  } catch (error) {

    console.error(
      "Callback scheduler failed:",
      error
    );

  }

}


function startCallbackScheduler() {

  console.log(
    "Callback scheduler started."
  );


  checkCallbacks();


  setInterval(
    checkCallbacks,
    60 * 1000
  );

}


module.exports = {
  startCallbackScheduler,
  checkCallbacks,
};
