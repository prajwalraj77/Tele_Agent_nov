// ============================================================
// CALL MONITOR WEBSOCKET BROADCASTER
// ============================================================
// Broadcasts CallMonitor events to authorized frontend WebSocket clients.
// Each client can subscribe to specific callIds.
// Maintains a snapshot of current call state for reconnection recovery.
// ============================================================

const { callMonitor } = require("./monitor");

// Connected WebSocket clients: Map<ws, { authorized: boolean, subscribedCallIds: Set<string> }>
const clientSockets = new Map();

// ------------------------------------------------------------------
// Initialize: subscribe to all CallMonitor events
// ------------------------------------------------------------------

const MONITORED_EVENTS = [
  "call.started",
  "customer.speech_started",
  "customer.speech_ended",
  "customer.transcript",
  "ai.response_started",
  "ai.transcript",
  "ai.response_completed",
  "call.interrupted",
  "call.resumed",
  "token.usage",
  "call.completed",
];

// Subscribe to all CallMonitor events and broadcast them
MONITORED_EVENTS.forEach((event) => {
  callMonitor.on(event, (eventData) => {
    broadcastEvent(event, eventData);
  });
});

// ------------------------------------------------------------------
// Broadcast an event to all subscribed clients
// ------------------------------------------------------------------

function broadcastEvent(event, callData) {
  const callId = callData.callId;
  const payload = JSON.stringify({
    type: event,
    ...callData,
  });

  for (const [ws, clientInfo] of clientSockets) {
    if (
      ws.readyState === 1 && // WebSocket.OPEN
      clientInfo.subscribedCallIds.has(callId)
    ) {
      try {
        ws.send(payload);
      } catch (err) {
        console.error("Failed to broadcast to client:", err.message);
      }
    }
  }
}

// ------------------------------------------------------------------
// Broadcast current snapshot of all active calls to a new client
// ------------------------------------------------------------------

function broadcastSnapshot(ws) {
  const activeCalls = callMonitor.getActiveCalls();

  // Send each call as a call.started event so the frontend can rebuild state
  for (const call of activeCalls) {
    const payload = JSON.stringify({
      type: "call.started",
      callId: call.callId,
      callType: "outbound", // Default; updated if we had more info
      direction: "inbound", // Default
      source: "browser",
      customerId: call.customerId,
      customerName: call.customerName,
      phoneNumber: call.phoneNumber,
      status: call.finalCallStatus || "active",
      timestamp: Date.now(),
    });

    try {
      if (ws.readyState === 1) {
        ws.send(payload);
      }
    } catch (err) {
      console.error("Failed to send snapshot to client:", err.message);
    }
  }
}

// ------------------------------------------------------------------
// WebSocket handler
// ------------------------------------------------------------------

function handleMonitorConnection(ws, request) {
  const clientInfo = {
    authorized: false,
    subscribedCallIds: new Set(),
    connectedAt: Date.now(),
  };

  clientSockets.set(ws, clientInfo);

  console.log("Monitoring WebSocket client connected");

  // Send initial snapshot of all active calls
  broadcastSnapshot(ws);

  ws.on("message", (message) => {
    try {
      const parsed = JSON.parse(message.toString());

      if (parsed.type === "subscribe") {
        const { callId } = parsed;
        if (callId && callMonitor.getCall(callId)) {
          clientInfo.subscribedCallIds.add(callId);
          clientInfo.authorized = true;

          // Send current state of this specific call
          const callStats = callMonitor.getCallStats(callId);
          if (callStats) {
            ws.send(
              JSON.stringify({
                type: "call.snapshot",
                callId,
                ...callStats,
              }),
            );
          }
        }
      } else if (parsed.type === "unsubscribe") {
        const { callId } = parsed;
        if (callId) {
          clientInfo.subscribedCallIds.delete(callId);
        }
      } else if (parsed.type === "getAllCalls") {
        // Send snapshot of all active calls
        broadcastSnapshot(ws);
      }
    } catch (err) {
      console.error("Failed to parse WebSocket message:", err.message);
    }
  });

  ws.on("close", () => {
    clientSockets.delete(ws);
    console.log("Monitoring WebSocket client disconnected");
  });

  ws.on("error", (error) => {
    console.error("Monitoring WebSocket error:", error.message);
    try {
      ws.close();
    } catch (_) {
      // Ignore
    }
  });
}

module.exports = {
  handleMonitorConnection,
  callMonitor,
};
