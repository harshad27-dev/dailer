import { useState } from 'react';
import { LogIn, Eye, EyeOff } from 'lucide-react';
import api from '../services/api';
import type { Employee, LoginResponse } from '../types';

interface Props {
  onLogin: (token: string, employee: Employee) => void;
}

export default function LoginPage({ onLogin }: Props) {
  const [email, setEmail] = useState('harshad@crm.com');
  const [password, setPassword] = useState('password123');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await api.post<LoginResponse>('/auth/login', { email, password });
      if (res.data.success) {
        onLogin(res.data.data.token, res.data.data.employee);
      }
    } catch (err: any) {
      setError(err.response?.data?.error?.message || 'Login failed. Is the backend running?');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4"
      style={{ background: 'linear-gradient(135deg, #0a0a0f 0%, #1a1a2e 40%, #0f172a 100%)' }}>

      {/* Decorative orbs */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[20%] left-[15%] w-72 h-72 rounded-full opacity-20"
          style={{ background: 'radial-gradient(circle, #6366f1, transparent 70%)' }} />
        <div className="absolute bottom-[20%] right-[15%] w-96 h-96 rounded-full opacity-15"
          style={{ background: 'radial-gradient(circle, #a855f7, transparent 70%)' }} />
      </div>

      <div className="relative z-10 w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <div className="mx-auto w-16 h-16 rounded-2xl flex items-center justify-center text-3xl mb-4"
            style={{
              background: 'linear-gradient(135deg, #6366f1, #a855f7)',
              boxShadow: '0 8px 32px rgba(99,102,241,0.3)'
            }}>
            📞
          </div>
          <h1 className="text-3xl font-bold"
            style={{ background: 'linear-gradient(135deg, #e2e8f0, #a78bfa)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
            CRM Dialer
          </h1>
          <p className="text-sm mt-2" style={{ color: '#64748b' }}>
            Click-to-Call Management System
          </p>
        </div>

        {/* Card */}
        <div className="glass rounded-2xl p-8 glow-primary">
          <h2 className="text-lg font-semibold mb-6 text-center" style={{ color: '#e2e8f0' }}>
            Sign in to your account
          </h2>

          <form onSubmit={handleSubmit}>
            <div className="mb-5">
              <label className="block text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: '#94a3b8' }}>
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                className="w-full px-4 py-3 rounded-xl text-sm outline-none transition-all"
                style={{
                  background: 'rgba(30,41,59,0.8)',
                  border: '1px solid #334155',
                  color: '#e2e8f0'
                }}
                onFocus={e => (e.target.style.borderColor = '#6366f1')}
                onBlur={e => (e.target.style.borderColor = '#334155')}
                placeholder="you@company.com"
                required
              />
            </div>

            <div className="mb-6">
              <label className="block text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: '#94a3b8' }}>
                Password
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full px-4 py-3 pr-12 rounded-xl text-sm outline-none transition-all"
                  style={{
                    background: 'rgba(30,41,59,0.8)',
                    border: '1px solid #334155',
                    color: '#e2e8f0'
                  }}
                  onFocus={e => (e.target.style.borderColor = '#6366f1')}
                  onBlur={e => (e.target.style.borderColor = '#334155')}
                  placeholder="••••••••"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1"
                  style={{ color: '#64748b' }}
                >
                  {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {error && (
              <div className="mb-4 text-center text-sm px-3 py-2 rounded-lg"
                style={{ background: 'rgba(239,68,68,0.1)', color: '#f87171', border: '1px solid rgba(239,68,68,0.2)' }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 transition-all cursor-pointer hover:-translate-y-0.5"
              style={{
                background: loading ? '#4b5563' : 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                boxShadow: loading ? 'none' : '0 8px 24px rgba(99,102,241,0.3)'
              }}
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  <LogIn size={18} />
                  Sign In
                </>
              )}
            </button>
          </form>

          <div className="mt-6 text-center text-xs" style={{ color: '#475569' }}>
            Trial credentials pre-filled • Backend must be running on :4000
          </div>
        </div>
      </div>
    </div>
  );
}
