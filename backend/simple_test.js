require('dotenv').config();
const { connectDatabase } = require('./database/connection');
const BulkCall = require('./models/BulkCall');
const Call = require('./models/Call');
const { parseAndNormalizeNumbers, createBulkCall, startBulkCallCampaign } = require('./services/bulkCall/bulkCallService');
const { processBulkCall, getActiveBulkStatus } = require('./services/call/bulkCallProcessor');

async function test() {
  await connectDatabase();
  console.log('MongoDB connected');
  
  // Clean up any existing test campaigns
  await BulkCall.deleteMany({ name: 'Runtime Verification Campaign' });
  await Call.deleteMany({ bulkId: { $regex: '^BULK_' } });
  
  // 1. Create campaign
  const { numbers, errors } = parseAndNormalizeNumbers('+918197983277\n+919187715069');
  console.log('Normalized numbers:', numbers.map(n => n.normalized));
  
  const bulkCall = await createBulkCall({
    name: 'Runtime Verification Campaign',
    phoneNumbers: numbers,
    config: { gapBetweenCallsMs: 0, callTimeoutMs: 300000 }  // no artificial gap
  });
  console.log('Campaign created:', bulkCall.bulkId);
  
  // 2. Start campaign
  const started = await startBulkCallCampaign(bulkCall.bulkId);
  console.log('Campaign started:', !!started);
  
  // 3. Try duplicate start
  const duplicate = await startBulkCallCampaign(bulkCall.bulkId);
  console.log('Duplicate start prevented:', !duplicate);
  
  // 4. Check active processor
  const active = getActiveBulkStatus(bulkCall.bulkId);
  console.log('Active processor:', active);
  
  // 5. Start processor in background
  console.log('Starting processor in background...');
  processBulkCall(bulkCall.bulkId).catch(e => console.log('Processor error:', e.message));
  
  // 6. Monitor for 600 seconds (10 minutes)
  for (let i = 0; i < 600; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const status = await BulkCall.findOne({ bulkId: bulkCall.bulkId }).lean();
    console.log('[' + (i+1) + 's] status=' + status.status + ', processed=' + status.processedCount + ', currentCallId=' + status.currentCallId + ', failureReason=' + status.failureReason);
    if (status.status === 'completed' || status.status === 'failed') break;
  }
  
  // 7. Final check
  const final = await BulkCall.findOne({ bulkId: bulkCall.bulkId }).lean();
  console.log('Final campaign:', JSON.stringify(final, null, 2));
  
  const calls = await Call.find({ bulkId: bulkCall.bulkId }).lean();
  console.log('Call documents:', calls.length);
  for (const c of calls) {
    console.log('  Call:', c.callId, c.status, c.summaryStatus, c.endedAt);
  }
  
  process.exit(0);
}
test().catch(e => { console.error(e); process.exit(1); });