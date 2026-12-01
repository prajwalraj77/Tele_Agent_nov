require('dotenv').config();
const { connectDatabase } = require('./database/connection');
const Customer = require('./models/Customer');
const Call = require('./models/Call');

async function main() {
  await connectDatabase();

  const customerIds = [
    'CUS_0d46e09b-fdf8-4c58-b208-a76853368880',
    'CUS_f9086fd9-4ee1-4db8-9252-ca2989809cf9'
  ];

  const customers = await Customer.find({ customerId: { $in: customerIds } }).lean();

  for (const c of customers) {
    console.log(`\n=== Customer ${c.customerId} ===`);
    console.log(`  _id: ${c._id}`);
    console.log(`  name: ${c.name}`);
    console.log(`  phoneNumber: ${c.phoneNumber}`);
    console.log(`  doNotCall: ${c.doNotCall}`);
    console.log(`  source: ${c.source}`);
    console.log(`  interestStatus: ${c.interestStatus}`);
    console.log(`  conversationSummary: ${c.conversationSummary}`);
    console.log(`  conversationRate: ${c.conversationRate}`);
    console.log(`  latestCallId: ${c.latestCallId}`);
    console.log(`  latestCallAt: ${c.latestCallAt}`);
    console.log(`  followUpRequired: ${c.followUpRequired}`);
    console.log(`  followUpDate: ${c.followUpDate}`);
    console.log(`  followUpAt: ${c.followUpAt}`);
    console.log(`  callbackReason: ${c.callbackReason}`);
    console.log(`  createdAt: ${c.createdAt}`);
    console.log(`  updatedAt: ${c.updatedAt}`);
    console.log(`  __v: ${c.__v}`);
  }

  // Check all calls for these customerIds
  console.log('\n=== Call History for Both Customers ===');
  const calls = await Call.find({ customerId: { $in: customerIds } }).lean();
  console.log(`Total calls found: ${calls.length}`);
  for (const call of calls) {
    console.log(`  Call ${call.callId}:`);
    console.log(`    customerId: ${call.customerId}`);
    console.log(`    phoneNumber: ${call.phoneNumber}`);
    console.log(`    direction: ${call.direction}`);
    console.log(`    status: ${call.status}`);
    console.log(`    summaryStatus: ${call.summaryStatus}`);
    console.log(`    startedAt: ${call.startedAt}`);
    console.log(`    endedAt: ${call.endedAt}`);
    console.log(`    durationSeconds: ${call.durationSeconds}`);
    console.log(`    callOutcome: ${call.callOutcome}`);
    console.log(`    interestStatus: ${call.interestStatus}`);
    console.log(`    followUpRequired: ${call.followUpRequired}`);
    console.log(`    followUpAt: ${call.followUpAt}`);
  }

  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
