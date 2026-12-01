require('dotenv').config();
const { connectDatabase } = require('./database/connection');
const BulkCall = require('./models/BulkCall');

async function main() {
  await connectDatabase();

  const bulkCall = await BulkCall.create({
    bulkId: `BULK_TEST_${Date.now().toString(36).slice(-8)}`,
    name: 'Controlled Success-Path Test Campaign',
    phoneNumbers: [
      { original: '+918197983277', normalized: '+918197983277', status: 'pending' },
      { original: '+919187715069', normalized: '+919187715069', status: 'pending' }
    ],
    totalNumbers: 2,
    config: {
      maxRetries: 1,
      retryDelayMs: 5000,
      callTimeoutMs: 600000,
      gapBetweenCallsMs: 20000
    },
    status: 'created'
  });

  console.log(`Campaign created:`);
  console.log(`  bulkId: ${bulkCall.bulkId}`);
  console.log(`  status: ${bulkCall.status}`);
  console.log(`  totalNumbers: ${bulkCall.totalNumbers}`);
  console.log(`  config.gapBetweenCallsMs: ${bulkCall.config.gapBetweenCallsMs}`);
  console.log(`  phoneNumbers:`);
  for (const p of bulkCall.phoneNumbers) {
    console.log(`    ${p.normalized} - status: ${p.status}`);
  }

  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
