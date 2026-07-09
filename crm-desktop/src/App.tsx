import { useState, useEffect } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import LoginPage from './components/LoginPage';
import Dashboard from './components/Dashboard';
import { connectSocket, disconnectSocket, getSocket } from './services/socket';
import type { Employee, ActiveCall, CallStatus } from './types';

export default function App() {
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [mobileOnline, setMobileOnline] = useState(false);
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);

  // Restore session
  useEffect(() => {
    const savedToken = localStorage.getItem('crm_token');
    const savedEmp = localStorage.getItem('crm_employee');
    if (savedToken && savedEmp) {
      setToken(savedToken);
      setEmployee(JSON.parse(savedEmp));
    }
  }, []);

  // Connect socket when logged in
  useEffect(() => {
    if (!token) return;

    const socket = connectSocket(token);

    socket.on('employee:online', ({ employeeName }) => {
      setMobileOnline(true);
      toast.success(`📱 Mobile connected: ${employeeName}`, { duration: 3000 });
    });

    socket.on('employee:offline', ({ employeeName }) => {
      setMobileOnline(false);
      toast.error(`📱 Mobile disconnected: ${employeeName}`, { duration: 3000 });
    });

    socket.on('employee:mobile_status', ({ connected }) => {
      setMobileOnline(connected);
    });

    // Call state events
    socket.on('call:accepted', (data: { callId: string }) => {
      setActiveCall(prev => prev ? { ...prev, status: 'CALLING' as CallStatus } : prev);
      toast('📞 Call accepted — dialing...', { icon: '📱' });
    });

    socket.on('call:rejected', () => {
      setActiveCall(null);
      toast.error('❌ Call rejected by mobile');
    });

    socket.on('call:state_change', (data: { callId: string; state: CallStatus; timestamp: string }) => {
      setActiveCall(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          status: data.state,
          connectedAt: data.state === 'CONNECTED' ? data.timestamp : prev.connectedAt
        };
      });
      if (data.state === 'RINGING') toast('📞 Customer phone ringing...', { icon: '🔔' });
      if (data.state === 'CONNECTED') toast.success('✅ Call connected!');
    });

    socket.on('call:ended', (data: { callId: string; durationSeconds: number; status: string }) => {
      const mins = Math.floor(data.durationSeconds / 60);
      const secs = data.durationSeconds % 60;
      const formatted = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
      toast.success(`📞 Call ended — ${formatted}`, { duration: 5000 });
      setActiveCall(null);
    });

    socket.on('call:hold', () => toast('⏸ Call on hold', { icon: '⏸️' }));
    socket.on('call:resume', () => toast('▶ Call resumed', { icon: '▶️' }));
    socket.on('call:mute', (data: { muted: boolean }) =>
      toast(data.muted ? '🔇 Muted' : '🔊 Unmuted', { icon: data.muted ? '🔇' : '🔊' })
    );

    return () => {
      disconnectSocket();
    };
  }, [token]);

  const handleLogin = (loginToken: string, emp: Employee) => {
    setToken(loginToken);
    setEmployee(emp);
    localStorage.setItem('crm_token', loginToken);
    localStorage.setItem('crm_employee', JSON.stringify(emp));
  };

  const handleLogout = () => {
    setToken(null);
    setEmployee(null);
    setActiveCall(null);
    localStorage.removeItem('crm_token');
    localStorage.removeItem('crm_employee');
    disconnectSocket();
  };

  const handleCallInitiated = (call: ActiveCall) => {
    setActiveCall(call);
  };

  const handleCallCancelled = () => {
    if (activeCall) {
      const socket = getSocket();
      if (socket) {
        socket.emit('call:cancelled', { callId: activeCall.callId });
      }
    }
    setActiveCall(null);
  };

  return (
    <>
      <Toaster
        position="top-right"
        toastOptions={{
          style: {
            background: '#1e293b',
            color: '#e2e8f0',
            border: '1px solid #334155',
            borderRadius: '12px',
            fontSize: '13px',
            fontFamily: 'Inter, sans-serif'
          }
        }}
      />
      {!token ? (
        <LoginPage onLogin={handleLogin} />
      ) : (
        <Dashboard
          employee={employee!}
          mobileOnline={mobileOnline}
          activeCall={activeCall}
          onCallInitiated={handleCallInitiated}
          onCallCancelled={handleCallCancelled}
          onLogout={handleLogout}
        />
      )}
    </>
  );
}
