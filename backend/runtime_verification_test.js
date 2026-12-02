require('dotenv').config();

const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const { connectDatabase } = require('./database/connection');
const { startCallbackScheduler } = require('./services/callbackScheduler');
const { handleBrowserConnection } = require('./transports/browser');
const { handleExotelConnection } = require('./transports/exotel/exotelStream');
const callRoutes = require('./routes/callRoutes');
const customerRoutes = require('./routes/customerRoutes');
const exotelRoutes = require('./routes/exotelRoutes');
const BulkCall = require('./models/BulkCall');
const Call = require('./models/Call');

const app = express();
const server = http.createServer(app);
const PORT = 5001;

app.use(express.json());
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.get("/", (req, res) => res.send("Test Server Running"));
app.use("/api/call", callRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/exotel", exotelRoutes);

const mediaWss = new WebSocketServer({ noServer: true });
const exotelWss = new WebSocketServer({ noServer: true });

server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  if (url.pathname === "/media-stream") {
    mediaWss.handleUpgrade(request, socket, head, (ws) => mediaWss.emit("connection", ws, request));
    return;
  }
  if (url.pathname === "/exotel-stream") {
    exotelWss.handleUpgrade(request, socket, head, (ws) => exotelWss.emit("connection", ws, request));
    return;
  }
  socket.destroy();
});

mediaWss.on("connection", async (ws, request) => {
  try { await handleBrowserConnection(ws, request); } catch (e) { console.error(e); ws.close(); }
});

exotelWss.on("connection", async (ws, request) => {
  try { await handleExotelConnection(ws, request); } catch (e) { console.error(e); ws.close(); }
});

async function startTestServer() {
  await connectDatabase();
  startCallbackScheduler();
  return new Promise((resolve) => {
    server.listen(PORT, () => {
      console.log(`Test server running on http://localhost:${PORT}`);
      resolve();
    });
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function apiCall(method, path, body = null) {
  const url = `http://localhost:${PORT}${path}`;
  const options = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) options.body = JSON.stringify(body);
  
  const response = await fetch(url, options);
  const data = await response.json();
  return { status: response.status, data };
}