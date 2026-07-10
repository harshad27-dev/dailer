import { NativeModules, NativeEventEmitter } from 'react-native';

const { TelecomModule } = NativeModules;

export interface TelecomPermissions {
  CALL_PHONE: boolean;
  READ_PHONE_STATE: boolean;
  READ_CALL_LOG: boolean;
  allGranted: boolean;
}

export interface CallStateEvent {
  state: 'IDLE' | 'RINGING' | 'OFFHOOK' | 'CALL_ACTIVE' | 'UNKNOWN';
  incomingNumber: string;
  callId: string;
  timestamp: number;
  // Real talk duration (seconds) read from the system Call Log on IDLE; -1 if unavailable.
  callLogDuration?: number;
}

export const checkTelecomPermissions = async (): Promise<TelecomPermissions> => {
  if (!TelecomModule) {
    return { CALL_PHONE: false, READ_PHONE_STATE: false, READ_CALL_LOG: false, allGranted: false };
  }
  return TelecomModule.checkPermissions();
};

export const placeGsmCall = async (phoneNumber: string, callId: string): Promise<{ success: boolean; callId: string }> => {
  if (!TelecomModule) {
    throw new Error('Telecom native module not available');
  }
  return TelecomModule.placeCall(phoneNumber, callId);
};

export const getActiveCallId = async (): Promise<string | null> => {
  if (!TelecomModule) return null;
  return TelecomModule.getActiveCallId();
};

export const clearActiveCallId = async (): Promise<void> => {
  if (!TelecomModule) return;
  return TelecomModule.clearActiveCallId();
};

// Tell native the backend URL so it can upload a recording at the exact call-end moment.
export const setNativeServerUrl = (url: string): void => {
  if (!TelecomModule || !url) return;
  try {
    TelecomModule.setServerUrl(url);
  } catch {}
};

// Tell native the auth token (JWT) so a call-end upload that JS didn't initiate can
// still authenticate against the recording endpoint. Pass '' to clear on logout.
export const setNativeAuthToken = (token: string): void => {
  if (!TelecomModule) return;
  try {
    TelecomModule.setAuthToken(token ?? '');
  } catch {}
};

// All-files access is needed to read Samsung's system call recordings.
export const hasAllFilesAccess = async (): Promise<boolean> => {
  if (!TelecomModule) return false;
  try {
    return await TelecomModule.hasAllFilesAccess();
  } catch {
    return false;
  }
};

export const requestAllFilesAccess = async (): Promise<string> => {
  if (!TelecomModule) return 'UNAVAILABLE';
  return TelecomModule.requestAllFilesAccess();
};

export const startCallRecording = async (callId: string): Promise<{ success: boolean; path: string }> => {
  if (!TelecomModule) {
    throw new Error('Telecom native module not available');
  }
  return TelecomModule.startRecording(callId);
};

export const stopCallRecording = async (serverUrl: string): Promise<{ success: boolean; path?: string }> => {
  if (!TelecomModule) {
    throw new Error('Telecom native module not available');
  }
  return TelecomModule.stopRecording(serverUrl);
};

export const requestDefaultDialer = async (): Promise<string> => {
  if (!TelecomModule) {
    throw new Error('Telecom native module not available');
  }
  return TelecomModule.requestDefaultDialer();
};

// Deep-links the user to Samsung's "Record calls / Auto record calls" setting. Samsung
// guards that toggle behind its own signature permissions, so no third-party app can flip
// it programmatically — this just lands the user one tap away. Resolves with the settings
// target that opened (or a fallback identifier); never throws for a normal "no module".
export const openCallRecordingSettings = async (): Promise<string> => {
  if (!TelecomModule) return 'UNAVAILABLE';
  try {
    return await TelecomModule.openCallRecordingSettings();
  } catch {
    return 'FAILED';
  }
};

export interface AutoRecordingStatus {
  // Samsung's real "Auto record calls" toggle: 1 = on, 0 = off, -1 = not readable.
  autoRecordSetting: number;
  hasAccess: boolean;
  dirExists: boolean;
  count: number;
  latestMtime: number;
}

// Best-effort read of whether Samsung auto call recording is working, inferred from the
// recordings folder (the toggle itself is not readable by a third-party app).
export const getAutoRecordingStatus = async (): Promise<AutoRecordingStatus> => {
  const fallback: AutoRecordingStatus = { autoRecordSetting: -1, hasAccess: false, dirExists: false, count: 0, latestMtime: 0 };
  if (!TelecomModule) return fallback;
  try {
    return await TelecomModule.getAutoRecordingStatus();
  } catch {
    return fallback;
  }
};

export const telecomEventEmitter = TelecomModule ? new NativeEventEmitter(TelecomModule) : null;
