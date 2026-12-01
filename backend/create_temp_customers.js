require('dotenv').config();
const { connectDatabase } = require('./database/connection');
const Customer = require('./models/Customer');

async function main() {
  await connectDatabase();

  const customers = [
    {
      customerId: 'CUS_TEST_SUCCESS_001',
      name: 'Test Customer One',
      phoneNumber: '+916364933941',
      doNotCall: false,
      source: 'test_success_path'
    },
    {
      customerId: 'CUS_TEST_SUCCESS_002',
      name: 'Test Customer Two',
      phoneNumber: '+916364926134',
      doNotCall: false,
      source: 'test_success_path'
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

  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
