import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'

const navigation = [
  { name: 'Dashboard', href: '/', icon: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
    </svg>
  )},
  { name: 'New Call', href: '/call/new', icon: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
    </svg>
  )},
  { name: 'Campaigns', href: '/campaigns', icon: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
    </svg>
  )},
  { name: 'Call History', href: '/history', icon: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 012-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  )},
  { name: 'Customers', href: '/customers', icon: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656-.126-1.283-.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
    </svg>
  )},
  { name: 'Live Monitor', href: '/live-monitor', icon: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
    </svg>
  )},
  { name: 'Settings', href: '/settings', icon: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.535 1.09l1.924 3.873c.63.992 1.073 2.448-.18 3.604l-2.361 2.538c-.355.876-.507 1.947-.047 2.919l2.23.463c.406.095.83.166 1.239.062l2.279-2.266c.593-.233 1.029-.447 1.307-.84l1.816-1.816c.214-.276.151-.676-.004-.916l-2.09-1.893c-.429-.389-.603-.982-.234-1.395l1.923-2.213c.346-.678.074-1.47-.58-1.78l-1.691-2.167c-.345-.382-.736-.757-1.133-.977l-.548-2.418c-.149-.539-.304-1.074-.55-1.582l2.106-2.15c.441-.629.33-1.405-.08-1.816L12 3.02l1.408 2.054c.482.523.388 1.43-.16 2.106l-2.09 2.23c-.356.569-.507 1.63-.046 2.92l2.23.463c.406.095.83.166 1.239.062l2.279-2.266c.593-.233 1.029-.447 1.307-.84l1.816-1.816c.214-.276.151-.676-.004-.916l-2.09-1.893c-.429-.389-.603-.982-.234-1.395l1.923-2.213c.346-.678.074-1.47-.58-1.78l-1.691-2.167c-.345-.382-.736-.757-1.133-.977l-.548-2.418c-.149-.539-.304-1.074-.55-1.582l2.106-2.15c.441-.629.33-1.405-.08-1.816l-2.09-2.23c-.356-.569-.507-1.63-.046-1.78l1.395-2.45c.29-.427.228-.925-.132-1.292l-2.24-2.21c-.32-.42-.676-.717-.997-1.027l-1.678-2.688c-.32-.43-.652-.965-.71-1.532l-1.853-.765c-.36-.148-.752-.187-1.113-.146l-2.487.472c-.426.102-.83.272-1.158.495l-.289 1.587c-.047.383-.105.76-.26 1.11l-1.478 1.625c-.42.47-.706 1.017-.81 1.57l-1.737 1.783c-.306.346-.488.784-.48 1.21l-.365.965c-.096.256-.07.52.08.764l1.524.21c.355.05.7.074 1.05.062l2.326-2.28c.389-.386.623-.982.382-1.342l-2.03-1.95c-.34-.382-.623-.957-.302-1.398l1.57-2.37c.265-.42.21-1.057-.16-1.296l-1.68-2.38c-.388-.53-.73-1.09-.69-1.69l-.408-2.41c-.08-.455-.162-.895-.36-1.275l1.47-1.86c.353-.516.306-1.145-.13-1.43l-1.37-1.617c-.32-.395-.616-.955-.75-1.43l-1.886-2.076c-.322-.406-.612-.91-.75-1.348l-1.76-1.89c-.35-.36-.706-.817-.87-1.25l-.5-2.02c-.1-.504-.252-1.002-.49-1.46l1.476-1.99c.406-.54.436-1.166.13-1.48l-1.38-1.84c-.36-.48-.69-1.09-.76-1.5l-1.815-1.77c-.385-.39-.75-.88-.92-1.31l-.51-2.06c-.13-.52-.304-1.034-.56-1.43l1.575-2.21c.482-.657.57-1.338.2-1.73l-1.5-2.13c-.5-.6-.93-1.23-.6-1.8l-1.88-1.88c-.6-.6-1.29-1.2-2.1-1.2z" />
    </svg>
  )},
]

export function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const location = useLocation()

  return (
    <div className="min-h-screen bg-primary-50 flex">
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-primary-900/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar - fixed width, full height on all screen sizes */}
      <aside
        className={`
          w-64 bg-white border-r border-primary-200 flex-shrink-0
          hidden lg:block
        `}
        aria-label="Main navigation"
      >
        <div className="flex flex-col h-screen">
          {/* Logo */}
          <div className="flex items-center gap-3 px-5 py-5 border-b border-primary-200">
            <NavLink to="/" className="flex items-center gap-2" aria-label="TeleAgent home">
              <svg className="w-8 h-8 text-brand-600" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 3C6.48 3 2 7.48 2 13s4.48 10 10 10 10-4.48 10-10S17.52 3 12 3zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z" />
              </svg>
              <span className="text-xl font-bold text-primary-900">TeleAgent</span>
            </NavLink>
          </div>

          {/* Navigation */}
          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
            {navigation.map((item) => (
              <NavLink
                key={item.name}
                to={item.href}
                className={({ isActive }) => `
                  flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200
                  ${isActive
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
                  }
                `}
              >
                <span className="flex-shrink-0 w-5 h-5 transition-colors duration-200 text-primary-400">
                  {item.icon}
                </span>
                {item.name}
              </NavLink>
            ))}
          </nav>

          {/* Footer */}
          <div className="px-3 py-4 border-t border-primary-200">
            <p className="text-xs text-primary-400 text-center">
              TeleAgent v1.0.0
            </p>
          </div>
        </div>
      </aside>

      {/* Mobile sidebar - fixed, full height, slides in */}
      <aside
        className={`
          fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-primary-200
          transform transition-transform duration-300 ease-out lg:hidden
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
        `}
        aria-label="Mobile navigation"
      >
        <div className="flex flex-col h-full">
          {/* Logo */}
          <div className="flex items-center gap-3 px-5 py-5 border-b border-primary-200">
            <NavLink to="/" className="flex items-center gap-2" aria-label="TeleAgent home">
              <svg className="w-8 h-8 text-brand-600" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 3C6.48 3 2 7.48 2 13s4.48 10 10 10 10-4.48 10-10S17.52 3 12 3zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z" />
              </svg>
              <span className="text-xl font-bold text-primary-900">TeleAgent</span>
            </NavLink>
            <button
              className="ml-auto p-1.5 rounded-lg text-primary-500 hover:bg-primary-100"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close sidebar"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Navigation */}
          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Mobile navigation">
            {navigation.map((item) => (
              <NavLink
                key={item.name}
                to={item.href}
                className={({ isActive }) => `
                  flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200
                  ${isActive
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-primary-600 hover:text-primary-900 hover:bg-primary-50'
                  }
                `}
                onClick={() => setSidebarOpen(false)}
              >
                <span className="flex-shrink-0 w-5 h-5 transition-colors duration-200 text-primary-400">
                  {item.icon}
                </span>
                {item.name}
              </NavLink>
            ))}
          </nav>

          {/* Footer */}
          <div className="px-3 py-4 border-t border-primary-200">
            <p className="text-xs text-primary-400 text-center">
              TeleAgent v1.0.0
            </p>
          </div>
        </div>
      </aside>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-primary-900/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Main content area - flex-1, starts at top, beside sidebar on desktop */}
      <div className="flex-1 min-w-0 lg:pl-0">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-primary-200 lg:hidden">
          <div className="flex items-center justify-between h-16 px-4">
            <button
              className="p-1.5 rounded-lg text-primary-500 hover:bg-primary-100"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open sidebar"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <NavLink to="/" className="flex items-center gap-2 flex-1 justify-center" aria-label="TeleAgent home">
              <svg className="w-8 h-8 text-brand-600" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 3C6.48 3 2 7.48 2 13s4.48 10 10 10 10-4.48 10-10S17.52 3 12 3zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z" />
              </svg>
              <span className="text-xl font-bold text-primary-900">TeleAgent</span>
            </NavLink>
            <div className="w-10" />
          </div>
        </header>

        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}