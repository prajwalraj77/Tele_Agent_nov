const fs = require('fs');
const content = fs.readFileSync('backend/tests/testFallbackVerification.js', 'utf8');
let backtickCount = 0;
for (let i = 0; i < content.length; i++) {
  if (content[i] === '`') backtickCount++;
}
console.log('Backtick count:', backtickCount);
console.log('File length:', content.length);
console.log('Last 200 chars:', JSON.stringify(content.slice(-200)));
