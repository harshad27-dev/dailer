import { useState, useEffect, useCallback } from 'react';
import {
  Phone, PhoneOff, Users, History, LogOut, Smartphone,
  Search, PhoneCall, Clock, TrendingUp, ChevronRight, X,
  BarChart3, CheckCircle2, XCircle, Timer
} from 'lucide-react';
import api from '../services/api';
import type { Employee, Customer, ActiveCall, CallHistory, CallStats, CallStatus } from '../types';

interface Props {
  employee: Employee;
  mobileOnline: boolean;
  activeCall: ActiveCall | null;
  onCallInitiated: (call: ActiveCall) => void;
  onCallCancelled: () => void;
  onLogout: () => void;
}

type Tab = 'customers' | 'history';

export default function Dashboard({ employee, mobileOnline, activeCall, onCallInitiated, onCallCancelled, onLogout }: Props) {
  const [tab, setTab] = useState<Tab>('customers');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [callHistory, setCallHistory] = useState<CallHistory[]>([]);
  const [stats, setStats] = useState<CallStats | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [calling, setCalling] = useState<string | null>(null); // customerId being called

  const fetchCustomers = useCallback(async () => {
    try {
      const res = await api.get('/customers', { params: { search: search || undefined } });
      if (res.data.success) setCustomers(res.data.data.customers);
    } catch (err) {
      console.error('Fetch customers failed:', err);
    }
  }, [search]);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await api.get('/calls/history');
      if (res.data.success) setCallHistory(res.data.data.calls);
    } catch (err) {
      console.error('Fetch history failed:', err);
    }
  }, []);

  const fetchStats = useCallback(async () => {
    try {
      const res = await api.get('/calls/stats');
      if (res.data.success) setStats(res.data.data);
    } catch (err) {
      console.error('Fetch stats failed:', err);
    }
  }, []);

  useEffect(() => {
    Promise.all([fetchCustomers(), fetchHistory(), fetchStats()]).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (search !== undefined) {
      const timer = setTimeout(fetchCustomers, 300);
      return () => clearTimeout(timer);
    }
  }, [search, fetchCustomers]);

  // Refresh history when a call ends
  useEffect(() => {
    if (!activeCall) {
      fetchHistory();
      fetchStats();
    }
  }, [activeCall, fetchHistory, fetchStats]);

  const handleCall = async (customer: Customer) => {
    if (!mobileOnline) return;
    if (activeCall) return;

    setCalling(customer._id);
    try {
      const res = await api.post('/calls/start', {
        customerId: customer._id,
        customerPhone: customer.phone
      });

      if (res.data.success) {
        onCallInitiated({
          callId: res.data.data.callId,
          customerId: customer._id,
          customerName: customer.name,
          customerPhone: customer.phone,
          status: 'INITIATED' as CallStatus,
          initiatedAt: res.data.data.initiatedAt,
          connectedAt: null,
          durationSeconds: 0
        });
      }
    } catch (err: any) {
      const msg = err.response?.data?.error?.message || 'Call failed';
      alert(msg);
    } finally {
      setCalling(null);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'COMPLETED': return '#22c55e';
      case 'CONNECTED': return '#22c55e';
      case 'RINGING': return '#3b82f6';
      case 'CALLING': case 'INITIATED': return '#f59e0b';
      case 'FAILED': case 'REJECTED': case 'BUSY': return '#ef4444';
      case 'MISSED': case 'NO_ANSWER': return '#f97316';
      default: return '#64748b';
    }
  };

  const getCustomerStatusColor = (status: string) => {
    switch (status) {
      case 'customer': return { bg: 'rgba(34,197,94,0.12)', text: '#22c55e' };
      case 'prospect': return { bg: 'rgba(59,130,246,0.12)', text: '#3b82f6' };
      case 'lead': return { bg: 'rgba(245,158,11,0.12)', text: '#f59e0b' };
      case 'churned': return { bg: 'rgba(239,68,68,0.12)', text: '#ef4444' };
      default: return { bg: 'rgba(100,116,139,0.12)', text: '#64748b' };
    }
  };

  const formatTime = (dateStr: string) => {
    return new Date(dateStr).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  };

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  return (
    <div className="h-screen flex" style={{ background: '#0a0a0f' }}>
      {/* ── Sidebar ── */}
      <aside className="w-64 flex flex-col border-r" style={{ background: '#0d1117', borderColor: '#1e293b' }}>
        {/* Brand */}
        <div className="px-5 py-5 border-b" style={{ borderColor: '#1e293b' }}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center text-lg"
              style={{ background: 'linear-gradient(135deg, #6366f1, #a855f7)' }}>
              📞
            </div>
            <div>
              <h1 className="text-sm font-bold" style={{ color: '#e2e8f0' }}>CRM Dialer</h1>
              <p className="text-[10px] font-medium" style={{ color: '#64748b' }}>Click-to-Call</p>
            </div>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-4 space-y-1">
          <button
            onClick={() => setTab('customers')}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer"
            style={{
              background: tab === 'customers' ? 'rgba(99,102,241,0.12)' : 'transparent',
              color: tab === 'customers' ? '#a78bfa' : '#94a3b8'
            }}
          >
            <Users size={18} />
            Customers
          </button>
          <button
            onClick={() => { setTab('history'); fetchHistory(); }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer"
            style={{
              background: tab === 'history' ? 'rgba(99,102,241,0.12)' : 'transparent',
              color: tab === 'history' ? '#a78bfa' : '#94a3b8'
            }}
          >
            <History size={18} />
            Call History
          </button>
        </nav>

        {/* Mobile Status */}
        <div className="px-4 py-3 mx-3 mb-3 rounded-xl" style={{
          background: mobileOnline ? 'rgba(34,197,94,0.08)' : 'rgba(239,68,68,0.08)',
          border: `1px solid ${mobileOnline ? 'rgba(34,197,94,0.2)' : 'rgba(239,68,68,0.2)'}`
        }}>
          <div className="flex items-center gap-2">
            <Smartphone size={16} style={{ color: mobileOnline ? '#22c55e' : '#ef4444' }} />
            <span className="text-xs font-semibold" style={{ color: mobileOnline ? '#22c55e' : '#ef4444' }}>
              Mobile {mobileOnline ? 'Online' : 'Offline'}
            </span>
            <div
              className="w-2 h-2 rounded-full ml-auto"
              style={{
                background: mobileOnline ? '#22c55e' : '#ef4444',
                animation: mobileOnline ? 'pulse-dot 2s infinite' : 'none'
              }}
            />
          </div>
          {!mobileOnline && (
            <p className="text-[10px] mt-1.5" style={{ color: '#94a3b8' }}>
              Open <a href="http://localhost:4000/mobile" target="_blank" className="underline" style={{ color: '#6366f1' }}>Mobile Simulator</a> to connect
            </p>
          )}
        </div>

        {/* User */}
        <div className="px-4 py-4 border-t flex items-center justify-between" style={{ borderColor: '#1e293b' }}>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold"
              style={{ background: 'linear-gradient(135deg, #6366f1, #a855f7)', color: 'white' }}>
              {employee.name.charAt(0)}
            </div>
            <div>
              <p className="text-xs font-semibold" style={{ color: '#e2e8f0' }}>{employee.name}</p>
              <p className="text-[10px]" style={{ color: '#64748b' }}>{employee.role.replace('_', ' ')}</p>
            </div>
          </div>
          <button onClick={onLogout} className="p-1.5 rounded-lg transition-all cursor-pointer hover:bg-white/5"
            style={{ color: '#64748b' }}>
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      {/* ── Main Content ── */}
      <main className="flex-1 flex flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="px-6 py-4 border-b flex items-center justify-between" style={{ borderColor: '#1e293b', background: '#0d1117' }}>
          <div>
            <h2 className="text-xl font-bold" style={{ color: '#e2e8f0' }}>
              {tab === 'customers' ? 'Customers' : 'Call History'}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: '#64748b' }}>
              {tab === 'customers' ? 'Select a customer to initiate a call' : 'View past call records'}
            </p>
          </div>
          {tab === 'customers' && (
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: '#64748b' }} />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search customers..."
                className="pl-10 pr-4 py-2 rounded-xl text-sm outline-none w-64 transition-all"
                style={{
                  background: 'rgba(30,41,59,0.6)',
                  border: '1px solid #334155',
                  color: '#e2e8f0'
                }}
                onFocus={e => (e.target.style.borderColor = '#6366f1')}
                onBlur={e => (e.target.style.borderColor = '#334155')}
              />
            </div>
          )}
        </header>

        {/* Stats Bar */}
        {stats && (
          <div className="grid grid-cols-4 gap-4 px-6 py-4 border-b" style={{ borderColor: '#1e293b' }}>
            <StatCard icon={<PhoneCall size={18} />} label="Today" value={stats.todayCalls} color="#6366f1" />
            <StatCard icon={<BarChart3 size={18} />} label="Total Calls" value={stats.totalCalls} color="#a855f7" />
            <StatCard icon={<CheckCircle2 size={18} />} label="Completed" value={stats.completedCalls} color="#22c55e" />
            <StatCard icon={<Timer size={18} />} label="Avg Duration" value={`${Math.round(stats.avgDurationSeconds / 60)}m`} color="#f59e0b" />
          </div>
        )}

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map(i => (
                <div key={i} className="skeleton h-20 rounded-xl" />
              ))}
            </div>
          ) : tab === 'customers' ? (
            /* ── Customer List ── */
            <div className="grid gap-3">
              {customers.length === 0 ? (
                <div className="text-center py-16" style={{ color: '#64748b' }}>
                  <Users size={48} className="mx-auto mb-3 opacity-30" />
                  <p className="text-sm">No customers found</p>
                </div>
              ) : customers.map(cust => (
                <div
                  key={cust._id}
                  className="glass rounded-xl p-4 flex items-center gap-4 transition-all hover:-translate-y-0.5 animate-fade-in"
                  style={{ cursor: 'default' }}
                >
                  {/* Avatar */}
                  <div className="w-11 h-11 rounded-xl flex items-center justify-center text-sm font-bold shrink-0"
                    style={{ background: 'linear-gradient(135deg, #6366f1, #a855f7)', color: 'white' }}>
                    {cust.name.charAt(0)}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold truncate" style={{ color: '#e2e8f0' }}>{cust.name}</h3>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                        style={{ background: getCustomerStatusColor(cust.status).bg, color: getCustomerStatusColor(cust.status).text }}>
                        {cust.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 mt-1">
                      <span className="text-xs" style={{ color: '#94a3b8' }}>{cust.phone}</span>
                      {cust.company && (
                        <>
                          <span className="text-xs" style={{ color: '#334155' }}>•</span>
                          <span className="text-xs truncate" style={{ color: '#64748b' }}>{cust.company}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Tags */}
                  <div className="hidden lg:flex gap-1.5 shrink-0">
                    {cust.tags?.slice(0, 2).map(tag => (
                      <span key={tag} className="text-[10px] px-2 py-0.5 rounded-full"
                        style={{ background: 'rgba(99,102,241,0.1)', color: '#818cf8' }}>
                        {tag}
                      </span>
                    ))}
                  </div>

                  {/* Call Count */}
                  <div className="text-center shrink-0 hidden md:block" style={{ minWidth: '60px' }}>
                    <p className="text-lg font-bold" style={{ color: '#e2e8f0' }}>{cust.totalCalls}</p>
                    <p className="text-[10px]" style={{ color: '#64748b' }}>calls</p>
                  </div>

                  {/* Call Button */}
                  <button
                    onClick={() => handleCall(cust)}
                    disabled={!mobileOnline || !!activeCall || calling === cust._id}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold transition-all shrink-0 cursor-pointer disabled:cursor-not-allowed"
                    style={{
                      background: (!mobileOnline || !!activeCall)
                        ? 'rgba(75,85,99,0.3)'
                        : 'linear-gradient(135deg, #22c55e, #16a34a)',
                      color: (!mobileOnline || !!activeCall) ? '#6b7280' : 'white',
                      boxShadow: (!mobileOnline || !!activeCall) ? 'none' : '0 4px 16px rgba(34,197,94,0.25)',
                      opacity: calling === cust._id ? 0.7 : 1
                    }}
                  >
                    {calling === cust._id ? (
                      <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                    ) : (
                      <Phone size={14} />
                    )}
                    CALL
                  </button>
                </div>
              ))}
            </div>
          ) : (
            /* ── Call History ── */
            <div className="space-y-2">
              {callHistory.length === 0 ? (
                <div className="text-center py-16" style={{ color: '#64748b' }}>
                  <History size={48} className="mx-auto mb-3 opacity-30" />
                  <p className="text-sm">No call history yet</p>
                  <p className="text-xs mt-1">Make your first call from the Customers tab</p>
                </div>
              ) : callHistory.map(call => (
                <div key={call._id} className="glass rounded-xl p-4 flex items-center gap-4 animate-fade-in">
                  {/* Status icon */}
                  <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
                    style={{ background: `${getStatusColor(call.status)}15` }}>
                    {call.status === 'COMPLETED' ? (
                      <CheckCircle2 size={20} style={{ color: getStatusColor(call.status) }} />
                    ) : (
                      <XCircle size={20} style={{ color: getStatusColor(call.status) }} />
                    )}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold" style={{ color: '#e2e8f0' }}>
                        {call.customer?.name || 'Unknown'}
                      </h3>
                      <ChevronRight size={12} style={{ color: '#334155' }} />
                      <span className="text-xs" style={{ color: '#94a3b8' }}>{call.customerPhone}</span>
                    </div>
                    <div className="flex items-center gap-3 mt-1">
                      <span className="text-xs" style={{ color: '#64748b' }}>
                        {formatDate(call.createdAt)} at {formatTime(call.createdAt)}
                      </span>
                    </div>
                  </div>

                  {/* Duration */}
                  <div className="text-center shrink-0" style={{ minWidth: '70px' }}>
                    <div className="flex items-center gap-1 justify-center">
                      <Clock size={12} style={{ color: '#64748b' }} />
                      <span className="text-sm font-semibold" style={{ color: '#e2e8f0' }}>
                        {call.durationFormatted || '0s'}
                      </span>
                    </div>
                  </div>

                  {/* Status Badge */}
                  <span className="text-[10px] font-bold px-3 py-1 rounded-full shrink-0"
                    style={{ background: `${getStatusColor(call.status)}15`, color: getStatusColor(call.status) }}>
                    {call.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* ── Active Call Overlay ── */}
      {activeCall && (
        <ActiveCallBar call={activeCall} onCancel={onCallCancelled} />
      )}
    </div>
  );
}

// ── Stat Card ──
function StatCard({ icon, label, value, color }: { icon: React.ReactNode; label: string; value: string | number; color: string }) {
  return (
    <div className="glass rounded-xl px-4 py-3 flex items-center gap-3">
      <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
        style={{ background: `${color}15`, color }}>
        {icon}
      </div>
      <div>
        <p className="text-lg font-bold" style={{ color: '#e2e8f0' }}>{value}</p>
        <p className="text-[10px] font-medium" style={{ color: '#64748b' }}>{label}</p>
      </div>
    </div>
  );
}

// ── Active Call Bar ──
function ActiveCallBar({ call, onCancel }: { call: ActiveCall; onCancel: () => void }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (call.status !== 'CONNECTED') return;
    const start = call.connectedAt ? new Date(call.connectedAt).getTime() : Date.now();
    const interval = setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [call.status, call.connectedAt]);

  const mins = Math.floor(elapsed / 60).toString().padStart(2, '0');
  const secs = (elapsed % 60).toString().padStart(2, '0');

  const statusColors: Record<string, string> = {
    INITIATED: '#f59e0b',
    CALLING: '#f59e0b',
    RINGING: '#3b82f6',
    CONNECTED: '#22c55e'
  };
  const color = statusColors[call.status] || '#64748b';

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 animate-fade-in">
      <div className="flex items-center gap-4 px-6 py-3 rounded-2xl"
        style={{
          background: 'rgba(13,17,23,0.95)',
          backdropFilter: 'blur(16px)',
          border: `1px solid ${color}40`,
          boxShadow: `0 8px 32px rgba(0,0,0,0.5), 0 0 24px ${color}20`
        }}>
        <div className="w-2 h-2 rounded-full animate-pulse-dot" style={{ background: color }} />
        <div className="flex items-center gap-3">
          <Phone size={16} style={{ color }} />
          <div>
            <p className="text-sm font-semibold" style={{ color: '#e2e8f0' }}>{call.customerName}</p>
            <p className="text-[10px]" style={{ color: '#94a3b8' }}>{call.customerPhone}</p>
          </div>
        </div>
        <span className="text-xs font-bold px-2.5 py-1 rounded-full" style={{ background: `${color}15`, color }}>
          {call.status}
        </span>
        {call.status === 'CONNECTED' && (
          <span className="text-sm font-mono font-semibold" style={{ color }}>{mins}:{secs}</span>
        )}
        {['INITIATED', 'CALLING'].includes(call.status) && (
          <button onClick={onCancel}
            className="p-1.5 rounded-lg cursor-pointer transition-all hover:bg-red-500/10"
            style={{ color: '#ef4444' }}>
            <X size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
