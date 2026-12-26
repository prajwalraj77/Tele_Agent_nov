import api from './client'

export const callsApi = {
  // Individual outbound call
  initiateCall: (phoneNumber) =>
    api.post('/call/', { phoneNumber }).then((res) => res.data),

  // Call history with pagination
  getCalls: (limit = 50, page = 1) =>
    api.get('/call/', { params: { limit, page } }).then((res) => res.data),

  getDashboardStats: () =>
    api.get('/call/stats').then((res) => res.data),

  getPendingFollowUps: (limit = 50) =>
    api.get('/call/follow-ups', { params: { limit } }).then((res) => res.data),

  // Bulk campaigns
  createBulkCampaign: (name, phoneNumbers, config) =>
    api.post('/call/bulk', { name, phoneNumbers, config }).then((res) => res.data),

  listBulkCampaigns: (limit = 50, page = 1) =>
    api.get('/call/bulk', { params: { limit, page } }).then((res) => res.data),

  startBulkCampaign: (bulkId) =>
    api.post(`/call/bulk/${bulkId}/start`).then((res) => res.data),

  getBulkCampaignStatus: (bulkId) =>
    api.get(`/call/bulk/${bulkId}`).then((res) => res.data),

  getBulkCampaignCalls: (bulkId) =>
    api.get(`/call/bulk/${bulkId}/calls`).then((res) => res.data),

  pauseBulkCampaign: (bulkId) =>
    api.post(`/call/bulk/${bulkId}/pause`).then((res) => res.data),

  resumeBulkCampaign: (bulkId) =>
    api.post(`/call/bulk/${bulkId}/resume`).then((res) => res.data),

  cancelBulkCampaign: (bulkId) =>
    api.post(`/call/bulk/${bulkId}/cancel`).then((res) => res.data),
}