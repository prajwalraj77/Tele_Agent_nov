const mongoose = require("mongoose");

// Verifies the MongoDB deployment supports multi-document ACID transactions
// via a no-op transaction probe. Does not write any data. Fails fast if the
// deployment does not support transactions.
async function verifyTransactionSupport() {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // intentional no-op probe
    });
  } finally {
    await session.endSession();
  }
}

async function connectDatabase() {
  try {
    const uri = process.env.MONGODB_URI;

    if (!uri) {
      throw new Error("MONGODB_URI environment variable is not set");
    }

    await mongoose.connect(uri, {
      // SRV connection options to handle DNS issues
      serverSelectionTimeoutMS: 30000,
      socketTimeoutMS: 45000,
      connectTimeoutMS: 30000,
      maxPoolSize: 10,
      minPoolSize: 2,
      retryWrites: true,
      retryReads: true,
      // Force IPv4 to avoid IPv6 DNS issues
      family: 4,
    });

    // Fail-fast: verify MongoDB supports multi-document ACID transactions
    // before the server accepts traffic. Call finalization requires
    // transactions for correctness.
    await verifyTransactionSupport();

    console.log(
      "MongoDB connected successfully",
    );
  } catch (error) {
    console.error(
      "MongoDB connection failed:",
      error
    );

    // Provide helpful error message for DNS issues
    if (error.name === 'MongoServerSelectionError' || error.message?.includes('ENOTFOUND')) {
      console.error(
        "\n⚠️  DNS Resolution Error: Cannot reach MongoDB Atlas cluster.\n" +
        "   This is likely a network/DNS issue on your machine.\n" +
        "   Try:\n" +
        "   1. Check your internet connection\n" +
        "   2. Try a different DNS (8.8.8.8, 1.1.1.1)\n" +
        "   3. Disable VPN/proxy if active\n" +
        "   4. Use a direct connection string instead of SRV\n" +
        "   5. Whitelist your IP in MongoDB Atlas Network Access\n"
      );
    }

    process.exit(1);
  }
}

module.exports = {
  connectDatabase,
};