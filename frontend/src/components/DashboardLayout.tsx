import { ThemeToggle } from './ThemeToggle';
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell,
  Globe,
  LogOut,
  Menu,
  Search,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SUPPORTED_LANGUAGES, formatLocaleDate } from '../i18n';
import { apiRequest } from '../lib/api';
import { DynamicGreeting } from './DynamicGreeting';

export interface NavItem {
  id: string;
  labelKey: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface DashboardLayoutProps {
  roleTitle: string;
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  children: React.ReactNode;
}

interface SearchHit {
  type: string;
  id: string;
  title: string;
  subtitle: string;
  status: string;
  created_at: string;
}

export function DashboardLayout({
  roleTitle,
  navItems,
  activeTab,
  onSelectTab,
  children,
}: DashboardLayoutProps) {
  const { user, authStatus, logout, changeLanguage } = useAuth();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchType, setSearchType] = useState('all');
  const [searchResults, setSearchResults] = useState<SearchHit[] | null>(null);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searching, setSearching] = useState(false);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const loadNotifications = async () => {
    try {
      const res = await apiRequest<{ notifications: any[] }>('/api/notifications');
      setNotifications(res.notifications || []);
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    loadNotifications();
    const id = window.setInterval(loadNotifications, 25000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiRequest<{ results: SearchHit[]; total: number }>(
          `/api/search?q=${encodeURIComponent(trimmed)}&type=${encodeURIComponent(searchType)}&page_size=12`,
        );
        setSearchResults(res.results || []);
        setSearchTotal(res.total || 0);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchQuery, searchType]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/notifications/read', { method: 'POST', body: {} });
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    } catch {
      // ignore
    }
  };

  const handleSearchSelect = (hit: SearchHit) => {
    setSearchQuery('');
    setSearchResults(null);
    if (hit.type === 'transaction') onSelectTab('transactions');
    else if (hit.type === 'donation') onSelectTab('donations');
    else if (hit.type === 'request') onSelectTab('requests');
    else if (hit.type === 'user') onSelectTab('users');
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/', { replace: true });
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 bg-white border-r border-slate-200 shrink-0">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-2.5">
          <img
            src="/logo.png"
            alt="FoodResQ-2.0"
            className="h-9 w-auto object-contain mix-blend-multiply shrink-0"
          />
          <div className="min-w-0 border-l border-slate-200 pl-2.5">
            <div className="text-[11px] font-semibold text-slate-600 truncate">{roleTitle}</div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5" aria-label={`${roleTitle} navigation`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors text-left ${
                  active
                    ? 'bg-emerald-50 text-emerald-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{t(item.labelKey)}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200">
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>{t('nav.signOut')}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setSidebarOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200">
            <div className="h-16 px-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <img src="/logo.png" alt="FoodResQ-2.0" className="h-8 w-auto object-contain mix-blend-multiply" />
                <span className="text-xs font-semibold text-slate-500">· {roleTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="p-2 rounded-lg text-slate-600 hover:bg-slate-100"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg text-left ${
                      active ? 'bg-emerald-50 text-emerald-800 font-semibold' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-slate-200">
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50 rounded-lg"
              >
                <LogOut className="w-4 h-4" />
                <span>{t('nav.signOut')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Consistent Responsive Header Across All 4 Dashboards:
            Left: Menu + Context | Top-Middle: Global Search | Top-Right: Dynamic Greeting + Language + Notifications + Profile */}
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-2.5">
          <div className="flex items-center justify-between gap-3 sm:gap-4">
            {/* Left: Mobile toggle + current section */}
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden p-2 rounded-lg text-slate-700 hover:bg-slate-100"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="hidden xl:block text-sm font-semibold text-slate-900 whitespace-nowrap">
                {roleTitle}
              </div>
            </div>

            {/* Top-Middle: Global Search Bar (Role-Scoped via Backend) */}
            <div className="flex-1 max-w-xl relative">
              <div className="flex items-center bg-slate-50 border border-slate-300 rounded-lg focus-within:ring-2 focus-within:ring-emerald-600 focus-within:bg-white">
                <Search className="w-4 h-4 text-slate-400 ml-3 shrink-0" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('search.placeholder')}
                  aria-label="Global search"
                  className="w-full px-2.5 py-2 text-xs sm:text-sm bg-transparent focus:outline-none text-slate-900 placeholder:text-slate-400"
                />
                <select
                  aria-label="Filter search type"
                  value={searchType}
                  onChange={(e) => setSearchType(e.target.value)}
                  className="hidden sm:block text-xs text-slate-600 bg-transparent border-l border-slate-200 px-2 py-1.5 focus:outline-none"
                >
                  <option value="all">All</option>
                  <option value="transaction">Transactions</option>
                  {(user?.role === 'admin' || user?.role === 'manager' || user?.role === 'donor') && (
                    <option value="donation">Donations</option>
                  )}
                  {(user?.role === 'admin' || user?.role === 'manager' || user?.role === 'recipient') && (
                    <option value="request">Requests</option>
                  )}
                  {(user?.role === 'admin' || user?.role === 'manager') && <option value="user">Users</option>}
                </select>
              </div>

              {searchResults !== null && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-lg max-h-80 overflow-y-auto z-40">
                  <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between text-xs text-slate-500">
                    <span>{searching ? 'Searching...' : `${searchTotal} authorized match(es)`}</span>
                    <button type="button" onClick={() => setSearchQuery('')} className="hover:text-slate-900">
                      Clear
                    </button>
                  </div>
                  {searchResults.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 text-center">{t('search.noResults')}</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {searchResults.map((hit) => (
                        <button
                          key={`${hit.type}-${hit.id}`}
                          type="button"
                          onClick={() => handleSearchSelect(hit)}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 truncate">{hit.title}</span>
                            <span className="text-[11px] font-mono-tabular text-slate-500 shrink-0">{hit.status}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">{hit.subtitle}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Top-Right Cluster: Language Selector, Notifications, Profile, AND Mandatory Dynamic Greeting */}
            <div className="flex items-center gap-2 sm:gap-3.5 shrink-0">
              <ThemeToggle />
              {/* Language Selector */}
              <div className="hidden md:flex items-center gap-1 border border-slate-200 rounded-lg px-2 py-1.5 bg-white">
                <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <select
                  aria-label="Select language"
                  value={i18n.language}
                  onChange={(e) => changeLanguage(e.target.value)}
                  className="text-xs font-medium text-slate-700 bg-transparent focus:outline-none cursor-pointer"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Notifications Bell */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((v) => !v);
                    setProfileMenuOpen(false);
                    loadNotifications();
                  }}
                  className="relative p-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  aria-label="Notifications"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-emerald-700 text-white text-[10px] font-bold font-mono-tabular flex items-center justify-center">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-lg z-40">
                    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900">Notifications ({notifications.length})</span>
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="text-xs font-medium text-emerald-700 hover:underline"
                      >
                        Mark all read
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                      {notifications.length === 0 ? (
                        <div className="p-4 text-xs text-slate-500 text-center">No notifications yet.</div>
                      ) : (
                        notifications.map((n) => (
                          <div key={n.id} className={`px-4 py-3 text-xs ${n.is_read ? 'bg-white' : 'bg-emerald-50/40'}`}>
                            <div className="font-semibold text-slate-900">{n.title}</div>
                            <div className="text-slate-600 mt-0.5 leading-relaxed">{n.message}</div>
                            <div className="text-[11px] text-slate-400 mt-1">
                              {formatLocaleDate(n.created_at, i18n.language)}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Profile Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen((v) => !v);
                    setNotifOpen(false);
                  }}
                  className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 flex items-center gap-1.5"
                  aria-label="Account menu"
                >
                  <UserIcon className="w-4 h-4" />
                  <span className="hidden sm:inline text-xs font-semibold max-w-[90px] truncate">
                    {user?.full_name}
                  </span>
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-56 bg-white border border-slate-200 rounded-xl shadow-lg py-2 z-40 text-xs">
                    <div className="px-3.5 py-2 border-b border-slate-100">
                      <div className="font-semibold text-slate-900 truncate">{user?.full_name}</div>
                      <div className="text-slate-500 truncate">{user?.email}</div>
                      <div className="text-emerald-700 font-medium capitalize mt-0.5">{user?.role} · {user?.account_status}</div>
                    </div>
                    <div className="px-3.5 py-2 md:hidden border-b border-slate-100">
                      <label className="block text-[11px] text-slate-500 mb-1">Language</label>
                      <select
                        value={i18n.language}
                        onChange={(e) => changeLanguage(e.target.value)}
                        className="w-full text-xs border border-slate-200 rounded px-2 py-1"
                      >
                        {SUPPORTED_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>{l.label}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTab('profile');
                        setProfileMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2 text-slate-700 hover:bg-slate-50"
                    >
                      Profile &amp; Account Settings
                    </button>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full text-left px-3.5 py-2 text-red-700 hover:bg-red-50 font-medium"
                    >
                      Sign Out
                    </button>
                  </div>
                )}
              </div>

              {/* Mandatory Post-Login Top-Right Dynamic Greeting */}
              <div className="pl-2 sm:pl-3 border-l border-slate-200">
                <DynamicGreeting ranges={authStatus?.greeting_ranges} />
              </div>
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
