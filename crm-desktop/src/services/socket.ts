import { io, Socket } from 'socket.io-client';

let socket: Socket | null = null;

export function connectSocket(token: string): Socket {
  if (socket?.connected) return socket;

  socket = io('/', {
    auth: { token, deviceType: 'crm' },
    transports: ['websocket', 'polling']
  });

  socket.on('connect', () => {
    console.log('🔌 CRM Socket connected');
  });

  socket.on('disconnect', () => {
    console.log('❌ CRM Socket disconnected');
  });

  socket.on('connect_error', (err) => {
    console.error('Socket error:', err.message);
  });

  return socket;
}

export function getSocket(): Socket | null {
  return socket;
}

export function disconnectSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
