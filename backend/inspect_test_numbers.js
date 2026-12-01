require('dotenv').config();
const { connectDatabase } = require('./database/connection');
const Customer = require('./models/Customer');
const { normalizePhoneNumber } = require('./services/phoneNormalizer');

async function main() {
  await connectDatabase();

  const numbers = ['+916364933941', '+916364926134'];

  for (const rawNumber of numbers) {
    const normalized = normalizePhoneNumber(rawNumber);
    console.log(`\n=== Number: ${rawNumber} ===
`);
    console.log(`  Normalized: ${normalized}`);
    console.log(`  Canonical format (^+91\\d{10}$): ${/^\+91\d{10}$/.test(normalized || '')}`);

    if (!normalized) {
      console.log('  Eligible: NO (normalization failed)');
      continue;
    }

    const customer = await Customer.findOne({ phoneNumber: normalized }).lean();

    if (!customer) {
      console.log(`  Customer exists: NO`);
      console.log(`  Eligible: YES (no existing customer record)`);
    } else {
      console.log(`  Customer exists: YES`);
      console.log(`  customerId: ${customer.customerId}`);
      console.log(`  doNotCall: ${customer.doNotCall}`);
      console.log(`  name: ${customer.name}`);
      console.log(`  source: ${customer.source}`);
      console.log(`  interestStatus: ${customer.interestStatus}`);
      console.log(`  Eligible: ${customer.doNotCall === false ? 'YES' : 'NO (DNC block)'}`);
    }
  }

  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
