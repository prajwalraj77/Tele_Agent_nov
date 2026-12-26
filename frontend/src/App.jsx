import { Routes, Route } from 'react-router-dom'
import { Layout } from './components/Layout'
import { Dashboard } from './pages/Dashboard'
import { InitiateCall } from './pages/InitiateCall'
import { BulkCampaigns } from './pages/BulkCampaigns'
import { CallHistory } from './pages/CallHistory'
import { Customers } from './pages/Customers'
import { CustomerDetails } from './pages/CustomerDetails'
import { LiveMonitor } from './pages/LiveMonitor'
import { Settings } from './pages/Settings'

function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/call/new" element={<InitiateCall />} />
        <Route path="/campaigns" element={<BulkCampaigns />} />
        <Route path="/history" element={<CallHistory />} />
        <Route path="/customers" element={<Customers />} />
        <Route path="/customers/:customerId" element={<CustomerDetails />} />
        <Route path="/live-monitor" element={<LiveMonitor />} />
        <Route path="/settings" element={<Settings />} />
      </Route>
    </Routes>
  )
}

export default App