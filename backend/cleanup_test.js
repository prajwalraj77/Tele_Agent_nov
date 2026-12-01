require('dotenv').config();
const { connectDatabase } = require('./database/connection');
const Customer = require('./models/Customer');
const BulkCall = require('./models/BulkCall');
const Call = require('./models/Call');

async function main() {
  await connectDatabase();
  await Customer.deleteMany({ customerId: { $in: ['CUS_TEST_SUCCESS_001', 'CUS_TEST_SUCCESS_002'] } });
  await BulkCall.deleteOne({ bulkId: 'BULK_e7b94ec7-4bf9-48ee-985e-ce07ac67b6ae' });
  await Call.deleteMany({ callId: 'CALL_46a18f4f-2dfd-464f-b28f-99f604528616' });
  console.log('Test data cleaned up');
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
