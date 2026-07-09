import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { Platform, PermissionsAndroid } from 'react-native';
import { io, Socket } from 'socket.io-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiService, EmployeeInfo } from '../services/api';
import {
  placeGsmCall,
  telecomEventEmitter,
  CallStateEvent,
  clearActiveCallId,
  startCallRecording,
  stopCallRecording,
  requestDefaultDialer,
} from '../telecom/TelecomBridge';

export type CallStatus =
  | 'IDLE'
  | 'INITIATED'
  | 'CALLING'
  | 'RINGING'
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'REJECTED'
  | 'FAILED'
  | 'COMPLETED';

export interface ActiveCallDetails {
  callId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  initiatedAt: Date;
  connectedAt?: Date;
  endedAt?: Date;
}

interface SocketContextType {
  socket: Socket | null;
  isConnected: boolean;
  isLoggedIn: boolean;
  employee: EmployeeInfo | null;
  activeCall: ActiveCallDetails | null;
  callState: CallStatus;
  duration: number;
  isMuted: boolean;
  isOnHold: boolean;
  isSpeaker: boolean;
  isSimulatorMode: boolean;
  serverUrl: string;
  connectionError: string | null;

  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  updateServerUrl: (url: string) => Promise<void>;
  toggleSimulatorMode: () => void;

  acceptCall: () => Promise<void>;
  rejectCall: () => void;
  endCall: (notes?: string, disposition?: string) => Promise<void>;

  toggleMute: () => void;
  toggleHold: () => void;
  toggleSpeaker: () => void;
}

const SocketContext = createContext<SocketContextType | undefined>(undefined);

export const SocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [employee, setEmployee] = useState<EmployeeInfo | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallDetails | null>(null);
  const [callState, setCallState] = useState<CallStatus>('IDLE');
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isOnHold, setIsOnHold] = useState(false);
  const [isSpeaker, setIsSpeaker] = useState(false);
  const [isSimulatorMode, setIsSimulatorMode] = useState(false); // Default to GSM native calling
  const [serverUrl, setServerUrl] = useState('');
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const durationTimerRef = useRef<NodeJS.Timeout | null>(null);
  const mockTimerRef = useRef<NodeJS.Timeout | null>(null);
  const fallbackTimerRef = useRef<NodeJS.Timeout | null>(null);
  const callStateRef = useRef<CallStatus>('IDLE');

  // Keep callStateRef updated to avoid closure stale state in async callbacks
  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  // Initialize URL and Employee session on startup
  useEffect(() => {
    const initializeSession = async () => {
      const url = await ApiService.getServerUrl();
      setServerUrl(url);

      const storedEmployee = await ApiService.getStoredEmployee();
      const token = await ApiService.getToken();

      if (storedEmployee && token) {
        setEmployee(storedEmployee);
        setIsLoggedIn(true);
        connectSocket(url, token);
      }
    };
    initializeSession();
  }, []);

  // Sync serverUrl configuration
  const updateServerUrl = async (url: string) => {
    await ApiService.setServerUrl(url);
    setServerUrl(url);
    if (isLoggedIn) {
      logout();
    }
  };

  // Socket Connection setup
  const connectSocket = (url: string, token: string) => {
    if (socket) {
      socket.disconnect();
    }

    console.log(`🔌 Attempting socket connection to: ${url}`);
    const newSocket = io(url, {
      auth: {
        token,
        deviceType: 'mobile',
      },
      transports: ['websocket'],
      autoConnect: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 2000,
    });

    newSocket.on('connect', () => {
      console.log('🔌 Socket.IO connected successfully');
      setIsConnected(true);
      setConnectionError(null);
    });

    newSocket.on('disconnect', (reason) => {
      console.log('🔌 Socket.IO disconnected:', reason);
      setIsConnected(false);
    });

    newSocket.on('connect_error', (error) => {
      console.error('🔌 Socket connection error:', error.message);
      setIsConnected(false);
      setConnectionError(error.message || 'Connection failed');
    });

    // Inbound: Listen for Click-to-Call events
    newSocket.on('call:new', (data: { callId: string; customerId: string; customerName: string; customerPhone: string }) => {
      console.log('📞 Received call:new event:', data);

      // If already in a call, ignore or report busy
      if (activeCall) {
        newSocket.emit('call:rejected', { callId: data.callId, reason: 'BUSY' });
        return;
      }

      setActiveCall({
        callId: data.callId,
        customerId: data.customerId,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        initiatedAt: new Date(),
      });
      setCallState('INITIATED');
      setIsMuted(false);
      setIsOnHold(false);
      setIsSpeaker(false);
      setDuration(0);
    });

    // Inbound: CRM cancelled the call
    newSocket.on('call:cancelled', (data: { callId: string }) => {
      console.log('🚫 Call cancelled by CRM:', data.callId);
      if (activeCall?.callId === data.callId) {
        cleanupCallSession('DISCONNECTED');
      }
    });

    setSocket(newSocket);
  };

  // Auth: Login action
  const login = async (email: string, password: string) => {
    try {
      const data = await ApiService.login(email, password);
      setEmployee(data.employee);
      setIsLoggedIn(true);
      connectSocket(serverUrl, data.token);
    } catch (error: any) {
      console.error('Login action error:', error);
      throw error;
    }
  };

  // Auth: Logout action
  const logout = async () => {
    try {
      if (socket) {
        socket.disconnect();
        setSocket(null);
      }
      await ApiService.logout();
      setIsLoggedIn(false);
      setEmployee(null);
      setIsConnected(false);
      setConnectionError(null);
      cleanupCallSession('IDLE');
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  // Switch Simulator Mode
  const toggleSimulatorMode = () => {
    setIsSimulatorMode(!isSimulatorMode);
    console.log(`Simulator Mode toggled to: ${!isSimulatorMode}`);
  };

  // Call duration counter helper
  const startDurationTimer = () => {
    if (durationTimerRef.current) clearInterval(durationTimerRef.current);
    setDuration(0);
    durationTimerRef.current = setInterval(() => {
      setDuration((prev) => prev + 1);
    }, 1000);
  };

  const stopDurationTimer = () => {
    if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
  };

  // Connected fallback timer in case InCallService doesn't bind (user didn't set Default Dialer role)
  const startConnectedFallback = (callId: string) => {
    if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
    fallbackTimerRef.current = setTimeout(async () => {
      // Check the up-to-date ref state
      if (callStateRef.current === 'CALLING') {
        console.log('📡 Connected Fallback: Forcing status to CONNECTED (no native CALL_ACTIVE received)');
        setCallState('CONNECTED');
        setActiveCall((prev) => (prev ? { ...prev, connectedAt: new Date() } : null));
        socket?.emit('call:state_change', { callId, state: 'CONNECTED' });
        await ApiService.updateCallState(callId, 'CONNECTED');
        startDurationTimer();

        // Start recording
        setTimeout(async () => {
          try {
            console.log('🎙️ Connected Fallback: Starting call recording...');
            await startCallRecording(callId);
            console.log('🎙️ Connected Fallback: Recording started successfully');
          } catch (recErr) {
            console.warn('🎙️ Connected Fallback: Recording start failed:', recErr);
          }
        }, 2000);
      }
    }, 8000); // 8 seconds fallback dialing time
  };

  // Cleanup active call
  const cleanupCallSession = (nextState: CallStatus = 'IDLE') => {
    stopDurationTimer();
    if (mockTimerRef.current) {
      clearTimeout(mockTimerRef.current);
      mockTimerRef.current = null;
    }
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    clearActiveCallId();
    setCallState(nextState);
    setActiveCall(null);
  };

  // Action: Accept Call Request
  const acceptCall = async () => {
    if (!activeCall || !socket) return;

    try {
      socket.emit('call:accepted', { callId: activeCall.callId });
      setCallState('CALLING');

      // Update DB state
      await ApiService.updateCallState(activeCall.callId, 'CALLING');

      if (isSimulatorMode) {
        // Simulate phone transitions
        mockTimerRef.current = setTimeout(async () => {
          // Transit to RINGING
          setCallState('RINGING');
          socket.emit('call:state_change', { callId: activeCall.callId, state: 'RINGING' });
          await ApiService.updateCallState(activeCall.callId, 'RINGING');

          mockTimerRef.current = setTimeout(async () => {
            // Transit to CONNECTED
            setCallState('CONNECTED');
            setActiveCall(prev => prev ? { ...prev, connectedAt: new Date() } : null);
            socket.emit('call:state_change', { callId: activeCall.callId, state: 'CONNECTED' });
            await ApiService.updateCallState(activeCall.callId, 'CONNECTED');
            startDurationTimer();
          }, 3000); // 3s ringing
        }, 2000); // 2s calling
      } else {
        // Request runtime permissions on Android
        if (Platform.OS === 'android') {
          console.log('📡 Requesting Android permissions at call acceptance...');
          const granted = await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.CALL_PHONE,
            PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
            PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          ]);

          const allGranted =
            granted['android.permission.CALL_PHONE'] === PermissionsAndroid.RESULTS.GRANTED &&
            granted['android.permission.READ_PHONE_STATE'] === PermissionsAndroid.RESULTS.GRANTED &&
            granted['android.permission.READ_CALL_LOG'] === PermissionsAndroid.RESULTS.GRANTED &&
            granted['android.permission.RECORD_AUDIO'] === PermissionsAndroid.RESULTS.GRANTED;

          if (!allGranted) {
            throw new Error('Required phone and audio permissions were not granted.');
          }
        }

        // Place physical GSM call via Kotlin Native Module
        console.log(`📱 Triggering Native GSM Dialing for: ${activeCall.customerPhone}`);
        await placeGsmCall(activeCall.customerPhone, activeCall.callId);
        setCallState('CALLING');
        // Start connected fallback timer to ensure call starts recording even without Default Dialer
        startConnectedFallback(activeCall.callId);
      }
    } catch (error: any) {
      console.error('Accept call failed:', error);
      socket.emit('call:failed', { callId: activeCall.callId, error: error.message });
      cleanupCallSession('FAILED');
    }
  };

  // Action: Decline Call Request
  const rejectCall = () => {
    if (!activeCall || !socket) return;
    socket.emit('call:rejected', { callId: activeCall.callId });
    cleanupCallSession('REJECTED');
  };

  // Action: End Call
  const endCall = async (notes?: string, disposition?: string) => {
    if (!activeCall || !socket) return;

    stopDurationTimer();
    const finalDuration = duration;
    const endedAt = new Date();

    // Emit event to socket
    socket.emit('call:ended', {
      callId: activeCall.callId,
      status: 'COMPLETED',
      durationSeconds: finalDuration,
      endedAt,
    });

    try {
      // Sync Call Log with database
      await ApiService.endCall({
        callId: activeCall.callId,
        status: 'COMPLETED',
        endedAt,
        durationSeconds: finalDuration,
        callNotes: notes,
        disposition,
        deviceInfo: {
          brand: Platform.OS === 'android' ? 'Android' : 'iOS',
          model: Platform.Version.toString(),
          androidVersion: Platform.Version.toString(),
        },
      });
    } catch (e) {
      console.error('Failed to report call completion via REST:', e);
    }

    cleanupCallSession('IDLE');
  };

  // Telephony Controls Sockets Sync
  const toggleMute = () => {
    if (!activeCall || !socket) return;
    const nextVal = !isMuted;
    setIsMuted(nextVal);
    socket.emit(nextVal ? 'call:mute' : 'call:resume', { callId: activeCall.callId });
  };

  const toggleHold = () => {
    if (!activeCall || !socket) return;
    const nextVal = !isOnHold;
    setIsOnHold(nextVal);
    socket.emit(nextVal ? 'call:hold' : 'call:resume', { callId: activeCall.callId });
    if (nextVal) {
      stopDurationTimer();
    } else {
      // Resume timer
      durationTimerRef.current = setInterval(() => {
        setDuration((prev) => prev + 1);
      }, 1000);
    }
  };

  const toggleSpeaker = () => {
    setIsSpeaker(!isSpeaker);
  };

  // Listen to native Broadcast events when in GSM Native Mode
  useEffect(() => {
    if (isSimulatorMode || !telecomEventEmitter) return;

    console.log('📡 Subscribing to Kotlin Native Telecom Events');
    const subscription = telecomEventEmitter.addListener(
      'onCallStateChanged',
      async (event: CallStateEvent) => {
        console.log('📡 Kotlin Broadcast Event received:', event);

        // Ensure events relate to our active call
        if (!activeCall || activeCall.callId !== event.callId) {
          console.log('📡 State change ignored (unrecognized callId)');
          return;
        }

        switch (event.state) {
          case 'OFFHOOK':
            // PhoneStateReceiver fires OFFHOOK as soon as the employee PLACES the call.
            if (callState === 'INITIATED') {
              console.log('📡 OFFHOOK: Phone is dialing (not yet answered)');
              setCallState('CALLING');
              // Ensure fallback timer is running
              startConnectedFallback(activeCall.callId);
            }
            break;

          case 'CALL_ACTIVE':
            // CallService fires CALL_ACTIVE only when customer actually answered.
            // Clear fallback since we got a precise native answer event.
            if (fallbackTimerRef.current) {
              clearTimeout(fallbackTimerRef.current);
              fallbackTimerRef.current = null;
            }

            if (callState === 'CALLING' || callState === 'INITIATED') {
              console.log('📡 CALL_ACTIVE: Customer answered → CONNECTED');
              setCallState('CONNECTED');
              setActiveCall((prev) => (prev ? { ...prev, connectedAt: new Date() } : null));
              socket?.emit('call:state_change', { callId: activeCall.callId, state: 'CONNECTED' });
              await ApiService.updateCallState(activeCall.callId, 'CONNECTED');
              startDurationTimer();

              // ── Start recording 2s after customer answers.
              const callIdToRecord = activeCall.callId;
              setTimeout(async () => {
                try {
                  console.log('🎙️ Starting recording after customer answered...');
                  await startCallRecording(callIdToRecord);
                  console.log('🎙️ Recording started successfully');
                } catch (recErr) {
                  console.warn('🎙️ Post-connect recording failed:', recErr);
                }
              }, 2000);
            }
            break;

          case 'RINGING':
            setCallState('RINGING');
            socket?.emit('call:state_change', { callId: activeCall.callId, state: 'RINGING' });
            await ApiService.updateCallState(activeCall.callId, 'RINGING');
            break;
          case 'IDLE':
            // Call disconnected
            console.log('📡 Call disconnected -> IDLE');
            stopDurationTimer();
            const finalDuration = duration;
            const endedAt = new Date();

            socket?.emit('call:ended', {
              callId: activeCall.callId,
              status: 'COMPLETED',
              durationSeconds: finalDuration,
              endedAt,
            });

            try {
              await ApiService.endCall({
                callId: activeCall.callId,
                status: 'COMPLETED',
                endedAt,
                durationSeconds: finalDuration,
                deviceInfo: {
                  brand: 'Android GSM',
                  model: Platform.Version.toString(),
                },
              });
            } catch (err) {
              console.error('Failed to log native call completion:', err);
            }

            cleanupCallSession('IDLE');
            break;
        }
      }
    );

    return () => {
      console.log('📡 Unsubscribing from Kotlin Native Telecom Events');
      subscription.remove();
    };
  }, [isSimulatorMode, activeCall, callState, duration, socket]);

  return (
    <SocketContext.Provider
      value={{
        socket,
        isConnected,
        isLoggedIn,
        employee,
        activeCall,
        callState,
        duration,
        isMuted,
        isOnHold,
        isSpeaker,
        isSimulatorMode,
        serverUrl,
        connectionError,
        login,
        logout,
        updateServerUrl,
        toggleSimulatorMode,
        acceptCall,
        rejectCall,
        endCall,
        toggleMute,
        toggleHold,
        toggleSpeaker,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
};

export const useSocket = () => {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return context;
};
