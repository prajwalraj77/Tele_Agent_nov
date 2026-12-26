// ============================================================
// CUSTOMER CONTEXT
// ============================================================
// Finds a customer using their phone number and prepares the
// combined customer conversation context for the AI.
// This is the SINGLE SOURCE OF TRUTH for customer lookup.
// ============================================================

const Customer = require("../../models/Customer");
const { normalizePhoneNumber, generatePhoneVariants } = require("../phoneNormalizer");

// Finds a customer using multiple Indian phone formats.
// Uses generatePhoneVariants for consistent lookup across all formats.
async function findCustomerByPhone(phone) {
  const normalizedPhone =
    normalizePhoneNumber(phone);

  if (!normalizedPhone) {
    return null;
  }

  const possibleNumbers = generatePhoneVariants(normalizedPhone);

  return await Customer.findOne({
    phoneNumber: {
      $in: possibleNumbers,
    },
  }).lean();
}

// Gets the customer context before a call.
// This is the SINGLE source of truth for customer lookup.
async function getCustomerContext(phone) {
  const normalizedPhone =
    normalizePhoneNumber(phone);

  console.log("");
  console.log("=================================");
  console.log("CUSTOMER CONTEXT LOOKUP");
  console.log("=================================");

  console.log(
    "Original phone:",
    phone,
  );

  console.log(
    "Normalized phone:",
    normalizedPhone,
  );

  if (!normalizedPhone) {
    console.log(
      "Invalid or missing phone number.",
    );

    return {
      customerExists: false,
      customerId: null,
      customerName: null,
      firstName: null,
      previousSummary: null,
      conversationRate: null,
      phoneNumber: null,
      interestStatus: null,
      interestScore: null,
      doNotCall: false,
      totalCalls: 0,
      totalIncomingCalls: 0,
      totalOutgoingCalls: 0,
      customer: null,
    };
  }

  const customer =
    await findCustomerByPhone(
      normalizedPhone,
    );

  if (!customer) {
    console.log(
      "Customer not found. New customer.",
    );

    console.log("=================================");
    console.log("");

    return {
      customerExists: false,
      customerId: null,
      customerName: null,
      firstName: null,
      previousSummary: null,
      conversationRate: null,
      phoneNumber: `+91${normalizedPhone.slice(3)}`,
      interestStatus: null,
      interestScore: null,
      doNotCall: false,
      totalCalls: 0,
      totalIncomingCalls: 0,
      totalOutgoingCalls: 0,
      customer: null,
    };
  }

  const customerName =
    customer.name || null;

  const firstName =
    customerName
      ? customerName
          .trim()
          .split(/\s+/)[0]
      : null;

  const customerId =
    customer.customerId || null;

  const previousSummary =
    customer.conversationSummary ||
    customer.latestSummary ||
    null;

  const conversationRate =
    typeof customer.conversationRate ===
      "number"
      ? customer.conversationRate
      : null;

  console.log(
    "Existing customer:",
    true,
  );

  console.log(
    "Customer ID:",
    customerId,
  );

  console.log(
    "Customer name:",
    customerName,
  );

  console.log(
    "First name:",
    firstName,
  );

  console.log(
    "Interest:",
    customer.interestStatus ||
      "Unknown",
  );

  console.log(
    "Interest Score:",
    customer.interestScore ?? "Not calculated",
  );

  console.log(
    "Conversation rate:",
    conversationRate ??
      "Not calculated",
  );

  console.log(
    "Do Not Call:",
    customer.doNotCall === true,
  );

  console.log(
    "Total Calls:",
    customer.totalCalls ?? 0,
  );

  console.log(
    "Incoming Calls:",
    customer.totalIncomingCalls ?? 0,
  );

  console.log(
    "Outgoing Calls:",
    customer.totalOutgoingCalls ?? 0,
  );

  console.log(
    "Combined summary available:",
    Boolean(previousSummary),
  );

  if (previousSummary) {
    console.log(
      "Customer conversation summary:",
      previousSummary,
    );
  }

  console.log("=================================");
  console.log("");

  return {
    customerExists: true,

    customerId,

    customerName,

    firstName,

    previousSummary,

    conversationRate,

    phoneNumber:
      customer.phoneNumber ||
      `+91${normalizedPhone.slice(3)}`,

    interestStatus:
      customer.interestStatus || null,

    interestScore:
      customer.interestScore ?? null,

    doNotCall:
      customer.doNotCall === true,

    totalCalls: customer.totalCalls ?? 0,
    totalIncomingCalls: customer.totalIncomingCalls ?? 0,
    totalOutgoingCalls: customer.totalOutgoingCalls ?? 0,

    customer,
  };
}

module.exports = {
  normalizePhoneNumber,
  findCustomerByPhone,
  getCustomerContext,
};
