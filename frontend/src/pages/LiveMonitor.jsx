import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StatusBadge } from '../components/StatusBadge'
import { Alert } from '../components/DNCAlert'

const WS_URL = import.meta.env.VITE_WS_BASE_URL || 'ws://localhost:5000'
const MONITOR_WS_URL = `${WS_URL.replace(/^http/, 'ws').replace(/\/$/, '')}/monitor-stream`

function formatTime(timestamp) {
  if (!timestamp) return '—'
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return '—'
  const totalSeconds = Math.max(0, Math.floor(Number(ms) / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`
}

function formatPhoneNumber(phone) {
  if (!phone) return '—'
  return String(phone)
}

const LANGUAGE_NAMES = {
  kn: 'Kannada',
  hi: 'Hindi',
  ta: 'Tamil',
  te: 'Telugu',
  ml: 'Malayalam',
  mr: 'Marathi',
  en: 'English',
}

const STATUS_NAMES = {
  completed: 'Completed',
  failed: 'Failed',
  pending: 'Pending',
  active: 'Active',
  disconnected: 'Disconnected',
}

function makeMessageId(message, fallbackType) {
  return [
    message.callId || 'unknown',
    message.eventSequence ?? message.turnId ?? fallbackType,
    message.timestampMs ?? message.timestamp ?? Date.now(),
    fallbackType,
  ].join('-')
}

export function LiveMonitor() {
  const [wsStatus, setWsStatus] = useState('disconnected')
  const [activeCalls, setActiveCalls] = useState([])
  const [selectedCallId, setSelectedCallId] = useState(null)
  const [messages, setMessages] = useState([])
  const [error, setError] = useState('')
  const wsRef = useRef(null)
  const reconnectTimerRef = useRef(null)
  const reconnectAttemptRef = useRef(0)
  const mountedRef = useRef(false)

  const addMessage = useCallback((message) => {
    setMessages((previous) => {
      if (previous.some((item) => item.id === message.id)) return previous
      return [...previous, message].slice(-2000)
    })
  }, [])

  const handleMessage = useCallback((msg) => {
    if (!msg || typeof msg !== 'object') return

    switch (msg.type) {
      case 'call.started':
      case 'call.snapshot': {
        if (!msg.callId) return
        setActiveCalls((previous) => {
          const existingIndex = previous.findIndex((call) => call.callId === msg.callId)
          const nextCall = {
            callId: msg.callId,
            customerName: msg.customerName || null,
            phoneNumber: msg.phoneNumber || null,
            direction: msg.direction || 'unknown',
            source: msg.source || 'unknown',
            model: msg.model || 'gemini-3.1-flash-live-preview',
            status: msg.finalCallStatus || msg.summaryStatus || msg.status || 'active',
            finalCallStatus: msg.finalCallStatus,
            startedAt: msg.startedAt || msg.timestamp || Date.now(),
            durationMs: msg.durationMs ?? null,
            language: msg.language || 'kn',
            summary: msg.summary || null,
            ...msg,
          }

          if (existingIndex === -1) return [nextCall, ...previous]
          return previous.map((call, index) =>
            index === existingIndex ? { ...call, ...nextCall } : call,
          )
        })
        return
      }

      case 'call.completed': {
        if (!msg.callId) return
        setActiveCalls((previous) =>
          previous.map((call) =>
            call.callId === msg.callId
              ? {
                  ...call,
                  status: msg.finalCallStatus || 'completed',
                  finalCallStatus: msg.finalCallStatus || 'completed',
                  durationMs: msg.durationMs ?? call.durationMs,
                  transcriptPersistence: msg.transcriptPersistence,
                  analysisStatus: msg.analysisStatus,
                }
              : call,
          ),
        )
        return
      }

      case 'customer.transcript':
      case 'ai.transcript': {
        const kind = msg.type === 'customer.transcript' ? 'customer' : 'ai'
        addMessage({
          id: makeMessageId(msg, kind),
          callId: msg.callId,
          type: kind,
          text: msg.text || '',
          timestamp: msg.timestampMs || msg.timestamp || Date.now(),
          languageCode: msg.languageCode || 'kn',
          turnId: msg.turnId,
          interrupted: msg.interrupted || false,
        })
        if (kind === 'customer' && msg.languageCode) {
          setActiveCalls((previous) =>
            previous.map((call) =>
              call.callId === msg.callId ? { ...call, language: msg.languageCode } : call,
            ),
          )
        }
        return
      }

      case 'ai.response_started':
        addMessage({
          id: makeMessageId(msg, 'response-started'),
          callId: msg.callId,
          type: 'ai_response_started',
          turnId: msg.turnId,
          timestamp: msg.timestampMs || msg.timestamp || Date.now(),
        })
        return

      case 'ai.response_completed':
        addMessage({
          id: makeMessageId(msg, 'response-completed'),
          callId: msg.callId,
          type: 'ai_response_completed',
          turnId: msg.turnId,
          timestamp: msg.timestampMs || msg.timestamp || Date.now(),
          responseDurationMs: msg.responseDurationMs,
          firstAudioMs: msg.firstAudioMs,
        })
        return

      case 'call.interrupted':
        addMessage({
          id: makeMessageId(msg, 'interrupted'),
          callId: msg.callId,
          type: 'interrupted',
          turnId: msg.interruptedTurnId,
          timestamp: msg.timestampMs || msg.timestamp || Date.now(),
          aiAudioStopped: Boolean(msg.aiAudioStopped),
          customerSpeechCaptured: Boolean(msg.customerSpeechCaptured),
          aiResumed: Boolean(msg.aiResumed),
        })
        return

      case 'call.resumed':
        addMessage({
          id: makeMessageId(msg, 'resumed'),
          callId: msg.callId,
          type: 'resumed',
          turnId: msg.resumedTurnId,
          timestamp: msg.timestampMs || msg.timestamp || Date.now(),
        })
        return

      case 'token.usage':
        addMessage({
          id: makeMessageId(msg, 'token-usage'),
          callId: msg.callId,
          type: 'token_usage',
          inputTokens: Number(msg.inputTokens) || 0,
          outputTokens: Number(msg.outputTokens) || 0,
          totalTokens: Number(msg.totalTokens) || 0,
          isEstimate: msg.isEstimate !== false,
          source: msg.source || 'estimate',
          timestamp: msg.timestampMs || msg.timestamp || Date.now(),
        })
        return

      case 'customer.speech_started':
        addMessage({
          id: makeMessageId(msg, 'speech_started'),
          callId: msg.callId,
          type: 'customer_speech_started',
          turnId: msg.turnId,
          timestamp: msg.timestampMs || msg.timestamp || Date.now(),
        })
        return

      case 'customer.speech_ended':
        addMessage({
          id: makeMessageId(msg, 'speech_ended'),
          callId: msg.callId,
          type: 'customer_speech_ended',
          turnId: msg.turnId,
          timestamp: msg.timestampMs || msg.timestamp || Date.now(),
        })
        return

      default:
        return
    }
  }, [addMessage])

  useEffect(() => {
    mountedRef.current = true
    let manuallyClosed = false

    const connect = () => {
      if (!mountedRef.current || manuallyClosed) return

      setWsStatus('connecting')
      setError('')

      let socket
      try {
        socket = new WebSocket(MONITOR_WS_URL)
      } catch (connectionError) {
        setError(connectionError.message || 'Unable to create monitoring connection')
        setWsStatus('disconnected')
        scheduleReconnect()
        return
      }

      wsRef.current = socket

      socket.onopen = () => {
        if (!mountedRef.current || wsRef.current !== socket) return
        reconnectAttemptRef.current = 0
        setWsStatus('connected')
        setError('')
        socket.send(JSON.stringify({ type: 'getAllCalls' }))
      }

      socket.onmessage = (event) => {
        try {
          handleMessage(JSON.parse(event.data))
        } catch (parseError) {
          console.error('Live Monitor: invalid WebSocket message', parseError)
        }
      }

      socket.onerror = (error) => {
        if (!mountedRef.current) return
        setError('Monitoring connection error. Reconnecting…')
        setWsStatus('disconnected')
      }

      socket.onclose = () => {
        if (!mountedRef.current || manuallyClosed || wsRef.current !== socket) return
        setWsStatus('disconnected')
        scheduleReconnect()
      }
    }

    const scheduleReconnect = () => {
      if (!mountedRef.current || manuallyClosed || reconnectTimerRef.current) return
      const attempt = reconnectAttemptRef.current++
      const delay = Math.min(1000 * (2 ** attempt), 15000)
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null
        connect()
      }, delay)
    }

    connect()

    return () => {
      manuallyClosed = true
      mountedRef.current = false
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current)
        reconnectTimerRef.current = null
      }
      if (wsRef.current) {
        wsRef.current.onclose = null
        wsRef.current.close()
        wsRef.current = null
      }
    }
  }, [handleMessage])

  const selectedCall = useMemo(
    () => activeCalls.find((call) => call.callId === selectedCallId) || null,
    [activeCalls, selectedCallId],
  )

  const selectedCallMessages = useMemo(
    () =>
      messages
        .filter((message) => message.callId === selectedCallId)
        .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0)),
    [messages, selectedCallId],
  )

  const customerUtterances = selectedCallMessages.filter(
    (message) => message.type === 'customer',
  ).length
  const aiResponses = selectedCallMessages.filter(
    (message) => message.type === 'ai_response_completed',
  ).length
  const interruptions = selectedCallMessages.filter(
    (message) => message.type === 'interrupted',
  ).length

  const latestTokenMessage = [...selectedCallMessages]
    .reverse()
    .find((message) => message.type === 'token_usage')
  const responseDurations = selectedCallMessages
    .filter(
      (message) =>
        message.type === 'ai_response_completed' &&
        Number.isFinite(Number(message.responseDurationMs)),
    )
    .map((message) => Number(message.responseDurationMs))

  const avgLatency =
    responseDurations.length > 0
      ? Math.round(
          responseDurations.reduce((sum, duration) => sum + duration, 0) /
          responseDurations.length,
        )
      : null
  const fastestResponse =
    responseDurations.length > 0 ? Math.min(...responseDurations) : null
  const slowestResponse =
    responseDurations.length > 0 ? Math.max(...responseDurations) : null

  const formatLanguage = (code) => LANGUAGE_NAMES[code] || code || '—'
  const formatStatus = (status) => STATUS_NAMES[status] || status || 'Unknown'

  const selectCall = (callId) => setSelectedCallId(callId)

  const navClass = ({ isActive }) =>
    `px-3 py-2 rounded-lg text-sm font-medium transition ${isActive
      ? 'bg-primary-50 text-primary-700'
      : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
    }`

  const getWsStatusConfig = () => {
    switch (wsStatus) {
      case 'connected':
        return { dot: 'bg-success-500', label: 'Live', text: 'text-success-700', bg: 'bg-success-50' }
      case 'connecting':
        return { dot: 'bg-warning-500 animate-pulse', label: 'Connecting…', text: 'text-warning-700', bg: 'bg-warning-50' }
      default:
        return { dot: 'bg-danger-500', label: 'Disconnected', text: 'text-danger-700', bg: 'bg-danger-50' }
    }
  }

  return (
    <main className="px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h1 className="page-title">Live Monitor</h1>
          <p className="page-subtitle">Real-time call monitoring dashboard</p>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 w-full sm:w-auto">
          {error && (
            <Alert type="danger" message={error} onDismiss={() => setError('')} />
          )}
          <div className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium ${getWsStatusConfig().bg}`}>
            <span className={`h-2 w-2 rounded-full ${getWsStatusConfig().dot}`} aria-hidden="true" />
            <span className={getWsStatusConfig().text}>{getWsStatusConfig().label}</span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedCallId(null)}
            className="btn btn-ghost btn-sm"
          >
            All Calls
          </button>
        </div>
      </div>

        {/* Active Calls */}
        <section className="card card-elevated mb-6">
          <div className="flex items-center justify-between border-b border-primary-200 px-5 py-4">
            <h2 className="heading-lg text-primary-900">Active Calls</h2>
            <span className="text-sm text-primary-500">{activeCalls.length} tracked</span>
          </div>

          {activeCalls.length === 0 ? (
            <div className="empty-state">
              <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
              </svg>
              <p className="empty-state-title">No calls tracked</p>
              <p className="empty-state-message">Calls will appear here when they connect to the monitor.</p>
            </div>
          ) : (
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th className="w-24">Call ID</th>
                    <th>Customer</th>
                    <th className="w-36">Phone</th>
                    <th className="w-24">Direction</th>
                    <th className="w-24">Status</th>
                    <th className="w-28">Language</th>
                    <th className="w-24">Duration</th>
                    <th className="w-20"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-primary-100">
                  {activeCalls.map((call) => {
                    const isSelected = selectedCallId === call.callId
                    return (
                      <tr
                        key={call.callId}
                        onClick={() => selectCall(call.callId)}
                        className={`cursor-pointer transition ${isSelected ? 'bg-brand-50' : 'hover:bg-primary-50/50'}`}
                      >
                        <td className="font-mono text-xs text-primary-700 whitespace-nowrap">
                          {String(call.callId || '').replace(/^CALL_/, '')}
                        </td>
                        <td className="text-sm text-primary-900">{call.customerName || 'Unknown'}</td>
                        <td className="font-mono text-xs text-primary-600">{formatPhoneNumber(call.phoneNumber)}</td>
                        <td>
                          <StatusBadge status={call.direction} variant="dot" />
                        </td>
                        <td>
                          <StatusBadge status={call.finalCallStatus || call.status} variant="dot" />
                        </td>
                        <td className="text-xs text-primary-600">{formatLanguage(call.language)}</td>
                        <td className="font-mono text-xs text-primary-500">{formatDuration(call.durationMs)}</td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              selectCall(call.callId)
                            }}
                            className="btn btn-ghost btn-sm"
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Call Detail Panel */}
        {selectedCall && (
          <section className="card card-elevated mb-6" aria-labelledby="call-detail-title">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-primary-200 px-5 py-4">
              <h2 id="call-detail-title" className="heading-lg text-primary-900">Call Details: {selectedCall.callId}</h2>
              <button
                type="button"
                onClick={() => setSelectedCallId(null)}
                className="btn btn-ghost btn-sm"
              >
                Back to All Calls
              </button>
            </div>

            <div className="p-5">
              {/* Call Info Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
                {[
                  ['Call ID', selectedCall.callId],
                  ['Customer', selectedCall.customerName || 'Unknown'],
                  ['Phone', formatPhoneNumber(selectedCall.phoneNumber)],
                  ['Direction', selectedCall.direction || '—'],
                  ['Source', selectedCall.source || '—'],
                  ['Status', formatStatus(selectedCall.finalCallStatus || selectedCall.status)],
                  ['Language', formatLanguage(selectedCall.language)],
                  ['Duration', formatDuration(selectedCall.durationMs)],
                  ['Model', selectedCall.model || '—'],
                ].map(([label, value]) => (
                  <div key={label} className="bg-primary-50 rounded-xl p-4">
                    <p className="text-xs uppercase tracking-wider text-primary-500">{label}</p>
                    <p className="mt-1 break-words text-sm text-primary-900 font-mono">{value}</p>
                  </div>
                ))}
              </div>

              {/* Metrics Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 mb-6">
                <div className="card card-hover p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="heading-sm text-primary-900">Token Usage</h3>
                    <span className="text-xs font-medium uppercase {latestTokenMessage?.isEstimate === false ? 'text-success-600' : 'text-warning-600'}">
                      {latestTokenMessage?.isEstimate === false ? 'Actual' : 'Estimated'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-primary-50 rounded-lg p-3 text-center">
                      <p className="text-xs uppercase text-primary-500">Input</p>
                      <p className="mt-1 font-mono text-lg text-primary-900">{latestTokenMessage?.inputTokens ?? 0}</p>
                    </div>
                    <div className="bg-primary-50 rounded-lg p-3 text-center">
                      <p className="text-xs uppercase text-primary-500">Output</p>
                      <p className="mt-1 font-mono text-lg text-primary-900">{latestTokenMessage?.outputTokens ?? 0}</p>
                    </div>
                    <div className="bg-primary-50 rounded-lg p-3 text-center">
                      <p className="text-xs uppercase text-primary-500">Total</p>
                      <p className="mt-1 font-mono text-lg text-primary-900">{latestTokenMessage?.totalTokens ?? 0}</p>
                    </div>
                  </div>
                </div>

                <div className="card card-hover p-4">
                  <h3 className="heading-sm text-primary-900 mb-3">Response Latency</h3>
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      ['Average', avgLatency],
                      ['Fastest', fastestResponse],
                      ['Slowest', slowestResponse],
                    ].map(([label, value]) => (
                      <div key={label} className="bg-primary-50 rounded-lg p-3 text-center">
                        <p className="text-xs uppercase text-primary-500">{label}</p>
                        <p className="mt-1 font-mono text-sm text-primary-900">{value === null ? '—' : `${value} ms`}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="card card-hover p-4">
                  <h3 className="heading-sm text-primary-900 mb-3">Conversation Stats</h3>
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      ['Customer', customerUtterances],
                      ['AI responses', aiResponses],
                      ['Interruptions', interruptions],
                    ].map(([label, value]) => (
                      <div key={label} className="bg-primary-50 rounded-lg p-3 text-center">
                        <p className="text-xs uppercase text-primary-500">{label}</p>
                        <p className="mt-1 font-mono text-lg text-primary-900">{value}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Conversation Timeline */}
              <div>
                <h3 className="heading-lg text-primary-900 mb-4">Conversation Timeline</h3>
                {selectedCallMessages.length === 0 ? (
                  <div className="empty-state py-12">
                    <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                    </svg>
                    <p className="empty-state-title">No events yet</p>
                    <p className="empty-state-message">Conversation events will appear here as they arrive.</p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[500px] overflow-auto scrollbar-thin">
                    {selectedCallMessages.map((message) => {
                      const time = formatTime(message.timestamp)

                      if (message.type === 'customer' || message.type === 'ai') {
                        const isCustomer = message.type === 'customer'
                        return (
                          <div key={message.id} className="flex gap-3 sm:flex-row">
                            <div className="sm:w-28 flex-shrink-0">
                              <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${isCustomer ? 'badge-success' : 'badge-info'}`}>
                                {isCustomer ? formatLanguage(message.languageCode) : 'AI Agent'}
                              </span>
                              <span className="block text-xs text-primary-400 mt-1">{time}</span>
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className={`rounded-xl p-3 ${isCustomer ? 'bg-green-50' : 'bg-blue-50'}`}>
                                <p className="whitespace-pre-wrap break-words text-sm text-primary-900">{message.text}</p>
                                {message.interrupted && (
                                  <span className="mt-1 inline-block text-xs font-medium text-danger-600 flex items-center gap-1">
                                    <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd"/></svg>
                                    Interrupted
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        )
                      }

                      if (message.type === 'ai_response_started' || message.type === 'ai_response_completed') {
                        const completed = message.type === 'ai_response_completed'
                        return (
                          <div key={message.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-indigo-50 p-3">
                            <span className="badge badge-info">{completed ? 'AI Response Completed' : 'AI Response Started'}</span>
                            <span className="text-xs text-primary-400">{time}</span>
                            {completed && (
                              <span className="text-sm text-primary-700">
                                Duration: {message.responseDurationMs ?? '—'} ms
                                {message.firstAudioMs !== undefined ? ` · First audio: ${message.firstAudioMs} ms` : ''}
                              </span>
                            )}
                          </div>
                        )
                      }

                      if (message.type === 'interrupted') {
                        return (
                          <div key={message.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-danger-50 p-3 border border-danger-200">
                            <span className="badge badge-danger">Interrupted</span>
                            <span className="text-sm text-danger-800">
                              Customer interrupted the AI. Audio stopped: {message.aiAudioStopped ? 'Yes' : 'No'}.
                              Customer speech captured: {message.customerSpeechCaptured ? 'Yes' : 'No'}.
                              AI resumed: {message.aiResumed ? 'Yes' : 'No'}.
                            </span>
                            <span className="text-xs text-primary-400">{time}</span>
                          </div>
                        )
                      }

                      if (message.type === 'resumed') {
                        return (
                          <div key={message.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-success-50 p-3 border border-success-200">
                            <span className="badge badge-success">AI Resumed</span>
                            <span className="text-sm text-success-800">AI response resumed after interruption.</span>
                            <span className="text-xs text-primary-400">{time}</span>
                          </div>
                        )
                      }

                      if (message.type === 'token_usage') {
                        return (
                          <div key={message.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-purple-50 p-3 border border-purple-200">
                            <span className="badge bg-purple-100 text-purple-700">Token Usage</span>
                            <span className="text-sm text-purple-900">
                              {message.inputTokens} input / {message.outputTokens} output / {message.totalTokens} total
                            </span>
                            <span className="text-xs text-primary-400">
                              {message.isEstimate ? 'Estimated' : 'Actual'} · {message.source} · {time}
                            </span>
                          </div>
                        )
                      }

                      if (message.type === 'customer_speech_started') {
                        return (
                          <div key={message.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-3 border border-amber-200">
                            <span className="badge badge-warning">Customer Speech Started</span>
                            <span className="text-xs text-primary-400">{time}</span>
                          </div>
                        )
                      }

                      if (message.type === 'customer_speech_ended') {
                        return (
                          <div key={message.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-3 border border-amber-200">
                            <span className="badge badge-warning">Customer Speech Ended</span>
                            <span className="text-xs text-primary-400">{time}</span>
                          </div>
                        )
                      }

                      return null
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}
      </main>
  )
}

export default LiveMonitor