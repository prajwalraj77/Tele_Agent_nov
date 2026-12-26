# Backend-to-Frontend Feature Mapping & Implementation Plan

**Source of truth:** Backend (routes, controllers, services, Mongoose models)
**Principle:** Every frontend UI element must connect to an existing backend capability. No fake metrics, no hardcoded data, no invented endpoints.
**Constraints:** No backend modifications. No invented API endpoints. No mock data. No non-functional buttons. Preserve all existing functionality.

---

## Part 1: WebSocket Architecture Clarification

### /monitor-stream (Live Monitor frontend)
- **Route:** `ws://localhost:5000/monitor-stream` (backend: `server.js` line 143-158)
- **Handler:** `monitorBroadcaster.js` `handleMonitorConnection()`
- **Purpose:** Real-time monitoring events for the frontend Live Monitor page
- **Events broadcast:** `call.started, customer.speech_started, customer.speech_ended, customer.transcript, ai.response_started, ai.transcript, ai.response_completed, call.interrupted, call.resumed, token.usage, call.completed`
- **Client protocol:** Connect → send `{ type: "getAllCalls" }` → receive snapshot → receive live events
- **Subscription:** Client can send `{ type: "subscribe", callId }` to subscribe to specific call events

### /exotel-stream (Exotel telephony backend)
- **Route:** `ws://localhost:5000/exotel-stream` (backend: `server.js` line 161-176)
- **Handler:** `exotelStream.js` `handleExotelConnection()`
- **Purpose:** Exotel media/audio streaming — Exotel connects to this WebSocket for voice calls
- **NOT for frontend:** The Live Monitor page must NOT connect to this endpoint

### GET /api/exotel/stream-url
- **Route:** `GET /api/exotel/stream-url` (backend: `exotelRoutes.js`)
- **Purpose:** Returns the public WebSocket URL that Exotel should use to stream media — **for Exotel telephony, not for the frontend Live Monitor**
- **Frontend usage:** None. Live Monitor uses `/monitor-stream` only.

---

## Part 2: Corrected Feature Mapping Table

| # | Backend Feature | Backend File/API | Exposure Type | Available Data | Required Frontend UI | Status |
|---|-----------------|------------------|---------------|----------------|----------------------|--------|
| 1 | Dashboard statistics | `GET /api/call/stats` | REST API | `totalCalls, completedCalls, failedCalls, answeredCalls, missedCalls, inboundCalls, outboundCalls, totalCustomers, interestedCustomers, notInterestedCustomers, activeCampaigns, completedCampaigns` | Dashboard stats cards | 1 — Ready (REST) |
| 2 | List calls (paginated) | `GET /api/call/` | REST API | `calls[]` (Call model fields) + `{ page, limit, total, totalPages }` | Call History table | 1 — Ready (REST) |
| 3 | Individual outbound call | `POST /api/call/` | REST API | Body: `{ phoneNumber }`. Returns `callId, callSid, customer { customerId, name, phoneNumber, latestSummary, interestStatus, doNotCall }, customerExists, message` | New Outbound Call form | 1 — Ready (REST) |
| 4 | Pending follow-ups (call-level) | `GET /api/call/follow-ups` | REST API | `followUps[]` + pagination | Follow-ups list | 1 — Ready (REST) |
| 5 | Create bulk campaign | `POST /api/call/bulk` | REST API | Body: `{ name, phoneNumbers, config }`. Returns `bulkId, status, totalNumbers, validNumbers, errors, message` | Bulk campaign creation form | 1 — Ready (REST) |
| 6 | List bulk campaigns | `GET /api/call/bulk` | REST API | `bulkCalls[]` + `{ page, limit, total, totalPages }` | Bulk campaigns list | 1 — Ready (REST) |
| 7 | Get bulk campaign status | `GET /api/call/bulk/:bulkId` | REST API | BulkCall doc + `active` flag | Campaign detail/status view | 1 — Ready (REST) |
| 8 | Start bulk campaign | `POST /api/call/bulk/:bulkId/start` | REST API | Returns `bulkId, status: "running", message` | Start campaign button | 1 — Ready (REST) |
| 9 | Pause bulk campaign | `POST /api/call/bulk/:bulkId/pause` | REST API | Returns `success, message` | Pause campaign button | 1 — Ready (REST) |
| 10 | Resume bulk campaign | `POST /api/call/bulk/:bulkId/resume` | REST API | Returns `success, message` | Resume campaign button | 1 — Ready (REST) |
| 11 | Cancel bulk campaign | `POST /api/call/bulk/:bulkId/cancel` | REST API | Returns `success, message` | Cancel campaign button | 1 — Ready (REST) |
| 12 | Get bulk campaign calls | `GET /api/call/bulk/:bulkId/calls` | REST API | `calls[]` for the campaign | Campaign call detail list | 1 — Ready (REST) |
| 13 | List customers (CRM) | `GET /api/customers/` | REST API | `customers[]` + `{ page, limit, total, totalPages }` | Customers CRM list | 1 — Ready (REST) |
| 14 | Customer details | `GET /api/customers/:customerId` | REST API | `{ customer, followUp, latestCall, callHistory[] }` | Customer details page | 1 — Ready (REST) |
| 15 | Customer follow-ups | `GET /api/customers/follow-ups` | REST API | `followUps[]` + `{ page, limit, total, totalPages }` | Follow-ups page | 1 — Ready (REST) |
| 16 | Exotel stream URL | `GET /api/exotel/stream-url` | REST API (Exotel only) | `{ url }` | None — not for Live Monitor frontend | 2 — Backend only (Exotel integration) |
| 17 | Live Monitor WebSocket | `ws://localhost:5000/monitor-stream` | WebSocket events | Real-time events from MONITORED_EVENTS | Live Monitor page | 1 — Ready (WebSocket) |
| 18 | Call finalization / summary | `callFinalizer.js` `finalizeCall()` | Internal — results exposed via REST (call/customer detail APIs) | `summary, interestStatus, interestScore, callOutcome, followUpRequired, followUpDate, callbackReason, nextAction, summaryStatus` | Read-only display in call/customer detail | 2 — Internal (exposed via REST) |
| 19 | Call analysis | `callAnalysis.js` `analyzeCall()` | Internal — results exposed via REST (call/customer detail APIs) | `summary, interestStatus, interestScore, callOutcome, conversationRate` | Read-only display in call/customer detail | 2 — Internal (exposed via REST) |
| 20 | Customer creation by phone | `findOrCreateCustomerByPhoneNumber()` | Internal — results exposed via `POST /api/call/` (call initiation) | Creates customer from phone number during call | None — implicit via call initiation | 2 — Internal (exposed via REST) |
| 21 | Customer creation by name | `findOrCreateCustomerByName()` | Internal — no API | Creates customer from name | None | 3 — Not exposed |
| 22 | Update customer summary | `updateCustomerSummary()` | Internal — results exposed via REST (customer details API) | Updates `conversationSummary` | None — applied during call finalization | 2 — Internal (exposed via REST) |
| 23 | Update customer name | `updateCustomerName()` | Internal — no API | Updates `name` (validated) | None | 3 — Not exposed |
| 24 | Append recent call | `appendRecentCall()` | Internal — results exposed via REST (customer details API) | Pushes to `recentCalls[]` (capped at 20) | None — visible in call history | 2 — Internal (exposed via REST) |
| 25 | Callback scheduler | `callbackScheduler.js` `startCallbackScheduler()` | Internal — results exposed via REST (call list/follow-ups APIs) | Creates `pending_dispatch` callback call records every 60s | None — visible in call list/follow-ups | 2 — Internal (exposed via REST) |
| 26 | Call monitoring events | `monitor.js` `callMonitor` | Internal — exposed via WebSocket `/monitor-stream` | Real-time call events broadcast to frontend | Live Monitor page | 1 — Ready (WebSocket) |
| 27 | Idempotency ledger | `CallIdempotencyLedger` model | Internal — no API | `callId, customerId, status, appliedAt` | None — operational/internals | 3 — Not exposed |
| 28 | Hangup Exotel call | `hangupExotelCall(callSid)` | Internal — no API route | Terminates active Exotel call | None — no "Hangup" button | 3 — Not exposed |
| 29 | Bulk call progress | `updateBulkCallProgress()` / `updateNumberStatus()` | Internal — results exposed via REST (`GET /api/call/bulk/:id`) | Updates campaign stats and per-number status | None — visible via bulk campaign status API | 2 — Internal (exposed via REST) |
| 30 | Customer context lookup | `getCustomerContext()` | Internal — results exposed via `POST /api/call/` (call initiation) | `customerId, customerName, firstName, phoneNumber, previousSummary, interestStatus, doNotCall, customerExists` | None — used during call initiation | 2 — Internal (exposed via REST) |

---

## Part 3: Classification Summary

| Classification | Count | Features | Exposure |
|---|-------|----------|----------|
| 1 — Backend implemented and ready for frontend | 17 | Features 1-17 | REST API or WebSocket |
| 2 — Backend internal, results exposed via REST API | 12 | Features 18-20, 22-25, 29-30 | Read-only via existing REST responses |
| 3 — Backend internal, not exposed to frontend | 5 | Features 21, 23, 27, 28 | No UI — no API/WebSocket exposure |

---

## Part 4: API Response Structure Verification

Verified from controllers (not just model fields):

### Dashboard stats — `GET /api/call/stats`
Response: `{ success: true, stats: { totalCalls, completedCalls, failedCalls, answeredCalls, missedCalls, inboundCalls, outboundCalls, totalCustomers, interestedCustomers, notInterestedCustomers, activeCampaigns, completedCampaigns } }`

### Call list — `GET /api/call/`
Response: `{ success: true, calls: [ Call document fields ], pagination: { page, limit, total, totalPages } }`
Call fields include: `callId, phoneNumber, direction, status, startedAt, endedAt, durationSeconds, summary, interestStatus, callOutcome, followUpRequired, followUpAt, callbackStatus, nextAction, summaryStatus, externalCallSid, customerId, source, recordingUrl`

### Individual call initiation — `POST /api/call/`
Response: `{ success: true, callId, callSid, customer: { customerId, name, phoneNumber, latestSummary, conversationSummary, interestStatus, doNotCall }, customerExists, message }`
Error: 409 `{ success: false, code: "DO_NOT_CALL", message }`

### Bulk campaign creation — `POST /api/call/bulk`
Response: `{ success: true, bulkId, status: "created", totalNumbers, validNumbers, errors?, message }`

### Bulk campaign list — `GET /api/call/bulk`
Response: `{ success: true, bulkCalls: [ BulkCall document ], pagination: { page, limit, total, totalPages } }`

### Bulk campaign status — `GET /api/call/bulk/:bulkId`
Response: `{ success: true, bulkCall: { ...BulkCall document, active: boolean } }`
BulkCall fields: `bulkId, name, phoneNumbers[] { original, normalized, status, callId, externalCallSid, error, startedAt, answeredAt, endedAt, durationSeconds, attempts }, totalNumbers, processedCount, answeredCount, failedCount, noAnswerCount, status, config, currentIndex, currentCallId, failureReason, lastError, startedAt, completedAt`

### Bulk campaign controls — `POST /api/call/bulk/:bulkId/{start,pause,resume,cancel}`
Response: `{ success: true, message }` or `{ success: false, message, code? }`

### Bulk campaign calls — `GET /api/call/bulk/:bulkId/calls`
Response: `{ success: true, calls: [ Call documents ] }`

### Customer list — `GET /api/customers/`
Response: `{ success: true, customers: [ CRM customer objects ], pagination: { page, limit, total, totalPages } }`
CRM customer fields: `customerId, name, phone, callerId, direction, status, interest, interestScore, followUp, lastCalled, calls, totalIncomingCalls, totalOutgoingCalls, inboundCalls, outboundCalls, doNotCall`

### Customer details — `GET /api/customers/:customerId`
Response: `{ success: true, customer: { customerId, name, phoneNumber, interestStatus, interestScore, conversationSummary, conversationRate, totalCalls, totalIncomingCalls, totalOutgoingCalls, inboundCalls, outboundCalls, doNotCall }, followUp: { required, followUpAt, followUpDate, callbackReason, nextAction } | null, latestCall: { callId, direction, status, interestStatus, callOutcome, summary, durationSeconds, startedAt, endedAt, followUpRequired, followUpAt, callbackStatus, nextAction } | null, callHistory: [ { callId, direction, status, interestStatus, callOutcome, summary, durationSeconds, startedAt, endedAt, followUpRequired, followUpAt, callbackStatus, nextAction } ] }`

### Customer follow-ups — `GET /api/customers/follow-ups`
Response: `{ success: true, followUps: [ { customerId, name, phone, followUpAt, followUpDate, latestCall: { callId, direction, status, interestStatus, callOutcome, summary, callbackStatus, nextAction }, nextAction } ], pagination: { page, limit, total, totalPages } }`

### Live Monitor WebSocket — `ws://localhost:5000/monitor-stream`
Events: `call.started, customer.speech_started, customer.speech_ended, customer.transcript, ai.response_started, ai.transcript, ai.response_completed, call.interrupted, call.resumed, token.usage, call.completed`
Client sends: `{ type: "getAllCalls" }`, `{ type: "subscribe", callId }`, `{ type: "unsubscribe", callId }`
Server sends: `{ type: "call.snapshot", ... }` or event payloads

---

## Part 5: Frontend Page-to-Backend Mapping

| Page | Route | Backend APIs Used | WebSocket Used | UI Components Needed | Status |
|------|-------|-------------------|----------------|----------------------|--------|
| Dashboard | `/` | `GET /api/call/stats`, `GET /api/call/` | None | Stats cards, recent calls list, quick action links | Exists — verify |
| New Outbound Call | `/call/new` | `POST /api/call/` | None | Phone number input, DNC error handling, call result display | Exists — verify |
| Bulk Campaigns | `/campaigns` | `POST /api/call/bulk`, `GET /api/call/bulk`, `POST /api/call/bulk/:id/start`, `GET /api/call/bulk/:id`, `POST /api/call/bulk/:id/pause`, `POST /api/call/bulk/:id/resume`, `POST /api/call/bulk/:id/cancel`, `GET /api/call/bulk/:id/calls` | None | Campaign list, creation form, per-campaign detail with controls, per-number status table | Exists — verify |
| Call History | `/history` | `GET /api/call/` | None | Paginated call table with filters | Exists — verify |
| Customers | `/customers` | `GET /api/customers/` | None | Paginated customer CRM list | Exists — verify |
| Customer Details | `/customers/:customerId` | `GET /api/customers/:customerId` | None | Customer profile, interest score, call history, follow-up info | Exists — verify |
| Follow-ups | (via customers route) | `GET /api/customers/follow-ups` | None | Paginated follow-ups list | Exists — verify |
| Live Monitor | `/live-monitor` | None | `ws://localhost:5000/monitor-stream` | Real-time call event stream, active calls snapshot, subscribe controls | Exists — verify |

---

## Part 6: Frontend API Client Gap Analysis

| API Endpoint | Frontend Client Function Exists? | File | Needed For |
|---|---|---|---|
| `GET /api/call/` | Yes — `getCalls()` | `src/api/calls.js` | Dashboard, Call History |
| `GET /api/call/stats` | Yes — `getDashboardStats()` | `src/api/calls.js` | Dashboard |
| `GET /api/call/follow-ups` | Yes — `getPendingFollowUps()` | `src/api/calls.js` | Call-level follow-ups |
| `POST /api/call/` | Yes — `initiateCall()` | `src/api/calls.js` | New Outbound Call |
| `POST /api/call/bulk` | Yes — `createBulkCampaign()` | `src/api/calls.js` | Bulk Campaigns |
| `GET /api/call/bulk` | Yes — `listBulkCampaigns()` | `src/api/calls.js` | Bulk Campaigns |
| `POST /api/call/bulk/:id/start` | Yes — `startBulkCampaign()` | `src/api/calls.js` | Bulk Campaigns |
| `GET /api/call/bulk/:id` | Yes — `getBulkCampaignStatus()` | `src/api/calls.js` | Bulk Campaigns |
| `GET /api/call/bulk/:id/calls` | Yes — `getBulkCampaignCalls()` | `src/api/calls.js` | Bulk Campaigns |
| `POST /api/call/bulk/:id/pause` | Yes — `pauseBulkCampaign()` | `src/api/calls.js` | Bulk Campaigns |
| `POST /api/call/bulk/:id/resume` | Yes — `resumeBulkCampaign()` | `src/api/calls.js` | Bulk Campaigns |
| `POST /api/call/bulk/:id/cancel` | Yes — `cancelBulkCampaign()` | `src/api/calls.js` | Bulk Campaigns |
| `GET /api/customers/` | Yes — `getCustomers()` | `src/api/customers.js` | Customers |
| `GET /api/customers/follow-ups` | Yes — `getFollowUps()` | `src/api/customers.js` | Follow-ups |
| `GET /api/customers/:id` | Yes — `getCustomerDetails()` | `src/api/customers.js` | Customer Details |

**No missing API clients.** All backend REST APIs used by the frontend already have client functions. `GET /api/exotel/stream-url` is NOT needed by the frontend — it is for Exotel telephony integration only.

---

## Part 7: Design Implementation Plan

### Global Navigation and Layout

**Layout component** (`src/components/Layout.jsx`) — already exists:
- Sidebar navigation with links: Dashboard, New Call, Campaigns, Call History, Customers, Live Monitor
- Active route highlighting
- Responsive: collapsible on mobile

**Pages** (all exist):
- `src/pages/Dashboard.jsx` — `/`
- `src/pages/InitiateCall.jsx` — `/call/new`
- `src/pages/BulkCampaigns.jsx` — `/campaigns`
- `src/pages/CallHistory.jsx` — `/history`
- `src/pages/Customers.jsx` — `/customers`
- `src/pages/CustomerDetails.jsx` — `/customers/:customerId`
- `src/pages/LiveMonitor.jsx` — `/live-monitor`

### Colour Palette and Typographic System

**Primary:** TeleAgent brand — deep slate/navy (#1e293b) with accent cyan/blue (#0ea5e9)
**Secondary:** Neutral grays (#f8fafc, #f1f5f9, #e2e8f0)
**Status colors:**
- Success/completed: green (#10b981)
- Failed/error: red (#ef4444)
- Pending/running: amber (#f59e0b)
- Answered/active: blue (#3b82f6)
- No answer/missed: gray (#6b7280)
- Interested: green (#10b981)
- Not interested: red (#ef4444)
- Uncertain: amber (#f59e0b)

**Typography:** System font stack (Inter, -apple-system, sans-serif), clean sans-serif throughout

### Reusable Components (already exist)

| Component | File | Purpose |
|---|---|---|
| Layout | `src/components/Layout.jsx` | Shell with sidebar navigation |
| StatusBadge | `src/components/StatusBadge.jsx` | Status pill badges |
| BulkForm | `src/components/BulkForm.jsx` | Bulk campaign creation form |
| CallForm | `src/components/CallForm.jsx` | Single call initiation form |
| CallTable | `src/components/CallTable.jsx` | Call list table |
| CampaignCard | `src/components/CampaignCard.jsx` | Campaign summary card |
| DNCAlert | `src/components/DNCAlert.jsx` | Do-not-call warning |
| StatusBadge | `src/components/StatusBadge.jsx` | Status badge |

### Page-by-Page Layouts

**Dashboard** (`/`): Stats cards grid → Quick actions → Recent calls list (5 items, link to history)

**New Outbound Call** (`/call/new`): Phone number input → Submit → DNC error alert → Call result display

**Bulk Campaigns** (`/campaigns`): Campaign list table → Create campaign form → Per-campaign detail (status, per-number table, start/pause/resume/cancel buttons)

**Call History** (`/history`): Paginated call table with status/outcome badges

**Customers** (`/customers`): Paginated customer list with interest score, do-not-call indicator, latest call info

**Customer Details** (`/customers/:customerId`): Customer profile → Interest score → Follow-up info → Latest call → Full call history table

**Live Monitor** (`/live-monitor`): WebSocket connection status indicator → Active calls snapshot → Real-time event message stream → Per-call subscribe/unsubscribe controls

### Responsive Behaviour

- Sidebar collapses to hamburger menu on mobile (< 768px)
- Tables scroll horizontally on small screens
- Stats cards stack vertically on mobile
- Forms stack full-width on mobile

### Loading, Empty, and Error States

**Loading:** Skeleton placeholders (already implemented in Dashboard), spinner on form submission
**Empty:** "No calls yet" / "No customers found" / "No campaigns" messages with action links
**Error:** Toast/inline error message with retry button, DNC 409-specific error handling (already implemented)

### Design Direction

Modern, clean, professional TeleAgent identity:
- Slate/navy primary (#1e293b), cyan accent (#0ea5e9)
- Clean sans-serif typography
- Subtle borders (#e2e8f0), light backgrounds (#f8fafc)
- Status badges with meaningful colors
- No generic SaaS dashboard clones, no decorative flourishes
- Every element tied to real backend data

---

## Part 8: Strict Constraints (Confirmed)

- ✅ No backend modifications
- ✅ No invented API endpoints
- ✅ No mock data
- ✅ No non-functional buttons — every button maps to a real REST API or WebSocket action
- ✅ No removal of existing functionality
- ✅ Preserve all existing business logic
- ✅ Preserve all existing integrations (Exotel, Gemini, MongoDB)
- ✅ `GET /api/exotel/stream-url` is NOT used by Live Monitor frontend — it is for Exotel telephony only
- ✅ Live Monitor uses `ws://localhost:5000/monitor-stream` only

---

## Part 9: Validation Plan

1. Every `fetch`/`axios` call maps to a real backend route
2. Every displayed field exists in the actual backend response (verified from controllers)
3. Every button action maps to a real backend mutation endpoint
4. No hardcoded/mock data is displayed
5. Error responses (400, 404, 409, 500) are handled
6. Live Monitor connects to `/monitor-stream` only, never `/exotel-stream`
7. No API client function needed for `GET /api/exotel/stream-url`

---

## Part 10: Implementation Order

1. Verify all existing pages against the corrected mapping table
2. Fix any page that displays fields not present in backend responses
3. Remove any buttons/actions without corresponding backend endpoints
4. Confirm Live Monitor uses `/monitor-stream` only (verify no reference to Exotel stream URL)
5. Apply visual design polish (colors, typography, components, responsive behavior)

---

**Plan file:** `.kilo\plans/1797752245279-backend-frontend-feature-mapping.md`

Ready for approval.