const express = require("express");
// Gets customer records from MongoDB.
const { getCustomers, getCustomerDetails, getFollowUps } = require("../controllers/customerController");

const router = express.Router();

// Gets customers (CRM list).
router.get("/", getCustomers);

// Gets follow-ups (CRM).
router.get("/follow-ups", getFollowUps);

// Gets customer details with call history.
router.get("/:customerId", getCustomerDetails);

module.exports = router;
