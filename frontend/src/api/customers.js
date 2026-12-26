import api from './client'

export const customersApi = {
  getCustomers: (limit = 50, page = 1) => api.get('/customers/', { params: { limit, page } }).then((res) => res.data),
  getCustomerDetails: (customerId) => api.get(`/customers/${customerId}`).then((res) => res.data),
  getFollowUps: (limit = 50, page = 1) => api.get('/customers/follow-ups', { params: { limit, page } }).then((res) => res.data),
}