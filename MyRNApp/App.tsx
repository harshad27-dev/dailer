/**
 * CRM Click-to-Call Dialer Gateway Application
 * Built with React Native & Kotlin Native Telephony Bridge
 */

import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SocketProvider, useSocket } from './src/socket/socketContext';
import { LoginScreen } from './src/screens/LoginScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { CallScreen } from './src/screens/CallScreen';

function AppContent() {
  const { isLoggedIn, callState, isSimulatorMode } = useSocket();

  // Route views based on active Auth Session and Active Call events
  if (!isLoggedIn) {
    return <LoginScreen />;
  }

  // In real GSM mode the call runs in the native Samsung phone UI, so we do NOT show our
  // own call screen — the app stays on the dashboard. The in-app CallScreen is only used
  // in Simulator Mode, which has no native call to display.
  if (callState !== 'IDLE' && isSimulatorMode) {
    return <CallScreen />;
  }

  return <HomeScreen />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <SocketProvider>
        <AppContent />
      </SocketProvider>
    </SafeAreaProvider>
  );
}
