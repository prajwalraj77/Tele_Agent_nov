require('dotenv').config();
const { normalizePhoneNumber } = require('./services/phoneNormalizer');
const { connectDatabase } = require('./database/connection');
const Customer = require('./models/Customer');

async function main() {
  const raw = '+91 9187715069';
  const normalized = normalizePhoneNumber(raw);

  console.log('Raw input:', raw);
  console.log('Normalized:', normalized);
  console.log('Canonical (^+91\\d{10}$):', /^\\+91\\d{10}$/.test(normalized || ''));

  if (normalized) {
    await connectDatabase();

    // Exact match
    const customer1 = await Customer.findOne({ phoneNumber: normalized }).lean();
    console.log('Exact match customer:', customer1 ? customer1.customerId : 'NOT FOUND');

    // All variants like findCustomerByPhone does
    const possibleNumbers = [
      normalized,
      `+91${normalized}`,
      `91${normalized}`,
      `0${normalized}`,
    ];
    console.log('Possible lookups:', possibleNumbers);

    const customer2 = await Customer.findOne({ phoneNumber: { $in: possibleNumbers } }).lean();
    console.log('Any match customer:', customer2 ? customer2.customerId : 'NOT FOUND');
    if (customer2) {
      console.log('  doNotCall:', customer2.doNotCall);
      console.log('  interestStatus:', customer2.interestStatus);
      console.log('  phoneNumber stored:', customer2.phoneNumber);
    }

    process.exit(0);
  }
}

main().catch(e => { console.error(e); process.exit(1); });