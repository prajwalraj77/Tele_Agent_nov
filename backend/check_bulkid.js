require('dotenv').config();
const { connectDatabase } = require('./database/connection');
const Call = require('./models/Call');

connectDatabase().then(async () => {
  const calls = await Call.find({ bulkId: { $ne: null } }).sort({ createdAt: -1 }).limit(5).lean();
  console.log('Calls with bulkId:', JSON.stringify(calls, null, 2));
  process.exit(0);
}).catch(e => console.error(e));