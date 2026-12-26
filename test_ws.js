const WebSocket = require('ws');
const ws = new WebSocket('ws://localhost:5000/monitor-stream');
ws.on('open', () => {
  console.log('WebSocket connected to /monitor-stream');
  ws.send(JSON.stringify({ type: 'getAllCalls' }));
});
ws.on('message', (data) => {
  const msg = JSON.parse(data);
  console.log('Received:', msg.type || msg);
});
ws.on('error', (err) => console.error('Error:', err.message));
ws.on('close', () => console.log('WebSocket closed'));
setTimeout(() => ws.close(), 3000);