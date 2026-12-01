require('dotenv').config();
const { connectDatabase } = require('./database/connection');
const Customer = require('./models/Customer');

async function main() {
  await connectDatabase();

  const customers = [
    {
      customerId: 'CUS_TEST_ELIGIBLE_004',
      name: 'Test Customer One',
      phoneNumber: '+918197983277',
      doNotCall: false,
      source: 'test'
    },
    {
      customerId: 'CUS_TEST_ELIGIBLE_005',
      name: 'Test Customer Two',
      phoneNumber: '+919187715069',
      doNotCall: false,
      source: 'test'
    }
  ];

  const results = [];
  for (const c of customers) {
    const existing = await Customer.findOne({ phoneNumber: c.phoneNumber });
    if (existing) {
      console.log(`Customer already exists: ${existing.customerId} (${existing.phoneNumber}) doNotCall=${existing.doNotCall}`);
      results.push(existing);
    } else {
      const created = await Customer.create(c);
      console.log(`Created: ${created.customerId} (${created.phoneNumber}) doNotCall=${created.doNotCall}`);
      results.push(created);
    }
  }

  // Verify eligibility
  for (const c of results) {
    const normalized = require('./services/phoneNormalizer').normalizePhoneNumber(c.phoneNumber);
    console.log(`\nVerification for ${c.customerId}:`);
    console.log(`  customerId: ${c.customerId}`);
    console.log(`  phoneNumber: ${c.phoneNumber}`);
    console.log(`  doNotCall: ${c.doNotCall}`);
    console.log(`  normalizePhoneNumber matches: ${normalized === c.phoneNumber}`);
    console.log(`  Eligible for outbound: ${c.doNotCall === false && normalized === c.phoneNumber}`);
  }

  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
