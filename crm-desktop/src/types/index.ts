// ── Types for CRM Click-to-Call ──

export interface Employee {
  _id: string;
  employeeId: string;
  name: string;
  email: string;
  phone: string;
  role: 'admin' | 'sales_executive' | 'manager';
  department: string;
  isActive: boolean;
  mobileConnected: boolean;
}

export interface Customer {
  _id: string;
  customerId: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  designation: string;
  status: 'lead' | 'prospect' | 'customer' | 'churned';
  source: string;
  tags: string[];
  totalCalls: number;
  lastCalledAt: string | null;
  assignedTo: { name: string; employeeId: string } | null;
}

export type CallStatus =
  | 'INITIATED'
  | 'CALLING'
  | 'RINGING'
  | 'CONNECTED'
  | 'COMPLETED'
  | 'FAILED'
  | 'MISSED'
  | 'REJECTED'
  | 'BUSY'
  | 'NO_ANSWER'
  | 'CANCELLED';

export interface CallHistory {
  _id: string;
  callId: string;
  employee: { name: string; employeeId: string; phone: string };
  customer: { name: string; phone: string; company: string };
  customerPhone: string;
  status: CallStatus;
  initiatedAt: string;
  connectedAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  durationFormatted: string;
  callNotes: string | null;
  disposition: string | null;
  createdAt: string;
}

export interface ActiveCall {
  callId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  status: CallStatus;
  initiatedAt: string;
  connectedAt: string | null;
  durationSeconds: number;
}

export interface CallStats {
  totalCalls: number;
  todayCalls: number;
  completedCalls: number;
  failedCalls: number;
  avgDurationSeconds: number;
}

export interface LoginResponse {
  success: boolean;
  data: {
    token: string;
    employee: Employee;
  };
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: { code: string; message: string };
}
