// ── In-Memory Mock Database Fallback for Trial Mode ──

const bcrypt = require('bcryptjs');

// Seed Employees
const employees = [
  {
    _id: 'mock-emp-001',
    employeeId: 'EMP001',
    name: 'Harshad',
    email: 'harshad@crm.com',
    passwordHash: bcrypt.hashSync('password123', 10),
    phone: '9959456647',
    role: 'admin',
    department: 'Sales',
    mobileConnected: false,
    socketId: null
  },
  {
    _id: 'mock-emp-002',
    employeeId: 'EMP002',
    name: 'Priya Sharma',
    email: 'priya@crm.com',
    passwordHash: bcrypt.hashSync('password123', 10),
    phone: '9876543210',
    role: 'sales_executive',
    department: 'Sales',
    mobileConnected: false,
    socketId: null
  }
];

// Seed Customers
const customers = [
  {
    _id: 'mock-cust-001',
    customerId: 'CUST001',
    name: 'John Miller',
    email: 'john@techcorp.com',
    phone: '9985141299',
    company: 'TechCorp Solutions',
    designation: 'CTO',
    source: 'website',
    status: 'lead',
    assignedTo: { _id: 'mock-emp-001', name: 'Harshad', employeeId: 'EMP001' },
    tags: ['premium', 'tech'],
    totalCalls: 0,
    lastCalledAt: null
  },
  {
    _id: 'mock-cust-002',
    customerId: 'CUST002',
    name: 'Sarah Johnson',
    email: 'sarah@innovate.io',
    phone: '9959456647',
    company: 'Innovate.io',
    designation: 'CEO',
    source: 'referral',
    status: 'prospect',
    assignedTo: { _id: 'mock-emp-001', name: 'Harshad', employeeId: 'EMP001' },
    tags: ['startup', 'high-value'],
    totalCalls: 0,
    lastCalledAt: null
  },
  {
    _id: 'mock-cust-003',
    customerId: 'CUST003',
    name: 'Rajesh Kumar',
    email: 'rajesh@megaind.com',
    phone: '9551234567',
    company: 'Mega Industries',
    designation: 'Managing Director',
    source: 'cold_call',
    status: 'customer',
    assignedTo: { _id: 'mock-emp-001', name: 'Harshad', employeeId: 'EMP001' },
    tags: ['enterprise'],
    totalCalls: 0,
    lastCalledAt: null
  }
];

// In-Memory Call History
const callHistory = [];

module.exports = {
  employees,
  customers,
  callHistory,

  // Helpers
  findEmployeeByEmail: (email) => employees.find(e => e.email.toLowerCase() === email.toLowerCase()),
  findEmployeeById: (id) => employees.find(e => e._id === id),
  findCustomerById: (id) => customers.find(c => c._id === id),

  addCall: (call) => {
    callHistory.unshift(call);
    return call;
  },

  updateCallStatus: (callId, status, timestamp) => {
    const call = callHistory.find(c => c.callId === callId);
    if (call) {
      call.status = status;
      if (status === 'CALLING') call.callingAt = timestamp;
      if (status === 'RINGING') call.ringingAt = timestamp;
      if (status === 'CONNECTED') call.connectedAt = timestamp;
      if (['COMPLETED', 'FAILED', 'MISSED', 'REJECTED', 'BUSY', 'NO_ANSWER'].includes(status)) {
        call.endedAt = timestamp;
      }
    }
    return call;
  },

  finalizeCall: (callId, data) => {
    const call = callHistory.find(c => c.callId === callId);
    if (call) {
      call.status = data.status || 'COMPLETED';
      call.endedAt = data.endedAt || new Date();
      call.durationSeconds = data.durationSeconds || 0;

      const secs = call.durationSeconds;
      if (secs < 60) call.durationFormatted = `${secs}s`;
      else call.durationFormatted = `${Math.floor(secs / 60)}m ${secs % 60}s`;

      if (data.callNotes) call.callNotes = data.callNotes;
      if (data.disposition) call.disposition = data.disposition;

      // Update customer stats
      const customer = customers.find(c => c._id === call.customer._id.toString());
      if (customer) {
        customer.totalCalls += 1;
        customer.lastCalledAt = new Date();
      }
    }
    return call;
  }
};
