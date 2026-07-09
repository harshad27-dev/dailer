import { NativeModules, NativeEventEmitter } from 'react-native';

const { TelecomModule } = NativeModules;

export interface TelecomPermissions {
  CALL_PHONE: boolean;
  READ_PHONE_STATE: boolean;
  READ_CALL_LOG: boolean;
  allGranted: boolean;
}

export interface CallStateEvent {
  state: 'IDLE' | 'RINGING' | 'OFFHOOK' | 'UNKNOWN';
  incomingNumber: string;
  callId: string;
  timestamp: number;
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

export const telecomEventEmitter = TelecomModule ? new NativeEventEmitter(TelecomModule) : null;
