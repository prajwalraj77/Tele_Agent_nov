// ============================================================
// CALL MONITOR SERVICE
// ============================================================
// Centralized real-time call monitoring for TeleAgent.
// Produces structured monitoring events that can be consumed by:
//   - Terminal console logging (this file)
//   - Frontend WebSocket delivery (Phase 3)
// Every event includes: event, callId, timestamp, and event-specific data.
// Uses CALL_DEBUG_LOGGING env var to control verbose transcript logging.
// ============================================================

const EventEmitter = require("events");

class CallMonitor extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100);
    this.enabled = process.env.CALL_DEBUG_LOGGING === "true";
    this.calls = new Map(); // callId -> call record
  }

  // ------------------------------------------------------------------
  // Lifecycle control
  // ------------------------------------------------------------------

  enable() {
    this.enabled = true;
  }

  disable() {
    this.enabled = false;
  }

  isEnabled() {
    return this.enabled;
  }

  // ------------------------------------------------------------------
  // Call registration
  // ------------------------------------------------------------------

  registerCall(callId, callData = {}) {
    const callRecord = {
      callId,
      ...callData,
      startedAt: Date.now(),
      customerUtterances: 0,
      aiResponses: 0,
      interruptions: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      responseLatencies: [],
      firstResponseTime: null,
      fastestResponse: null,
      slowestResponse: null,
      events: [],
      finalized: false,
    };

    this.calls.set(callId, callRecord);

    const event = this._emit("call.started", callId, {
      callType: callData.callType || "unknown",
      customerId: callData.customerId || null,
      customerName: callData.customerName || null,
      phoneNumber: callData.phoneNumber || null,
      direction: callData.direction || "inbound",
      source: callData.source || "unknown",
      model: "gemini-3.1-flash-live-preview",
      systemInstructionChars: callData.systemInstructionChars || null,
      customerContextChars: callData.customerContextChars || null,
      estimatedInitialTokens: callData.estimatedInitialTokens || null,
    });

    return event;
  }

  // ------------------------------------------------------------------
  // Generic event emitter with call tracking
  // ------------------------------------------------------------------

  _emit(event, callId, data = {}) {
    const eventObj = {
      event,
      callId,
      timestamp: Date.now(),
      ...data,
    };

    const call = this.calls.get(callId);
    if (call) {
      call.events.push(eventObj);
    }

    this.emit(event, eventObj);

    if (this.enabled) {
      this._logEvent(eventObj);
    }

    return eventObj;
  }

  _logEvent(event) {
    const ts = new Date(event.timestamp).toISOString();
    const parts = [`[${ts}]`, `[call:${event.callId}]`, `[${event.event}]`];
    const detail = this._eventDetail(event);
    if (detail) {
      parts.push(detail);
    }
    console.log(parts.join(" "));
  }

  _eventDetail(event) {
    switch (event.event) {
      case "customer.transcript":
        return `text="${event.truncatedText || event.text}" lang=${event.languageCode} turn=${event.turnId}`;
      case "ai.transcript":
        return `text="${event.truncatedText || event.text}" lang=${event.languageCode} turn=${event.turnId}`;
      case "ai.response_started":
        return `turn=${event.turnId}`;
      case "ai.response_completed":
        return `turn=${event.turnId} durationMs=${event.responseDurationMs} firstAudioMs=${event.firstAudioMs}`;
      case "call.interrupted":
        return `turn=${event.interruptedTurnId} source=${event.source}`;
      case "token.usage":
        return `input=${event.inputTokens} output=${event.outputTokens} total=${event.totalTokens} source=${event.source}`;
      case "call.completed":
        return `durationMs=${event.durationMs} customerUtterances=${event.customerUtteranceCount} aiResponses=${event.aiResponseCount} interruptions=${event.interruptionCount} totalTokens=${event.totalTokens}`;
      default:
        return "";
    }
  }

  // ------------------------------------------------------------------
  // Customer speech events
  // ------------------------------------------------------------------

  customerSpeechStarted(callId, data = {}) {
    return this._emit("customer.speech_started", callId, {
      detectedLanguage: data.detectedLanguage || null,
      confidence: data.confidence || null,
    });
  }

  customerSpeechEnded(callId, data = {}) {
    const call = this.calls.get(callId);
    if (call) {
      call.customerUtterances = (call.customerUtterances || 0) + 1;
    }
    return this._emit("customer.speech_ended", callId, {
      durationMs: data.durationMs || null,
    });
  }

  customerTranscript(callId, data = {}) {
    const call = this.calls.get(callId);
    if (call) {
      call.customerUtterances = (call.customerUtterances || 0) + 1;
    }

    const text = data.text || "";
    const truncatedText =
      text.length > 100 ? text.slice(0, 100) + "..." : text;

    return this._emit("customer.transcript", callId, {
      text,
      truncatedText,
      languageCode: data.languageCode || null,
      turnId: data.turnId || null,
      eventSequence: data.eventSequence || null,
      timestampMs: data.timestamp || Date.now(),
    });
  }

  // ------------------------------------------------------------------
  // AI response events
  // ------------------------------------------------------------------

  aiResponseStarted(callId, data = {}) {
    const call = this.calls.get(callId);
    if (call) {
      call.firstResponseTime =
        call.firstResponseTime || data.timestamp || Date.now();
      call.responseStartTime = data.timestamp || Date.now();
    }
    return this._emit("ai.response_started", callId, {
      turnId: data.turnId || null,
      timestampMs: data.timestamp || Date.now(),
    });
  }

  aiTranscript(callId, data = {}) {
    const text = data.text || "";
    const truncatedText =
      text.length > 100 ? text.slice(0, 100) + "..." : text;

    return this._emit("ai.transcript", callId, {
      text,
      truncatedText,
      languageCode: data.languageCode || null,
      turnId: data.turnId || null,
      eventSequence: data.eventSequence || null,
      timestampMs: data.timestamp || Date.now(),
    });
  }

  aiResponseCompleted(callId, data = {}) {
    const call = this.calls.get(callId);
    if (call) {
      call.aiResponses = (call.aiResponses || 0) + 1;
      call.aiResponseCount = call.aiResponses;

      const responseDurationMs =
        data.responseDurationMs ||
        (data.timestamp && call.responseStartTime
          ? data.timestamp - call.responseStartTime
          : null);

      if (responseDurationMs !== null && responseDurationMs !== undefined) {
        call.responseLatencies.push(responseDurationMs);
        if (
          call.fastestResponse === null ||
          responseDurationMs < call.fastestResponse
        ) {
          call.fastestResponse = responseDurationMs;
        }
        if (
          call.slowestResponse === null ||
          responseDurationMs > call.slowestResponse
        ) {
          call.slowestResponse = responseDurationMs;
        }
      }
    }

    return this._emit("ai.response_completed", callId, {
      turnId: data.turnId || null,
      responseDurationMs: data.responseDurationMs || null,
      firstAudioMs: data.firstAudioMs || null,
      timestampMs: data.timestamp || Date.now(),
    });
  }

  // ------------------------------------------------------------------
  // Token usage events
  // ------------------------------------------------------------------

  tokenUsage(callId, data = {}) {
    const call = this.calls.get(callId);
    if (call) {
      if (data.inputTokens !== undefined) {
        call.inputTokens = (call.inputTokens || 0) + data.inputTokens;
      }
      if (data.outputTokens !== undefined) {
        call.outputTokens = (call.outputTokens || 0) + data.outputTokens;
      }
      call.totalTokens =
        (call.inputTokens || 0) + (call.outputTokens || 0);
    }

    return this._emit("token.usage", callId, {
      inputTokens: data.inputTokens || 0,
      outputTokens: data.outputTokens || 0,
      totalTokens:
        (data.inputTokens || 0) + (data.outputTokens || 0),
      isEstimate: data.isEstimate !== false, // Default to true for safety
      source: data.source || "estimate",
      timestampMs: data.timestamp || Date.now(),
    });
  }

  // ------------------------------------------------------------------
  // Interruption events
  // ------------------------------------------------------------------

  callInterrupted(callId, data = {}) {
    const call = this.calls.get(callId);
    if (call) {
      call.interruptions = (call.interruptions || 0) + 1;
    }

    return this._emit("call.interrupted", callId, {
      interruptedTurnId: data.interruptedTurnId || null,
      source: data.source || "customer",
      aiAudioStopped: data.aiAudioStopped === true,
      customerSpeechCaptured: data.customerSpeechCaptured === true,
      aiResumed: data.aiResumed === true,
      timestampMs: data.timestamp || Date.now(),
    });
  }

  callResumed(callId, data = {}) {
    const call = this.calls.get(callId);
    if (call) {
      // Find the most recent interruption and mark it as resumed
      const events = call.events || [];
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].event === "call.interrupted" && events[i].aiResumed === false) {
          events[i].aiResumed = true;
          events[i].aiResumedAt = data.timestamp || Date.now();
          break;
        }
      }
    }

    return this._emit("call.resumed", callId, {
      resumedTurnId: data.turnId || null,
      timestampMs: data.timestamp || Date.now(),
    });
  }

  // ------------------------------------------------------------------
  // Call completion
  // ------------------------------------------------------------------

  callCompleted(callId, data = {}) {
    const call = this.calls.get(callId);
    if (call) {
      call.finalized = true;
      call.finalizedAt = Date.now();
      call.durationMs =
        data.durationMs ||
        (call.startedAt ? Date.now() - call.startedAt : null);
      call.customerUtteranceCount =
        (data.customerUtteranceCount ?? call.customerUtterances) || 0;
      call.aiResponseCount =
        (data.aiResponseCount ?? call.aiResponses) || 0;
      call.interruptionCount =
        (data.interruptionCount ?? call.interruptions) || 0;
      call.inputTokens =
        (data.inputTokens ?? call.inputTokens) || 0;
      call.outputTokens =
        (data.outputTokens ?? call.outputTokens) || 0;
      call.totalTokens =
        (data.totalTokens ??
          (call.inputTokens || 0) + (call.outputTokens || 0)) || 0;
    }

    return this._emit("call.completed", callId, {
      durationMs: call.durationMs || null,
      customerUtteranceCount: call.customerUtteranceCount || 0,
      aiResponseCount: call.aiResponseCount || 0,
      interruptionCount: call.interruptionCount || 0,
      inputTokens: call.inputTokens || 0,
      outputTokens: call.outputTokens || 0,
      totalTokens: call.totalTokens || 0,
      fastestResponse:
        (data.fastestResponse ?? call.fastestResponse) || null,
      slowestResponse:
        (data.slowestResponse ?? call.slowestResponse) || null,
      averageResponseMs:
        call.responseLatencies.length > 0
          ? Math.round(
              call.responseLatencies.reduce(
                (a, b) => a + b,
                0
              ) / call.responseLatencies.length
            )
          : null,
      finalCallStatus: data.finalCallStatus || "completed",
      transcriptPersistence: data.transcriptPersistence || "unknown",
      analysisStatus: data.analysisStatus || "unknown",
    });
  }

  // ------------------------------------------------------------------
  // Query methods
  // ------------------------------------------------------------------

  getCall(callId) {
    return this.calls.get(callId) || null;
  }

  getCallStats(callId) {
    const call = this.calls.get(callId);
    if (!call) {
      return null;
    }

    const latencies = call.responseLatencies || [];
    const avgLatency =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null;

    return {
      callId: call.callId,
      startedAt: call.startedAt,
      finalizedAt: call.finalizedAt,
      durationMs: call.durationMs,
      customerUtteranceCount: call.customerUtteranceCount || 0,
      aiResponseCount: call.aiResponseCount || 0,
      interruptionCount: call.interruptionCount || 0,
      inputTokens: call.inputTokens || 0,
      outputTokens: call.outputTokens || 0,
      totalTokens: call.totalTokens || 0,
      fastestResponse: call.fastestResponse || null,
      slowestResponse: call.slowestResponse || null,
      averageResponseMs: avgLatency,
      finalCallStatus: call.finalCallStatus || "unknown",
      transcriptPersistence: call.transcriptPersistence || "unknown",
      analysisStatus: call.analysisStatus || "unknown",
      events: call.events || [],
    };
  }

  getAllCalls() {
    return Array.from(this.calls.values()).map((call) =>
      this.getCallStats(call.callId)
    );
  }

  getActiveCalls() {
    return this.getAllCalls().filter((c) => !c.finalizedAt);
  }

  getCompletedCalls() {
    return this.getAllCalls().filter((c) => c.finalizedAt);
  }
}

// Singleton instance
const callMonitor = new CallMonitor();

module.exports = {
  CallMonitor,
  callMonitor,
};
