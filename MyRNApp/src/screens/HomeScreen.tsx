import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  FlatList,
  Switch,
  ActivityIndicator,
  StatusBar,
  Alert,
  AppState,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSocket } from '../socket/socketContext';
import { ApiService, CallLog, CallStats } from '../services/api';
import {
  checkTelecomPermissions,
  requestDefaultDialer,
  hasAllFilesAccess,
  requestAllFilesAccess,
  openCallRecordingSettings,
  getAutoRecordingStatus,
  telecomEventEmitter,
} from '../telecom/TelecomBridge';

type RecState = 'ON' | 'OFF' | 'NO_ACCESS' | 'UNKNOWN';

export const HomeScreen: React.FC = () => {
  const {
    employee,
    isConnected,
    isSimulatorMode,
    toggleSimulatorMode,
    logout,
    serverUrl,
  } = useSocket();

  const [stats, setStats] = useState<CallStats | null>(null);
  const [history, setHistory] = useState<CallLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [permissionsStatus, setPermissionsStatus] = useState<string>('Checking...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recState, setRecState] = useState<RecState>('UNKNOWN');
  // The blocking gate is shown whenever recording can't happen (OFF / NO_ACCESS) and the
  // user hasn't dismissed it this session. It re-arms whenever recording becomes usable.
  const [gateDismissed, setGateDismissed] = useState(false);
  const recordingUsable = recState === 'ON';
  const gateVisible = (recState === 'OFF' || recState === 'NO_ACCESS') && !gateDismissed;

  // Determine whether Samsung auto call recording is working. Priority:
  //   1. The last real call's outcome (persisted ground truth: '@auto_rec_status').
  //   2. A folder scan (recordings present ⇒ on; folder empty/missing ⇒ likely off).
  const refreshRecordingStatus = async () => {
    try {
      const scan = await getAutoRecordingStatus();

      // Best case: the real Samsung toggle is readable — use it directly (updates the
      // instant the user flips it, and needs no prior call to detect).
      if (scan.autoRecordSetting === 1) {
        setRecState('ON');
        return;
      }
      if (scan.autoRecordSetting === 0) {
        setRecState('OFF');
        return;
      }

      // Toggle not readable (non-Samsung) — fall back to access + last-call outcome + folder.
      if (!scan.hasAccess) {
        setRecState('NO_ACCESS');
        return;
      }
      const persisted = await AsyncStorage.getItem('@auto_rec_status'); // 'ON' | 'OFF' | null
      if (persisted === 'ON' || persisted === 'OFF') {
        setRecState(persisted);
        return;
      }
      if (scan.count > 0) setRecState('ON');
      else if (scan.dirExists) setRecState('UNKNOWN');
      else setRecState('OFF');
    } catch {
      setRecState('UNKNOWN');
    }
  };

  const handleSetDefaultDialer = async () => {
    try {
      const res = await requestDefaultDialer();
      console.log('📱 Default dialer role status:', res);
    } catch (err: any) {
      console.warn('📱 Failed to request default dialer:', err);
    }
  };

  const handleOpenAutoRecording = async () => {
    try {
      const res = await openCallRecordingSettings();
      console.log('🎙️ Opened call recording settings:', res);
    } catch (err: any) {
      console.warn('🎙️ Failed to open call recording settings:', err);
    }
  };

  // Primary action inside the blocking gate — deep-link to whatever is missing: the
  // Samsung recording setting, or (if the folder isn't accessible) All-files access.
  const handleGatePrimary = async () => {
    if (recState === 'NO_ACCESS') {
      await requestAllFilesAccess();
    } else {
      await openCallRecordingSettings();
    }
  };

  const fetchDashboardData = async () => {
    try {
      setErrorMessage(null);
      const [fetchedStats, fetchedHistory] = await Promise.all([
        ApiService.fetchStats(),
        ApiService.fetchCallHistory(1, 10),
      ]);
      setStats(fetchedStats);
      setHistory(fetchedHistory.calls);
    } catch (err: any) {
      console.warn('Dashboard data fetch error:', err);
      setErrorMessage('Could not sync with backend database.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const checkPermissions = async () => {
    try {
      const perms = await checkTelecomPermissions();
      if (perms.allGranted) {
        setPermissionsStatus('All Granted ✓');
      } else {
        const missing = [];
        if (!perms.CALL_PHONE) missing.push('Call');
        if (!perms.READ_PHONE_STATE) missing.push('Phone State');
        if (!perms.READ_CALL_LOG) missing.push('Call Log');
        setPermissionsStatus(`Missing: ${missing.join(', ')}`);
      }
    } catch (e) {
      setPermissionsStatus('Error querying permission');
    }
  };

  // Samsung records real 2-way call audio to /Recordings/Call — reading it needs
  // "All files access". Prompt once if it's not granted yet.
  const checkRecordingAccess = async () => {
    try {
      const granted = await hasAllFilesAccess();
      if (!granted) {
        Alert.alert(
          'Enable Call Recording Access',
          'To save call recordings, this app needs "All files access" to read the phone\'s recording folder.\n\nAlso enable: Phone app → ⋮ → Settings → Record calls → Auto record calls.',
          [
            { text: 'Later', style: 'cancel' },
            { text: 'Auto Record', onPress: () => openCallRecordingSettings() },
            { text: 'Grant Access', onPress: () => requestAllFilesAccess() },
          ],
        );
      }
    } catch {}
  };

  useEffect(() => {
    fetchDashboardData();
    checkPermissions();
    checkRecordingAccess();
    refreshRecordingStatus();
  }, []);

  // Live-update the recording status when a call ends (native tells us saved/missing).
  useEffect(() => {
    if (!telecomEventEmitter) return;
    const saved = telecomEventEmitter.addListener('onRecordingSaved', () => refreshRecordingStatus());
    const missing = telecomEventEmitter.addListener('onRecordingMissing', () => refreshRecordingStatus());
    return () => {
      saved.remove();
      missing.remove();
    };
  }, []);

  // Re-check the moment the app returns to the foreground — e.g. right after the user
  // toggled "Auto record calls" in Samsung settings and switched back. Re-arm the gate so
  // it blocks again if recording is still off.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setGateDismissed(false);
        refreshRecordingStatus();
      }
    });
    return () => sub.remove();
  }, []);

  // Once recording is usable, clear any prior dismissal so the gate re-arms if the user
  // later turns recording back off.
  useEffect(() => {
    if (recordingUsable) setGateDismissed(false);
  }, [recordingUsable]);

  const handleRefresh = () => {
    setRefreshing(true);
    fetchDashboardData();
    checkPermissions();
    refreshRecordingStatus();
  };

  const renderHistoryItem = ({ item }: { item: CallLog }) => {
    const isCompleted = item.status === 'COMPLETED';
    const isMissed = ['MISSED', 'REJECTED', 'FAILED', 'BUSY'].includes(item.status);
    
    let statusColor = '#E2E8F0';
    if (isCompleted) statusColor = '#10B981';
    if (isMissed) statusColor = '#EF4444';

    const formattedTime = new Date(item.initiatedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    return (
      <View style={styles.historyCard}>
        <View style={styles.historyHeader}>
          <Text style={styles.customerName}>{item.customerName}</Text>
          <Text style={[styles.historyStatus, { color: statusColor }]}>
            {item.status}
          </Text>
        </View>
        
        <View style={styles.historyDetails}>
          <Text style={styles.customerPhone}>{item.customerPhone}</Text>
          <Text style={styles.historyTime}>
            {formattedTime} • {item.durationFormatted || '0s'}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor="#0B0F19" />

      {/* Blocking gate — until call recording is usable, the dashboard is covered by a
          dialog that deep-links straight to the setting. Dismissable, and it re-arms when
          the app is reopened if recording is still off. */}
      <Modal
        visible={gateVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setGateDismissed(true)}
      >
        <View style={styles.gateOverlay}>
          <View style={styles.gateCard}>
            <Text style={styles.gateIcon}>🎙️</Text>
            <Text style={styles.gateTitle}>
              {recState === 'NO_ACCESS' ? 'File Access Required' : 'Turn On Auto Call Recording'}
            </Text>
            <Text style={styles.gateMessage}>
              {recState === 'NO_ACCESS'
                ? 'To save call recordings, grant this app "All files access" so it can read the phone\'s recording folder.'
                : "Your calls won't be recorded because Samsung's \"Auto record calls\" is off. Enable it to continue:\n\nPhone → ⋮ → Settings → Record calls → Auto record calls → All calls."}
            </Text>

            <TouchableOpacity style={styles.gatePrimaryBtn} onPress={handleGatePrimary}>
              <Text style={styles.gatePrimaryText}>
                {recState === 'NO_ACCESS' ? 'Grant File Access ➔' : 'Open Recording Settings ➔'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.gateRecheckBtn} onPress={refreshRecordingStatus}>
              <Text style={styles.gateRecheckText}>I've enabled it — Re-check</Text>
            </TouchableOpacity>

            <TouchableOpacity onPress={() => setGateDismissed(true)}>
              <Text style={styles.gateDismissText}>Dismiss for now</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* App Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Dialer Dashboard</Text>
          <Text style={styles.headerSubtitle}>{employee?.name} ({employee?.role})</Text>
        </View>
        <TouchableOpacity style={styles.logoutButton} onPress={logout}>
          <Text style={styles.logoutText}>Logout</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={history}
        renderItem={renderHistoryItem}
        keyExtractor={(item) => item.callId || item._id}
        refreshing={refreshing}
        onRefresh={handleRefresh}
        ListHeaderComponent={
          <>
            {/* Connection Status Indicators */}
            <View style={styles.statusPanel}>
              <View style={styles.statusIndicatorRow}>
                <View style={styles.indicatorLeft}>
                  <View style={[styles.statusGlow, isConnected ? styles.glowConnected : styles.glowDisconnected]} />
                  <Text style={styles.statusLabel}>CRM Connection Gateway</Text>
                </View>
                <Text style={[styles.statusValue, isConnected ? styles.textConnected : styles.textDisconnected]}>
                  {isConnected ? 'Online' : 'Offline'}
                </Text>
              </View>

              <View style={styles.statusIndicatorRow}>
                <View style={styles.indicatorLeft}>
                  <Text style={styles.statusLabel}>Dialer Endpoint</Text>
                </View>
                <Text style={styles.statusValueSub} numberOfLines={1}>{serverUrl}</Text>
              </View>

              <View style={styles.statusIndicatorRow}>
                <View style={styles.indicatorLeft}>
                  <Text style={styles.statusLabel}>Android Telephony Perms</Text>
                </View>
                <Text style={styles.statusValueSub}>{permissionsStatus}</Text>
              </View>

              <View style={styles.statusIndicatorRow}>
                <View style={styles.indicatorLeft}>
                  <View style={[styles.statusGlow, recState === 'ON' ? styles.glowConnected : styles.glowDisconnected]} />
                  <Text style={styles.statusLabel}>Auto Call Recording</Text>
                </View>
                <Text style={[styles.statusValue, recState === 'ON' ? styles.textConnected : styles.textDisconnected]}>
                  {recState === 'ON'
                    ? 'Active ✓'
                    : recState === 'OFF'
                    ? 'Off'
                    : recState === 'NO_ACCESS'
                    ? 'No Access'
                    : 'Unknown'}
                </Text>
              </View>
            </View>

            {/* Default Dialer Setup Button */}
            {!isSimulatorMode && (
              <TouchableOpacity style={styles.dialerRoleBtn} onPress={handleSetDefaultDialer}>
                <Text style={styles.dialerRoleIcon}>📱</Text>
                <View style={styles.dialerRoleTextContainer}>
                  <Text style={styles.dialerRoleTitle}>Default Dialer Role</Text>
                  <Text style={styles.dialerRoleDesc}>Tap to set as default phone app to record calls.</Text>
                </View>
                <Text style={styles.dialerRoleArrow}>➔</Text>
              </TouchableOpacity>
            )}

            {/* Auto Call Recording Setup Button — deep-links to Samsung's setting.
                We can't toggle it programmatically (Samsung blocks that), so this
                jumps the user straight to the Phone app to enable it. */}
            {!isSimulatorMode && (
              <TouchableOpacity style={styles.dialerRoleBtn} onPress={handleOpenAutoRecording}>
                <Text style={styles.dialerRoleIcon}>🎙️</Text>
                <View style={styles.dialerRoleTextContainer}>
                  <Text style={styles.dialerRoleTitle}>
                    Auto Call Recording — {recState === 'ON' ? 'Active ✓' : recState === 'OFF' ? 'Off' : recState === 'NO_ACCESS' ? 'No Access' : 'Unknown'}
                  </Text>
                  <Text style={styles.dialerRoleDesc}>
                    {recState === 'ON'
                      ? 'Samsung is recording calls. Tap to review the setting.'
                      : 'Recordings only save if Samsung auto-record is ON. Tap → Phone → ⋮ → Settings → Record calls.'}
                  </Text>
                </View>
                <Text style={styles.dialerRoleArrow}>➔</Text>
              </TouchableOpacity>
            )}

            {/* Mode Switch Card */}
            <View style={styles.modeCard}>
              <View style={styles.modeInfo}>
                <Text style={styles.modeTitle}>Interactive Call Simulator</Text>
                <Text style={styles.modeDesc}>
                  {isSimulatorMode
                    ? 'Simulating call states within RN UI. (Safe for emulators / local testing)'
                    : 'GSM Native Mode. Placing real cellular calls via SIM card.'}
                </Text>
              </View>
              <Switch
                value={isSimulatorMode}
                onValueChange={toggleSimulatorMode}
                trackColor={{ false: '#334155', true: '#818CF8' }}
                thumbColor={isSimulatorMode ? '#6366F1' : '#94A3B8'}
              />
            </View>

            {/* Live Call Statistics Grid */}
            <Text style={styles.sectionTitle}>Agent Performance Metrics</Text>
            {loading ? (
              <ActivityIndicator color="#6366F1" style={{ marginVertical: 20 }} />
            ) : errorMessage ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{errorMessage}</Text>
              </View>
            ) : (
              <View style={styles.statsGrid}>
                <View style={styles.statsBox}>
                  <Text style={styles.statsValueText}>{stats?.totalCalls || 0}</Text>
                  <Text style={styles.statsLabelText}>Total Dialed</Text>
                </View>
                <View style={styles.statsBox}>
                  <Text style={[styles.statsValueText, { color: '#10B981' }]}>
                    {stats?.completedCalls || 0}
                  </Text>
                  <Text style={styles.statsLabelText}>Completed</Text>
                </View>
                <View style={styles.statsBox}>
                  <Text style={styles.statsValueText}>
                    {Math.round((stats?.avgDurationSeconds || 0) / 60)}m
                  </Text>
                  <Text style={styles.statsLabelText}>Avg Duration</Text>
                </View>
              </View>
            )}

            <Text style={styles.sectionTitle}>Recent Logs Feed</Text>
            {history.length === 0 && !loading && (
              <View style={styles.emptyContainer}>
                <Text style={styles.emptyText}>No recent call history logs</Text>
              </View>
            )}
          </>
        }
        contentContainerStyle={styles.listContainer}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B0F19',
  },
  // ── Blocking recording gate ──
  gateOverlay: {
    flex: 1,
    backgroundColor: 'rgba(5, 8, 15, 0.92)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  gateCard: {
    width: '100%',
    backgroundColor: '#141B2D',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#273449',
    padding: 26,
    alignItems: 'center',
  },
  gateIcon: {
    fontSize: 44,
    marginBottom: 12,
  },
  gateTitle: {
    fontSize: 21,
    fontWeight: '700',
    color: '#F8FAFC',
    textAlign: 'center',
    marginBottom: 12,
  },
  gateMessage: {
    fontSize: 14,
    lineHeight: 21,
    color: '#94A3B8',
    textAlign: 'center',
    marginBottom: 24,
  },
  gatePrimaryBtn: {
    width: '100%',
    backgroundColor: '#6366F1',
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  gatePrimaryText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  gateRecheckBtn: {
    width: '100%',
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    marginTop: 12,
  },
  gateRecheckText: {
    color: '#CBD5E1',
    fontSize: 15,
    fontWeight: '600',
  },
  gateDismissText: {
    color: '#64748B',
    fontSize: 14,
    marginTop: 18,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: '#1E293B',
    backgroundColor: '#0F172A',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerSubtitle: {
    fontSize: 13,
    color: '#94A3B8',
    marginTop: 2,
  },
  logoutButton: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#EF444420',
    borderWidth: 1,
    borderColor: '#EF444450',
  },
  logoutText: {
    color: '#F87171',
    fontWeight: '600',
    fontSize: 12,
  },
  listContainer: {
    padding: 20,
    paddingBottom: 40,
  },
  statusPanel: {
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  statusIndicatorRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  indicatorLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  statusGlow: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 10,
  },
  glowConnected: {
    backgroundColor: '#10B981',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 6,
  },
  glowDisconnected: {
    backgroundColor: '#EF4444',
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 6,
  },
  statusLabel: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '500',
  },
  statusValue: {
    fontWeight: '700',
    fontSize: 13,
  },
  textConnected: {
    color: '#10B981',
  },
  textDisconnected: {
    color: '#EF4444',
  },
  statusValueSub: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 160,
  },
  modeCard: {
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  modeInfo: {
    flex: 1,
    marginRight: 16,
  },
  modeTitle: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '700',
  },
  modeDesc: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 4,
    lineHeight: 16,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 28,
  },
  statsBox: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    marginHorizontal: 4,
  },
  statsValueText: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  statsLabelText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
    fontWeight: '700',
  },
  historyCard: {
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  customerName: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  historyStatus: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  historyDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  customerPhone: {
    color: '#64748B',
    fontSize: 13,
  },
  historyTime: {
    color: '#94A3B8',
    fontSize: 12,
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 32,
  },
  emptyText: {
    color: '#64748B',
    fontSize: 14,
  },
  errorBanner: {
    backgroundColor: '#F59E0B20',
    borderWidth: 1,
    borderColor: '#F59E0B50',
    padding: 12,
    borderRadius: 12,
    marginBottom: 20,
  },
  errorBannerText: {
    color: '#FCD34D',
    fontSize: 13,
    textAlign: 'center',
  },
  dialerRoleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    borderColor: '#4F46E5',
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  dialerRoleIcon: {
    fontSize: 24,
    marginRight: 14,
  },
  dialerRoleTextContainer: {
    flex: 1,
  },
  dialerRoleTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  dialerRoleDesc: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  dialerRoleArrow: {
    color: '#6366F1',
    fontSize: 16,
    fontWeight: '800',
    marginLeft: 10,
  },
});
