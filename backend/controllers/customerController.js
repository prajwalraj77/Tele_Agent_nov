// ============================================================
// CUSTOMER CONTROLLER
// ============================================================

const {
  listCustomers,
  getCustomerById,
  getCustomersForCRM,
  getFollowUpCustomers,
  getCustomerDetailsForCRM,
} = require("../services/customerService");

const Customer =
  require("../models/Customer");


// ============================================================
// GET CUSTOMERS (CRM list)
// ============================================================

async function getCustomers(req, res) {
  try {
    const requestedLimit = Number(req.query.limit);
    const requestedPage = Number(req.query.page);

    const limit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 200)
        : 50;
    const page =
      Number.isFinite(requestedPage) && requestedPage > 0
        ? requestedPage
        : 1;

    const result = await getCustomersForCRM({ limit, page });

    return res.json({
      success: true,
      customers: result.customers,
      pagination: result.pagination,
    });
  } catch (error) {
    console.error("Failed to list customers:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load customers.",
    });
  }
}


// ============================================================
// GET CUSTOMER DETAILS (CRM)
// ============================================================

async function getCustomerDetails(
  req,
  res,
) {
  try {
    const { customerId } = req.params;

    if (!customerId) {
      return res.status(400).json({
        success: false,
        message: "Customer ID is required",
      });
    }

    const isMongoId = /^[0-9a-fA-F]{24}$/.test(customerId);

    let customer = null;

    if (isMongoId) {
      customer = await Customer.findById(customerId);
    } else {
      customer = await getCustomerById(customerId);
    }

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found",
      });
    }

    // Use the CRM service function for detailed customer info
    const details = await getCustomerDetailsForCRM(customer.customerId);

    return res.json({
      success: true,
      ...details,
    });
  } catch (error) {
    console.error("Failed to get customer details:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load customer details.",
    });
  }
}


// ============================================================
// GET FOLLOW-UPS (CRM)
// ============================================================

async function getFollowUps(req, res) {
  try {
    const requestedLimit = Number(req.query.limit);
    const requestedPage = Number(req.query.page);

    const limit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 200)
        : 50;
    const page =
      Number.isFinite(requestedPage) && requestedPage > 0
        ? requestedPage
        : 1;

    const result = await getFollowUpCustomers({ limit, page });

    return res.json({
      success: true,
      followUps: result.followUps,
      pagination: result.pagination,
    });
  } catch (error) {
    console.error("Failed to list follow-ups:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load follow-ups.",
    });
  }
}

module.exports = {
  getCustomers,
  getCustomerDetails,
  getFollowUps,
};