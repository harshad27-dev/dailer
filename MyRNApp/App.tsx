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
  const { isLoggedIn, callState } = useSocket();

  // Route views based on active Auth Session and Active Call events
  if (!isLoggedIn) {
    return <LoginScreen />;
  }

  if (callState !== 'IDLE') {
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
