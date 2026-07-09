import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  FlatList,
  Switch,
  ActivityIndicator,
  SafeAreaView,
  StatusBar,
  Alert,
} from 'react-native';
import { useSocket } from '../socket/socketContext';
import { ApiService, CallLog, CallStats } from '../services/api';
import {
  checkTelecomPermissions,
  requestDefaultDialer,
  hasAllFilesAccess,
  requestAllFilesAccess,
} from '../telecom/TelecomBridge';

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

  const handleSetDefaultDialer = async () => {
    try {
      const res = await requestDefaultDialer();
      console.log('📱 Default dialer role status:', res);
    } catch (err: any) {
      console.warn('📱 Failed to request default dialer:', err);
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
          'To save call recordings, this app needs "All files access" to read the phone\'s recording folder.\n\nAlso enable: Phone app → Settings → Record calls → Auto record calls.',
          [
            { text: 'Later', style: 'cancel' },
            { text: 'Open Settings', onPress: () => requestAllFilesAccess() },
          ],
        );
      }
    } catch {}
  };

  useEffect(() => {
    fetchDashboardData();
    checkPermissions();
    checkRecordingAccess();
  }, []);

  const handleRefresh = () => {
    setRefreshing(true);
    fetchDashboardData();
    checkPermissions();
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
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0B0F19" />
      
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
