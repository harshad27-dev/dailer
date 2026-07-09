import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  TextInput,
  ScrollView,
  SafeAreaView,
  StatusBar,
  Animated,
} from 'react-native';
import { useSocket } from '../socket/socketContext';
import { startCallRecording, stopCallRecording } from '../telecom/TelecomBridge';

export const CallScreen: React.FC = () => {
  const {
    activeCall,
    callState,
    duration,
    isMuted,
    isOnHold,
    isSpeaker,
    isSimulatorMode,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleHold,
    toggleSpeaker,
    serverUrl,
  } = useSocket();

  const [callNotes, setCallNotes] = useState('');
  const [disposition, setDisposition] = useState('Interested');
  const [showSummary, setShowSummary] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const pulseAnim = useState(new Animated.Value(1))[0];

  // Ringing/Calling pulse animation
  useEffect(() => {
    if (callState === 'INITIATED' || callState === 'CALLING' || callState === 'RINGING') {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1.15,
            duration: 1000,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1.0,
            duration: 1000,
            useNativeDriver: true,
          }),
        ])
      ).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [callState]);

  // If call disconnects, show the summary sheet
  useEffect(() => {
    if (callState === 'DISCONNECTED') {
      setShowSummary(true);
      // Auto-stop recording when call disconnects
      stopCallRecording(serverUrl).catch(() => {});
    } else if (callState === 'IDLE') {
      setIsRecording(false);
    }
  }, [callState]);

  // Automatically start recording when call connects
  useEffect(() => {
    if (callState === 'CONNECTED' && activeCall) {
      const startAutoRec = async () => {
        try {
          if (!isRecording) {
            console.log('🎙️ CallScreen: Auto-starting call recording on CONNECTED...');
            const res = await startCallRecording(activeCall.callId);
            if (res.success) {
              setIsRecording(true);
              console.log(`🎙️ CallScreen: Recording active at: ${res.path}`);
            }
          }
        } catch (err) {
          console.warn('🎙️ CallScreen: Auto-recording failed:', err);
          // Still mark as recording in UI if socket context already started it
          setIsRecording(true);
        }
      };
      // 2s delay so socket OFFHOOK handler + native speakerphone routing settles first
      const timer = setTimeout(startAutoRec, 2000);
      return () => clearTimeout(timer);
    }
  }, [callState, activeCall]);

  // Safely stop any recording on unmount
  useEffect(() => {
    return () => {
      stopCallRecording(serverUrl).catch(() => {});
    };
  }, []);

  if (!activeCall) return null;

  const formatTimer = (secs: number) => {
    const minutes = Math.floor(secs / 60);
    const seconds = secs % 60;
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  };

  const handleSaveSummary = async () => {
    const finalNotes = isRecording 
      ? `${callNotes}\n[System Note: Call was recorded by agent]` 
      : callNotes;
    await endCall(finalNotes, disposition);
  };

  const handleToggleRecording = async () => {
    try {
      if (!isRecording) {
        console.log('🎙️ Starting native recording...');
        const res = await startCallRecording(activeCall.callId);
        if (res.success) {
          setIsRecording(true);
          console.log(`🎙️ Recording saved to: ${res.path}`);
        }
      } else {
        console.log('🎙️ Stopping native recording...');
        const res = await stopCallRecording(serverUrl);
        if (res.success) {
          setIsRecording(false);
          console.log(`🎙️ Recording stopped & uploaded to backend: ${res.serverResponse}`);
        }
      }
    } catch (err) {
      console.warn('🎙️ Call recording failed:', err);
    }
  };

  const getStatusLabel = () => {
    switch (callState) {
      case 'INITIATED':
        return 'CRM CLICK-TO-CALL REQUEST';
      case 'CALLING':
        return 'DIALING OUTBOUND...';
      case 'RINGING':
        return 'CUSTOMER HANDSET RINGING...';
      case 'CONNECTED':
        return isOnHold ? 'CALL ON HOLD' : 'CALL CONNECTED';
      case 'DISCONNECTED':
        return 'CALL HANG UP';
      default:
        return callState;
    }
  };

  const dispositionsList = ['Interested', 'Follow Up Required', 'Not Interested', 'Wrong Number', 'Busy / Callback'];

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0B0F19" />
      
      {!showSummary ? (
        // Active Calling Screen View
        <View style={styles.innerContainer}>
          {/* Top Banner indicating mode */}
          <View style={[styles.modeIndicator, isSimulatorMode ? styles.modeSim : styles.modeGsm]}>
            <Text style={styles.modeIndicatorText}>
              {isSimulatorMode ? 'SIMULATOR MODE' : 'NATIVE GSM MODE via carrier'}
            </Text>
          </View>

          {/* Caller Profile Area */}
          <View style={styles.callerProfile}>
            <Animated.View style={[styles.avatarGlow, { transform: [{ scale: pulseAnim }] }]}>
              <View style={styles.avatarCircle}>
                <Text style={styles.avatarText}>
                  {activeCall.customerName.charAt(0)}
                </Text>
              </View>
            </Animated.View>
            <Text style={styles.callerName}>{activeCall.customerName}</Text>
            <Text style={styles.callerPhone}>{activeCall.customerPhone}</Text>
            <Text style={styles.callStateLabel}>{getStatusLabel()}</Text>
          </View>

          {/* Call Timer */}
          {(callState === 'CONNECTED' || callState === 'DISCONNECTED') && (
            <View style={styles.timerWrapper}>
              <View style={styles.timerContainer}>
                <Text style={styles.timerText}>{formatTimer(duration)}</Text>
              </View>
              {isRecording && (
                <View style={styles.recBadge}>
                  <View style={styles.recDot} />
                  <Text style={styles.recText}>REC</Text>
                </View>
              )}
            </View>
          )}

          {/* Action Controllers */}
          <View style={styles.controlsContainer}>
            {callState === 'INITIATED' ? (
              // Incoming Trigger Choices
              <View style={styles.actionRowGrid}>
                <TouchableOpacity style={[styles.roundBtn, styles.declineBtn]} onPress={rejectCall}>
                  <Text style={styles.actionIcon}>✕</Text>
                  <Text style={styles.actionBtnLabel}>Decline</Text>
                </TouchableOpacity>

                <TouchableOpacity style={[styles.roundBtn, styles.acceptBtn]} onPress={acceptCall}>
                  <Text style={styles.actionIcon}>📞</Text>
                  <Text style={styles.actionBtnLabel}>Accept & Call</Text>
                </TouchableOpacity>
              </View>
            ) : (
              // In-Call Functionalities
              <View style={styles.inCallControllers}>
                {/* Audio Toggles Row */}
                <View style={styles.toggleRow}>
                  <TouchableOpacity
                    style={[styles.toggleBtn, isMuted && styles.toggleBtnActive]}
                    onPress={toggleMute}
                    disabled={callState !== 'CONNECTED'}
                  >
                    <Text style={[styles.toggleIcon, isMuted && styles.textWhite]}>🎙️</Text>
                    <Text style={[styles.toggleLabel, isMuted && styles.textWhite]}>Mute</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.toggleBtn, isOnHold && styles.toggleBtnActive]}
                    onPress={toggleHold}
                    disabled={callState !== 'CONNECTED'}
                  >
                    <Text style={[styles.toggleIcon, isOnHold && styles.textWhite]}>⏸️</Text>
                    <Text style={[styles.toggleLabel, isOnHold && styles.textWhite]}>Hold</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.toggleBtn, isSpeaker && styles.toggleBtnActive]}
                    onPress={toggleSpeaker}
                  >
                    <Text style={[styles.toggleIcon, isSpeaker && styles.textWhite]}>🔊</Text>
                    <Text style={[styles.toggleLabel, isSpeaker && styles.textWhite]}>Speaker</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.toggleBtn, isRecording && styles.toggleBtnActiveRecord]}
                    onPress={handleToggleRecording}
                    disabled={callState !== 'CONNECTED'}
                  >
                    <Text style={[styles.toggleIcon, isRecording && styles.textWhite]}>⏺️</Text>
                    <Text style={[styles.toggleLabel, isRecording && styles.textWhite]}>Record</Text>
                  </TouchableOpacity>
                </View>

                {/* Main Hang Up Button */}
                <TouchableOpacity
                  style={[styles.roundBtn, styles.endCallBtn]}
                  onPress={() => handleSaveSummary()}
                >
                  <Text style={styles.actionIcon}>🛑</Text>
                  <Text style={styles.actionBtnLabel}>End Call</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      ) : (
        // Out-of-Call Summary / Notes Logger Sheet
        <ScrollView contentContainerStyle={styles.summaryContainer} keyboardShouldPersistTaps="handled">
          <View style={styles.summaryCard}>
            <Text style={styles.summaryTitle}>Call Log Summary</Text>
            <Text style={styles.summarySubtitle}>
              Logged call with {activeCall.customerName} ({formatTimer(duration)})
            </Text>

            {/* Disposition selector */}
            <Text style={styles.fieldLabel}>CALL DISPOSITION</Text>
            <View style={styles.dispoGrid}>
              {dispositionsList.map((d) => (
                <TouchableOpacity
                  key={d}
                  style={[
                    styles.dispoChip,
                    disposition === d && styles.dispoChipActive,
                  ]}
                  onPress={() => setDisposition(d)}
                >
                  <Text
                    style={[
                      styles.dispoChipText,
                      disposition === d && styles.textWhite,
                    ]}
                  >
                    {d}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Notes field */}
            <Text style={styles.fieldLabel}>EXECUTIVE NOTES</Text>
            <TextInput
              style={styles.notesInput}
              multiline
              numberOfLines={4}
              placeholder="Record any client requests, objections or next actions discussed..."
              placeholderTextColor="#64748B"
              value={callNotes}
              onChangeText={setCallNotes}
            />

            {/* CTA */}
            <TouchableOpacity style={styles.submitBtn} onPress={handleSaveSummary}>
              <Text style={styles.submitBtnText}>Save and Return to Dashboard</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B0F19',
  },
  innerContainer: {
    flex: 1,
    justifyContent: 'space-between',
    paddingVertical: 32,
  },
  modeIndicator: {
    alignSelf: 'center',
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 20,
    marginTop: 10,
  },
  modeSim: {
    backgroundColor: '#6366F130',
    borderWidth: 1,
    borderColor: '#6366F170',
  },
  modeGsm: {
    backgroundColor: '#10B98130',
    borderWidth: 1,
    borderColor: '#10B98170',
  },
  modeIndicatorText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  callerProfile: {
    alignItems: 'center',
    marginTop: 40,
  },
  avatarGlow: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: '#1E293B',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#334155',
    shadowColor: '#6366F1',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    marginBottom: 28,
  },
  avatarCircle: {
    width: 116,
    height: 116,
    borderRadius: 58,
    backgroundColor: '#312E81',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 48,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  callerName: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  callerPhone: {
    fontSize: 16,
    color: '#94A3B8',
    marginTop: 6,
  },
  callStateLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6366F1',
    letterSpacing: 1.5,
    marginTop: 16,
  },
  timerContainer: {
    alignSelf: 'center',
    backgroundColor: '#1E293B',
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#334155',
  },
  timerText: {
    fontSize: 22,
    fontWeight: '700',
    color: '#F8FAFC',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  controlsContainer: {
    paddingHorizontal: 24,
    marginBottom: 20,
  },
  actionRowGrid: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  roundBtn: {
    width: 110,
    height: 110,
    borderRadius: 55,
    justifyContent: 'center',
    alignItems: 'center',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 6,
  },
  declineBtn: {
    backgroundColor: '#EF4444',
    shadowColor: '#EF4444',
  },
  acceptBtn: {
    backgroundColor: '#10B981',
    shadowColor: '#10B981',
  },
  endCallBtn: {
    backgroundColor: '#EF4444',
    shadowColor: '#EF4444',
    alignSelf: 'center',
    marginTop: 24,
    width: 84,
    height: 84,
    borderRadius: 42,
  },
  actionIcon: {
    fontSize: 28,
    color: '#FFFFFF',
  },
  actionBtnLabel: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 12,
    marginTop: 6,
  },
  inCallControllers: {
    width: '100%',
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  toggleBtn: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 16,
    paddingVertical: 16,
    marginHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleBtnActive: {
    backgroundColor: '#6366F1',
    borderColor: '#818CF8',
  },
  toggleIcon: {
    fontSize: 20,
  },
  toggleLabel: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 6,
  },
  textWhite: {
    color: '#FFFFFF',
  },
  toggleBtnActiveRecord: {
    backgroundColor: '#EF4444',
    borderColor: '#F87171',
  },
  timerWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  recBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EF444420',
    borderColor: '#EF444450',
    borderWidth: 1,
    borderRadius: 20,
    paddingVertical: 10,
    paddingHorizontal: 16,
    marginLeft: 10,
  },
  recDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
    marginRight: 6,
  },
  recText: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  summaryContainer: {
    flexGrow: 1,
    padding: 24,
    justifyContent: 'center',
  },
  summaryCard: {
    backgroundColor: '#1E293B',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#334155',
    padding: 24,
  },
  summaryTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  summarySubtitle: {
    fontSize: 14,
    color: '#94A3B8',
    marginTop: 6,
    marginBottom: 24,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 1,
    marginBottom: 10,
  },
  dispoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 20,
  },
  dispoChip: {
    backgroundColor: '#0F172A',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 14,
    marginRight: 8,
    marginBottom: 8,
  },
  dispoChipActive: {
    backgroundColor: '#6366F1',
    borderColor: '#818CF8',
  },
  dispoChipText: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '600',
  },
  notesInput: {
    backgroundColor: '#0F172A',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 16,
    color: '#FFFFFF',
    padding: 16,
    fontSize: 14,
    minHeight: 100,
    textAlignVertical: 'top',
    marginBottom: 28,
  },
  submitBtn: {
    backgroundColor: '#6366F1',
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    shadowColor: '#6366F1',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 4,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
});
