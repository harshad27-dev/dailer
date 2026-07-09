import AsyncStorage from '@react-native-async-storage/async-storage';

export interface EmployeeInfo {
  _id: string;
  employeeId: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  department?: string;
}

export interface CallLog {
  _id: string;
  callId: string;
  employeeName: string;
  customerName: string;
  customerPhone: string;
  status: string;
  initiatedAt: string;
  endedAt?: string;
  durationSeconds?: number;
  durationFormatted?: string;
}

export interface CallStats {
  totalCalls: number;
  todayCalls: number;
  completedCalls: number;
  failedCalls: number;
  avgDurationSeconds: number;
}

const DEFAULT_SERVER_URL = 'http://localhost:4000'; // Physical device via `adb reverse tcp:4000 tcp:4000` (also works for emulator)

export class ApiService {
  static async getServerUrl(): Promise<string> {
    const url = await AsyncStorage.getItem('@crm_server_url');
    return url || DEFAULT_SERVER_URL;
  }

  static async setServerUrl(url: string): Promise<void> {
    let cleanUrl = url.trim();
    if (cleanUrl.endsWith('/')) {
      cleanUrl = cleanUrl.slice(0, -1);
    }
    await AsyncStorage.setItem('@crm_server_url', cleanUrl);
  }

  static async getToken(): Promise<string | null> {
    return AsyncStorage.getItem('@crm_auth_token');
  }

  static async setToken(token: string): Promise<void> {
    await AsyncStorage.setItem('@crm_auth_token', token);
  }

  static async getHeaders(): Promise<HeadersInit> {
    const token = await this.getToken();
    const headers: HeadersInit = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  static async login(email: string, password: string): Promise<{ token: string; employee: EmployeeInfo }> {
    const serverUrl = await this.getServerUrl();
    const response = await fetch(`${serverUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error?.message || 'Login failed');
    }

    await this.setToken(result.data.token);
    await AsyncStorage.setItem('@crm_employee_data', JSON.stringify(result.data.employee));
    return result.data;
  }

  static async logout(): Promise<void> {
    await AsyncStorage.removeItem('@crm_auth_token');
    await AsyncStorage.removeItem('@crm_employee_data');
  }

  static async getProfile(): Promise<EmployeeInfo> {
    const serverUrl = await this.getServerUrl();
    const headers = await this.getHeaders();
    const response = await fetch(`${serverUrl}/api/auth/me`, {
      method: 'GET',
      headers,
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error?.message || 'Failed to get profile');
    }
    return result.data.employee;
  }

  static async getStoredEmployee(): Promise<EmployeeInfo | null> {
    const data = await AsyncStorage.getItem('@crm_employee_data');
    if (!data) return null;
    try {
      return JSON.parse(data);
    } catch {
      return null;
    }
  }

  static async updateCallState(callId: string, state: string, timestamp?: Date): Promise<void> {
    const serverUrl = await this.getServerUrl();
    const headers = await this.getHeaders();
    const response = await fetch(`${serverUrl}/api/calls/${callId}/state`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        state,
        timestamp: timestamp || new Date(),
      }),
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      console.warn('Failed to sync call state to server:', result.error?.message);
    }
  }

  static async endCall(params: {
    callId: string;
    status: string;
    endedAt: Date;
    durationSeconds: number;
    callNotes?: string;
    disposition?: string;
    deviceInfo?: any;
  }): Promise<void> {
    const serverUrl = await this.getServerUrl();
    const headers = await this.getHeaders();
    const response = await fetch(`${serverUrl}/api/calls/end`, {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error?.message || 'Failed to submit call details');
    }
  }

  static async fetchCallHistory(page = 1, limit = 20): Promise<{ calls: CallLog[]; total: number }> {
    const serverUrl = await this.getServerUrl();
    const headers = await this.getHeaders();
    const response = await fetch(`${serverUrl}/api/calls/history?page=${page}&limit=${limit}`, {
      method: 'GET',
      headers,
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error?.message || 'Failed to fetch call history');
    }
    
    // Normalize format from mock and DB versions
    const calls = result.data.calls.map((c: any) => ({
      _id: c._id,
      callId: c.callId,
      employeeName: c.employee?.name || 'You',
      customerName: c.customer?.name || 'Customer',
      customerPhone: c.customerPhone || c.customer?.phone || '',
      status: c.status,
      initiatedAt: c.initiatedAt || c.createdAt,
      endedAt: c.endedAt,
      durationSeconds: c.durationSeconds,
      durationFormatted: c.durationFormatted,
    }));

    return {
      calls,
      total: result.data.pagination?.total || calls.length,
    };
  }

  static async fetchStats(): Promise<CallStats> {
    const serverUrl = await this.getServerUrl();
    const headers = await this.getHeaders();
    const response = await fetch(`${serverUrl}/api/calls/stats`, {
      method: 'GET',
      headers,
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error?.message || 'Failed to fetch statistics');
    }
    return result.data;
  }
}
