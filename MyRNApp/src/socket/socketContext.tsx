import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { Platform, PermissionsAndroid, Alert } from 'react-native';
import { io, Socket } from 'socket.io-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiService, EmployeeInfo } from '../services/api';
import {
  placeGsmCall,
  telecomEventEmitter,
  CallStateEvent,
  clearActiveCallId,
  stopCallRecording,
  requestDefaultDialer,
  setNativeServerUrl,
  setNativeAuthToken,
  openCallRecordingSettings,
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
  // Wall-clock anchor for the connected call — duration is derived from this,
  // NOT from a ticking counter (JS timers get throttled while the app is
  // backgrounded during the GSM call, which produced the "0 seconds" bug).
  const connectedAtRef = useRef<number | null>(null);
  // Mirrors of state read inside the long-lived native listener so that effect
  // does NOT need them in its dependency array (avoids re-subscribing every tick).
  const activeCallRef = useRef<ActiveCallDetails | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const serverUrlRef = useRef<string>('');
  // Latest simulator-mode value, read inside the socket 'call:new' listener (registered
  // once at connect time) so auto-connect respects a mode toggled after login.
  const isSimulatorModeRef = useRef<boolean>(false);
  // Guards against duplicate IDLE events (multiple system sources fire IDLE) so
  // we only emit ONE call:ended per call instead of extra "0s" entries.
  const endedCallIdRef = useRef<string | null>(null);
  // Duration (s) of the most recently ended call — lets the "recording missing"
  // handler ignore unanswered/short calls (which Samsung wouldn't record anyway).
  const lastCallDurationRef = useRef<number>(0);
  // Show the "enable auto recording" popup at most once per app session so a run of
  // calls without recording doesn't nag the user repeatedly.
  const recordingPromptShownRef = useRef<boolean>(false);

  // Compute elapsed connected time from the wall clock (throttle-proof).
  const computeDuration = (): number => {
    if (!connectedAtRef.current) return 0;
    return Math.max(0, Math.round((Date.now() - connectedAtRef.current) / 1000));
  };

  // Keep refs in sync to avoid stale closures in async/native callbacks
  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);
  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);
  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);
  useEffect(() => {
    serverUrlRef.current = serverUrl;
    // Keep native in sync so it can upload recordings on call end without JS.
    setNativeServerUrl(serverUrl);
  }, [serverUrl]);
  useEffect(() => {
    isSimulatorModeRef.current = isSimulatorMode;
  }, [isSimulatorMode]);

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
    // Hand the token to native so a call-end recording upload (which JS doesn't
    // drive) can authenticate against the recording endpoint.
    setNativeAuthToken(token);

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

      // Fresh call — clear the "already ended" guard for the new callId.
      endedCallIdRef.current = null;
      const incoming: ActiveCallDetails = {
        callId: data.callId,
        customerId: data.customerId,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        initiatedAt: new Date(),
      };
      setActiveCall(incoming);
      setCallState('INITIATED');
      setIsMuted(false);
      setIsOnHold(false);
      setIsSpeaker(false);
      setDuration(0);

      // Auto-connect: no accept/decline step — place the call immediately. Pass the
      // call + socket explicitly so we don't depend on not-yet-committed React state.
      performConnect(incoming, newSocket);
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
      // Clear the token held natively so a stale token can't be used for uploads.
      setNativeAuthToken('');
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
    connectedAtRef.current = Date.now();
    setDuration(0);
    // Display timer derives elapsed from the wall clock each tick, so even if
    // the interval is throttled/delayed in the background the value stays correct.
    durationTimerRef.current = setInterval(() => {
      setDuration(computeDuration());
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
        socketRef.current?.emit('call:state_change', { callId, state: 'CONNECTED' });
        await ApiService.updateCallState(callId, 'CONNECTED');
        startDurationTimer();
        // NOTE: recording is started natively on OFFHOOK (see TelecomModule) — a JS
        // timer here would be frozen in the background and fire after the call ends.
      }
    }, 8000); // 8 seconds fallback dialing time
  };

  // Cleanup active call
  const cleanupCallSession = (nextState: CallStatus = 'IDLE') => {
    stopDurationTimer();
    connectedAtRef.current = null;
    // NOTE: endedCallIdRef is intentionally NOT cleared here. If it were, a native
    // IDLE arriving ~1.5s after a manual hang-up would no longer be deduped and would
    // emit a second call:ended. It's reset when the next call starts (call:new).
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
  // Connects a call immediately (no accept/decline gate). Takes the call + socket
  // explicitly so it can run straight from the 'call:new' listener, before React state
  // has committed. Reads simulator mode from a ref to avoid a stale-closure value.
  const performConnect = async (call: ActiveCallDetails, sock: Socket) => {
    try {
      sock.emit('call:accepted', { callId: call.callId });
      setCallState('CALLING');

      // Update DB state
      await ApiService.updateCallState(call.callId, 'CALLING');

      if (isSimulatorModeRef.current) {
        // Simulate phone transitions
        mockTimerRef.current = setTimeout(async () => {
          // Transit to RINGING
          setCallState('RINGING');
          sock.emit('call:state_change', { callId: call.callId, state: 'RINGING' });
          await ApiService.updateCallState(call.callId, 'RINGING');

          mockTimerRef.current = setTimeout(async () => {
            // Transit to CONNECTED
            setCallState('CONNECTED');
            setActiveCall(prev => prev ? { ...prev, connectedAt: new Date() } : null);
            sock.emit('call:state_change', { callId: call.callId, state: 'CONNECTED' });
            await ApiService.updateCallState(call.callId, 'CONNECTED');
            startDurationTimer();
          }, 3000); // 3s ringing
        }, 2000); // 2s calling
      } else {
        // Request runtime permissions on Android
        if (Platform.OS === 'android') {
          console.log('📡 Requesting Android permissions before dialing...');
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
        console.log(`📱 Triggering Native GSM Dialing for: ${call.customerPhone}`);
        await placeGsmCall(call.customerPhone, call.callId);
        setCallState('CALLING');
        // Start connected fallback timer to ensure call starts recording even without Default Dialer
        startConnectedFallback(call.callId);
      }
    } catch (error: any) {
      console.error('Connect call failed:', error);
      sock.emit('call:failed', { callId: call.callId, error: error.message });
      cleanupCallSession('FAILED');
    }
  };

  // Kept for API compatibility; calls now auto-connect, but this still works if invoked.
  const acceptCall = async () => {
    if (!activeCall || !socket) return;
    await performConnect(activeCall, socket);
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

    // Mark this call as ended so the native IDLE that follows the hang-up (it fires
    // ~1.5s later, once the GSM call actually disconnects) is deduped instead of
    // emitting a second call:ended.
    endedCallIdRef.current = activeCall.callId;

    stopDurationTimer();
    const finalDuration = computeDuration();
    const endedAt = new Date();

    // Stop + upload any in-progress recording before we tear down the session
    stopCallRecording(serverUrlRef.current).catch(() => {});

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
        setDuration(computeDuration());
      }, 1000);
    }
  };

  const toggleSpeaker = () => {
    setIsSpeaker(!isSpeaker);
  };

  // Listen to native Broadcast events when in GSM Native Mode.
  // NOTE: this listener reads live state via refs (activeCallRef/callStateRef/
  // socketRef/serverUrlRef) so the effect can subscribe ONCE and stay mounted.
  // Previously it depended on `duration`, so it tore down and re-subscribed every
  // second — which both read a stale duration and risked dropping the IDLE event.
  useEffect(() => {
    if (isSimulatorMode || !telecomEventEmitter) return;

    console.log('📡 Subscribing to Kotlin Native Telecom Events');
    const subscription = telecomEventEmitter.addListener(
      'onCallStateChanged',
      async (event: CallStateEvent) => {
        console.log('📡 Kotlin Broadcast Event received:', event);

        const active = activeCallRef.current;
        const currentState = callStateRef.current;
        const sock = socketRef.current;

        // Ensure events relate to our active call
        if (!active || active.callId !== event.callId) {
          console.log('📡 State change ignored (unrecognized callId)');
          return;
        }

        switch (event.state) {
          case 'OFFHOOK':
            // PhoneStateReceiver fires OFFHOOK as soon as the employee PLACES the call.
            if (currentState === 'INITIATED') {
              console.log('📡 OFFHOOK: Phone is dialing (not yet answered)');
              setCallState('CALLING');
              // Ensure fallback timer is running
              startConnectedFallback(active.callId);
            }
            break;

          case 'CALL_ACTIVE':
            // CallService fires CALL_ACTIVE only when customer actually answered.
            // Clear fallback since we got a precise native answer event.
            if (fallbackTimerRef.current) {
              clearTimeout(fallbackTimerRef.current);
              fallbackTimerRef.current = null;
            }

            if (currentState === 'CALLING' || currentState === 'INITIATED') {
              console.log('📡 CALL_ACTIVE: Customer answered → CONNECTED');
              setCallState('CONNECTED');
              setActiveCall((prev) => (prev ? { ...prev, connectedAt: new Date() } : null));
              sock?.emit('call:state_change', { callId: active.callId, state: 'CONNECTED' });
              await ApiService.updateCallState(active.callId, 'CONNECTED');
              startDurationTimer();
              // Recording is started natively on OFFHOOK (see TelecomModule).
            }
            break;

          case 'RINGING':
            setCallState('RINGING');
            sock?.emit('call:state_change', { callId: active.callId, state: 'RINGING' });
            await ApiService.updateCallState(active.callId, 'RINGING');
            break;
          case 'IDLE':
            // Call disconnected
            // Dedupe: several system sources emit IDLE for the same call.
            if (endedCallIdRef.current === active.callId) {
              console.log('📡 IDLE ignored (already ended this call)');
              return;
            }
            endedCallIdRef.current = active.callId;
            console.log('📡 Call disconnected -> IDLE');
            stopDurationTimer();
            // Prefer the exact talk duration from the system Call Log; fall back to
            // the wall-clock estimate only if the Call Log couldn't be read (-1).
            const callLogDuration = event.callLogDuration;
            const finalDuration =
              typeof callLogDuration === 'number' && callLogDuration >= 0
                ? callLogDuration
                : computeDuration();
            const endedAt = new Date();
            lastCallDurationRef.current = finalDuration;
            console.log(`📡 IDLE: callLog=${callLogDuration}s, final=${finalDuration}s`);

            // Stop + upload any in-progress recording before teardown.
            stopCallRecording(serverUrlRef.current)
              .then((r) => console.log('🎙️ Recording finalized on IDLE:', JSON.stringify(r)))
              .catch((e) => console.warn('🎙️ Recording finalize failed:', e?.message));

            sock?.emit('call:ended', {
              callId: active.callId,
              status: 'COMPLETED',
              durationSeconds: finalDuration,
              endedAt,
            });

            try {
              await ApiService.endCall({
                callId: active.callId,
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
  }, [isSimulatorMode]);

  // ── Auto-recording watchdog ────────────────────────────────────────────────
  // Native fires 'onRecordingMissing' when a call ended, All-files access was granted,
  // yet Samsung produced no recording file — the tell-tale of "Auto record calls" being
  // OFF. Samsung guards that toggle behind signature permissions, so we can't flip it;
  // instead we prompt the user and deep-link them to the setting. Gated to answered calls
  // (Samsung wouldn't record an unanswered call anyway) and shown once per session.
  useEffect(() => {
    if (isSimulatorMode || !telecomEventEmitter) return;

    // A recording DID materialize → auto-record is on. Persist as ground truth so the
    // dashboard can show an accurate status.
    const savedSub = telecomEventEmitter.addListener(
      'onRecordingSaved',
      (_event: { callId: string }) => {
        AsyncStorage.setItem('@auto_rec_status', 'ON').catch(() => {});
      },
    );

    const sub = telecomEventEmitter.addListener(
      'onRecordingMissing',
      (_event: { callId: string }) => {
        // Ignore unanswered/very short calls — no recording is expected for those.
        if (lastCallDurationRef.current < 3) return;
        // An answered call left no recording → auto-record is off. Persist ground truth.
        AsyncStorage.setItem('@auto_rec_status', 'OFF').catch(() => {});
        if (recordingPromptShownRef.current) return;
        recordingPromptShownRef.current = true;

        Alert.alert(
          'Turn on Auto Call Recording',
          "That call wasn't recorded because Samsung's \"Auto record calls\" is off. " +
            'This app can only read recordings your phone makes — it cannot turn the setting ' +
            'on for you (Samsung blocks that).\n\n' +
            'Tap Open Settings, then: Phone app → ⋮ (menu) → Settings → Record calls → ' +
            'Auto record calls → All calls.',
          [
            { text: 'Later', style: 'cancel' },
            { text: 'Open Settings', onPress: () => { openCallRecordingSettings(); } },
          ],
        );
      },
    );

    return () => {
      sub.remove();
      savedSub.remove();
    };
  }, [isSimulatorMode]);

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
