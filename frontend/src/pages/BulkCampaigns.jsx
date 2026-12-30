import { useEffect, useState, useRef, useCallback } from 'react'
import { callsApi } from '../api/calls'
import { BulkForm } from '../components/BulkForm'
import { CampaignCard } from '../components/CampaignCard'
import { StatusBadge } from '../components/StatusBadge'
import { Alert } from '../components/DNCAlert'
import { formatPhoneNumber } from '../utils/phone'

export function BulkCampaigns() {
  const [campaigns, setCampaigns] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [loadingAction, setLoadingAction] = useState(null)
  const [selectedCampaign, setSelectedCampaign] = useState(null)
  const [campaignCalls, setCampaignCalls] = useState([])
  const [campaignCallsLoading, setCampaignCallsLoading] = useState(false)
  const [pollError, setPollError] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [lastFetchTime, setLastFetchTime] = useState(null)
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 })

  const campaignsRef = useRef(campaigns)
  const pollingTimeoutRef = useRef(null)
  const isPollingRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    campaignsRef.current = campaigns
  }, [campaigns])

  const fetchCampaigns = useCallback(async (isPolling = false) => {
    if (!mountedRef.current) return
    try {
      const data = await callsApi.listBulkCampaigns(pagination.limit, pagination.page)
      if (!mountedRef.current) return
      setCampaigns(data.bulkCalls || [])
      setPagination(prev => ({
        ...prev,
        total: data.pagination?.total ?? 0,
        totalPages: data.pagination?.totalPages ?? 0,
      }))
      setLastFetchTime(new Date())
      setPollError(null)
    } catch (error) {
      if (!mountedRef.current) return
      const errorMessage = error.message || 'Failed to fetch campaigns'
      if (isPolling) {
        setPollError({ message: errorMessage, time: new Date() })
      } else {
        setPollError({ message: errorMessage, time: new Date() })
      }
      console.error('Failed to fetch campaigns:', error)
    } finally {
      if (!isPolling) {
        setLoading(false)
      }
    }
  }, [pagination.limit, pagination.page])

  useEffect(() => {
    mountedRef.current = true
    fetchCampaigns()
    return () => { mountedRef.current = false }
  }, [fetchCampaigns])

  useEffect(() => {
    const hasRunningCampaign = campaignsRef.current.some(c => c.status === 'running')

    if (pollingTimeoutRef.current) {
      clearTimeout(pollingTimeoutRef.current)
      pollingTimeoutRef.current = null
    }

    if (!hasRunningCampaign) {
      return
    }

    const scheduleNextPoll = () => {
      if (!mountedRef.current) return
      pollingTimeoutRef.current = setTimeout(runPoll, 3000)
    }

    const runPoll = async () => {
      if (!mountedRef.current) return
      if (isPollingRef.current) {
        scheduleNextPoll()
        return
      }

      isPollingRef.current = true
      try {
        await fetchCampaigns(true)
      } finally {
        isPollingRef.current = false
        if (mountedRef.current) {
          const stillRunning = campaignsRef.current.some(c => c.status === 'running')
          if (stillRunning) {
            scheduleNextPoll()
          }
        }
      }
    }

    runPoll()

    return () => {
      if (pollingTimeoutRef.current) {
        clearTimeout(pollingTimeoutRef.current)
        pollingTimeoutRef.current = null
      }
    }
  }, [fetchCampaigns])

  const handleCreate = async (data) => {
    setCreating(true)
    try {
      const result = await callsApi.createBulkCampaign(data.name, data.phoneNumbers)
      setCampaigns(prev => [result, ...prev])
    } catch (error) { throw error } finally { setCreating(false) }
  }

  const handleStart = async (bulkId) => {
    setLoadingAction(bulkId)
    setActionError(null)
    try {
      await callsApi.startBulkCampaign(bulkId)
      await fetchCampaigns()
    } catch (error) {
      console.error('Failed to start campaign:', error)
      if (error.code === 'STALE_CAMPAIGN_STATE') {
        setActionError({ message: error.message, code: error.code, bulkId })
      }
      throw error
    }
    finally { setLoadingAction(null) }
  }

  const handlePause = async (bulkId) => {
    setLoadingAction(bulkId)
    setActionError(null)
    try {
      await callsApi.pauseBulkCampaign(bulkId)
      await fetchCampaigns()
    } catch (error) {
      console.error('Failed to pause campaign:', error)
      if (error.code === 'STALE_CAMPAIGN_STATE') {
        setActionError({ message: error.message, code: error.code, bulkId })
      }
      throw error
    }
    finally { setLoadingAction(null) }
  }

  const handleResume = async (bulkId) => {
    setLoadingAction(bulkId)
    setActionError(null)
    try {
      await callsApi.resumeBulkCampaign(bulkId)
      await fetchCampaigns()
    } catch (error) {
      console.error('Failed to resume campaign:', error)
      if (error.code === 'STALE_CAMPAIGN_STATE') {
        setActionError({ message: error.message, code: error.code, bulkId })
      }
      throw error
    }
    finally { setLoadingAction(null) }
  }

  const handleCancel = async (bulkId) => {
    setLoadingAction(bulkId)
    setActionError(null)
    try {
      await callsApi.cancelBulkCampaign(bulkId)
      await fetchCampaigns()
    } catch (error) {
      console.error('Failed to cancel campaign:', error)
      if (error.code === 'STALE_CAMPAIGN_STATE') {
        setActionError({ message: error.message, code: error.code, bulkId })
      }
      throw error
    }
    finally { setLoadingAction(null) }
  }

  const handlePageChange = (page) => {
    setPagination(prev => ({ ...prev, page }))
  }

  const handleViewCalls = async (bulkId) => {
    const campaign = campaignsRef.current.find(c => c.bulkId === bulkId)
    setSelectedCampaign(campaign)
    setCampaignCalls([])
    setCampaignCallsLoading(true)
    try {
      const data = await callsApi.getBulkCampaignCalls(bulkId)
      setCampaignCalls(data.calls || [])
    } catch (error) {
      console.error('Failed to fetch campaign calls:', error)
    } finally {
      setCampaignCallsLoading(false)
    }
  }

  if (selectedCampaign) {
    const totalNumbers = selectedCampaign.totalNumbers || 0
    const processedCount = selectedCampaign.processedCount || 0
    const answeredCount = selectedCampaign.answeredCount || 0
    const failedCount = selectedCampaign.failedCount || 0
    const noAnswerCount = selectedCampaign.noAnswerCount || 0
    const persistenceFailedCount = selectedCampaign.persistenceFailedCount || 0
    const progress = totalNumbers > 0 ? Math.min(100, Math.max(0, Math.round((processedCount / totalNumbers) * 100))) : 0

    return (
      <div className="fixed inset-0 bg-primary-900/50 flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true" aria-labelledby="campaign-detail-title">
        <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-auto flex flex-col shadow-modal">
          <div className="p-5 border-b border-primary-200 flex items-center justify-between">
            <h2 id="campaign-detail-title" className="heading-lg text-primary-900 truncate pr-4">Campaign Calls: {selectedCampaign.name}</h2>
            <button
              onClick={() => setSelectedCampaign(null)}
              className="btn btn-ghost btn-sm p-1.5"
              aria-label="Close campaign details"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div className="p-5">
            {/* Campaign Summary Stats */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-5">
              <div className="bg-primary-50 rounded-xl p-4">
                <p className="text-xs font-medium text-primary-500">Total Recipients</p>
                <p className="text-2xl font-bold text-primary-900 mt-0.5 tabular-nums">{totalNumbers}</p>
              </div>
              <div className={`bg-primary-50 rounded-xl p-4 ${selectedCampaign.status === 'running' ? 'ring-2 ring-success-500' : ''}`}>
                <p className="text-xs font-medium text-primary-500">Status</p>
                <StatusBadge status={selectedCampaign.status} className="mt-1" />
              </div>
              <div className="bg-success-50 rounded-xl p-4">
                <p className="text-xs font-medium text-success-600">Answered</p>
                <p className="text-2xl font-bold text-success-700 mt-0.5 tabular-nums">{answeredCount}</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-danger-50 rounded-xl p-3">
                  <p className="text-xs font-medium text-danger-600">Failed</p>
                  <p className="text-lg font-bold text-danger-700 mt-0.5 tabular-nums">{failedCount}</p>
                </div>
                <div className="bg-warning-50 rounded-xl p-3">
                  <p className="text-xs font-medium text-warning-600">No Answer</p>
                  <p className="text-lg font-bold text-warning-700 mt-0.5 tabular-nums">{noAnswerCount}</p>
                </div>
                <div className="bg-info-50 rounded-xl p-3">
                  <p className="text-xs font-medium text-info-600">Persistence Failed</p>
                  <p className="text-lg font-bold text-info-700 mt-0.5 tabular-nums">{persistenceFailedCount}</p>
                </div>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="mb-5">
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-primary-500">Progress</span>
                <span className="font-medium text-primary-900">{progress}%</span>
              </div>
              <div className="h-2 bg-primary-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    selectedCampaign.status === 'running' ? 'bg-success-500' :
                    selectedCampaign.status === 'paused' ? 'bg-warning-500' :
                    selectedCampaign.status === 'completed' ? 'bg-success-600' :
                    'bg-brand-500'
                  }`}
                  style={{ width: `${progress}%` }}
                  role="progressbar"
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                />
              </div>
            </div>

            {/* Call Records Table */}
            <h3 className="heading-sm text-primary-900 mb-3">Call Records</h3>
            {campaignCallsLoading ? (
              <div className="space-y-3">
                {[...Array(5)].map((_, i) => (
                  <div key={i} className="h-16 skeleton rounded-xl" />
                ))}
              </div>
            ) : campaignCalls.length === 0 ? (
              <div className="empty-state">
                <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                </svg>
                <p className="empty-state-title">No call records yet</p>
                <p className="empty-state-message">Calls will appear here as the campaign runs.</p>
              </div>
            ) : (
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="w-8">#</th>
                      <th>Phone Number</th>
                      <th className="w-28">Status</th>
                      <th className="w-36">Outcome</th>
                      <th className="w-24">Duration</th>
                      <th className="w-36">Call ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-primary-100">
                    {campaignCalls.map((call, idx) => (
                      <tr key={call.callId} className="hover:bg-primary-50/50">
                        <td className="text-xs text-primary-400">{idx + 1}</td>
                        <td className="font-mono text-sm text-primary-900">{formatPhoneNumber(call.phoneNumber)}</td>
                        <td><StatusBadge status={call.status} variant="dot" /></td>
                        <td>
                          {call.callOutcome ? (
                            <StatusBadge status={call.callOutcome} variant="dot" />
                          ) : (
                            <span className="text-xs text-primary-400">—</span>
                          )}
                        </td>
                        <td className="font-mono text-xs text-primary-600">
                          {call.durationSeconds ? `${Math.floor(call.durationSeconds / 60)}m ${call.durationSeconds % 60}s` : '—'}
                        </td>
                        <td className="font-mono text-xs text-primary-500 truncate max-w-[120px]">{call.callId}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="page-header">
        <h1 className="page-title">Bulk Campaigns</h1>
        <p className="page-subtitle">Create and manage outbound call campaigns</p>
      </div>

      {pollError && (
        <Alert
          type="warning"
          title="Polling Issue"
          message={`Polling failed: ${pollError.message} (last successful fetch: ${lastFetchTime ? lastFetchTime.toLocaleTimeString() : 'never'})`}
          code="POLL_ERROR"
          onDismiss={() => setPollError(null)}
        />
      )}

      {actionError && (
        <Alert
          type="danger"
          title="Action Failed"
          message={actionError.message + (actionError.code === 'STALE_CAMPAIGN_STATE' ? ' — The campaign state may be stale (completed or crashed). Try refreshing.' : '')}
          code={actionError.code || 'ACTION_ERROR'}
          onDismiss={() => setActionError(null)}
        />
      )}

      {/* Create Campaign Form */}
      <section className="card card-elevated p-5">
        <h2 className="heading-sm text-primary-900 mb-4">Create New Campaign</h2>
        <BulkForm onSubmit={handleCreate} loading={creating} />
      </section>

      {/* Campaigns List */}
      {loading ? (
        <div className="space-y-4" role="status" aria-label="Loading campaigns">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="card card-elevated p-5 skeleton-card" />
          ))}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="card card-elevated p-8 text-center">
          <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
          </svg>
          <h3 className="empty-state-title">No campaigns yet</h3>
          <p className="empty-state-message">Create your first bulk campaign above to get started.</p>
        </div>
      ) : (
        <>
          <div className="space-y-3" role="list" aria-label="Campaigns">
            {campaigns.map((campaign) => (
              <CampaignCard
                key={campaign.bulkId}
                campaign={campaign}
                onStart={handleStart}
                onPause={handlePause}
                onResume={handleResume}
                onCancel={handleCancel}
                onViewCalls={handleViewCalls}
                loadingAction={loadingAction}
              />
            ))}
          </div>

          {pagination.totalPages > 1 && (
            <nav className="flex items-center justify-between px-4 py-3 border-t border-primary-200" aria-label="Pagination">
              <p className="text-sm text-primary-500">
                Showing {((pagination.page - 1) * pagination.limit) + 1} to {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} campaigns
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => pagination.page > 1 && handlePageChange(pagination.page - 1)}
                  disabled={pagination.page === 1}
                  className="btn btn-outline btn-sm"
                  aria-label="Previous page"
                >
                  Previous
                </button>
                <button
                  onClick={() => pagination.page < pagination.totalPages && handlePageChange(pagination.page + 1)}
                  disabled={pagination.page === pagination.totalPages}
                  className="btn btn-outline btn-sm"
                  aria-label="Next page"
                >
                  Next
                </button>
              </div>
            </nav>
          )}
        </>
      )}
    </div>
  )
}