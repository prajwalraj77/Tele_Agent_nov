const fs = require('fs');
const content = fs.readFileSync('backend/tests/testFallbackVerification.js', 'utf8');
let lines = content.split('\n');
lines.forEach((line, i) => {
  let count = 0;
  for (let j = 0; j < line.length; j++) {
    if (line[j] === '`') count++;
  }
  if (count > 0) {
    console.log(`Line ${i+1}: ${count} backticks | ${line.substring(0, 80)}`);
  }
});
