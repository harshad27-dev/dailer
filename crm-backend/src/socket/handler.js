const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Employee = require('../models/Employee');
const CallHistory = require('../models/CallHistory');
const mockDb = require('../utils/mockDb');

// Connection map: employeeId (string) → { mobile: socket, crm: socket }
const connectionMap = new Map();

module.exports = function setupSocket(io) {
  // Expose connectionMap on io for route access
  io.connectionMap = connectionMap;

  // ── Socket Authentication Middleware ──
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      const deviceType = socket.handshake.auth.deviceType || 'crm';

      if (!token) {
        return next(new Error('Authentication token required'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      
      let employee;
      if (mongoose.connection.readyState === 1) {
        employee = await Employee.findById(decoded.id);
      } else {
        employee = mockDb.findEmployeeById(decoded.id);
      }

      if (!employee) {
        return next(new Error('Employee not found'));
      }

      socket.employeeId = decoded.id;
      socket.employeeName = employee.name;
      socket.deviceType = deviceType;
      next();
    } catch (err) {
      console.error('Socket auth error:', err.message);
      next(new Error('Authentication failed'));
    }
  });

  // ── Connection Handler ──
  io.on('connection', (socket) => {
    const { employeeId, employeeName, deviceType } = socket;
    console.log(`🔌 Connected: ${employeeName} (${deviceType}) [${socket.id}]`);

    // Store connection
    if (!connectionMap.has(employeeId)) {
      connectionMap.set(employeeId, {});
    }
    const conn = connectionMap.get(employeeId);
    conn[deviceType] = socket;

    // Join employee-specific room
    socket.join(`employee:${employeeId}`);

    // Notify other devices about this connection
    if (deviceType === 'mobile') {
      // Tell all CRM clients that this employee's mobile is online
      io.emit('employee:online', {
        employeeId,
        employeeName,
        deviceType: 'mobile'
      });

      // Update employee's mobileConnected status
      Employee.findByIdAndUpdate(employeeId, { mobileConnected: true }).catch(() => {});
    }

    if (deviceType === 'crm') {
      // Tell the CRM if mobile is already connected
      if (conn.mobile) {
        socket.emit('employee:mobile_status', { connected: true });
      }
    }

    // ────────────────────────────────────────
    // CALL EVENTS
    // ────────────────────────────────────────

    // Mobile accepted the call request
    socket.on('call:accepted', async (data) => {
      console.log(`📞 Call accepted: ${data.callId} by ${employeeName}`);
      const crmSocket = connectionMap.get(employeeId)?.crm;
      if (crmSocket) crmSocket.emit('call:accepted', data);

      // Update DB
      if (mongoose.connection.readyState === 1) {
        await CallHistory.findOneAndUpdate(
          { callId: data.callId },
          { status: 'CALLING', callingAt: new Date() }
        ).catch(() => {});
      } else {
        mockDb.updateCallStatus(data.callId, 'CALLING', new Date());
      }
    });

    // Mobile rejected the call
    socket.on('call:rejected', async (data) => {
      console.log(`❌ Call rejected: ${data.callId} by ${employeeName}`);
      const crmSocket = connectionMap.get(employeeId)?.crm;
      if (crmSocket) crmSocket.emit('call:rejected', data);

      if (mongoose.connection.readyState === 1) {
        await CallHistory.findOneAndUpdate(
          { callId: data.callId },
          { status: 'REJECTED', endedAt: new Date() }
        ).catch(() => {});
      } else {
        mockDb.updateCallStatus(data.callId, 'REJECTED', new Date());
      }
    });

    // Call state changed (CALLING → RINGING → CONNECTED)
    socket.on('call:state_change', async (data) => {
      console.log(`📞 State: ${data.callId} → ${data.state}`);
      const crmSocket = connectionMap.get(employeeId)?.crm;
      if (crmSocket) crmSocket.emit('call:state_change', data);

      // Update DB with state and timestamp
      const update = { status: data.state };
      if (data.state === 'RINGING') update.ringingAt = data.timestamp || new Date();
      if (data.state === 'CONNECTED') update.connectedAt = data.timestamp || new Date();

      if (mongoose.connection.readyState === 1) {
        await CallHistory.findOneAndUpdate({ callId: data.callId }, update).catch(() => {});
      } else {
        mockDb.updateCallStatus(data.callId, data.state, data.timestamp || new Date());
      }
    });

    // Call ended
    socket.on('call:ended', async (data) => {
      console.log(`📞 Call ended: ${data.callId} | Duration: ${data.durationSeconds}s | Status: ${data.status}`);
      const crmSocket = connectionMap.get(employeeId)?.crm;
      if (crmSocket) crmSocket.emit('call:ended', data);

      // Format duration
      const secs = data.durationSeconds || 0;
      let durationFormatted = `${secs}s`;
      if (secs >= 60) {
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        durationFormatted = `${m}m ${s}s`;
      }

      if (mongoose.connection.readyState === 1) {
        await CallHistory.findOneAndUpdate(
          { callId: data.callId },
          {
            status: data.status || 'COMPLETED',
            endedAt: data.endedAt || new Date(),
            durationSeconds: secs,
            durationFormatted
          }
        ).catch(() => {});
      } else {
        mockDb.finalizeCall(data.callId, {
          status: data.status || 'COMPLETED',
          endedAt: data.endedAt || new Date(),
          durationSeconds: secs
        });
      }
    });

    // CRM cancelled a pending call
    socket.on('call:cancelled', async (data) => {
      console.log(`🚫 Call cancelled: ${data.callId}`);
      const mobileSocket = connectionMap.get(employeeId)?.mobile;
      if (mobileSocket) mobileSocket.emit('call:cancelled', data);

      if (mongoose.connection.readyState === 1) {
        await CallHistory.findOneAndUpdate(
          { callId: data.callId },
          { status: 'CANCELLED', endedAt: new Date() }
        ).catch(() => {});
      } else {
        mockDb.updateCallStatus(data.callId, 'CANCELLED', new Date());
      }
    });

    // Call controls (forwarded to CRM for status display)
    socket.on('call:hold', (data) => {
      const crmSocket = connectionMap.get(employeeId)?.crm;
      if (crmSocket) crmSocket.emit('call:hold', data);
    });

    socket.on('call:resume', (data) => {
      const crmSocket = connectionMap.get(employeeId)?.crm;
      if (crmSocket) crmSocket.emit('call:resume', data);
    });

    socket.on('call:mute', (data) => {
      const crmSocket = connectionMap.get(employeeId)?.crm;
      if (crmSocket) crmSocket.emit('call:mute', data);
    });

    // ────────────────────────────────────────
    // DISCONNECT
    // ────────────────────────────────────────
    socket.on('disconnect', () => {
      console.log(`🔌 Disconnected: ${employeeName} (${deviceType})`);
      const conn = connectionMap.get(employeeId);
      if (conn) {
        if (conn[deviceType]?.id === socket.id) {
          delete conn[deviceType];
        }
        if (!conn.mobile && !conn.crm) {
          connectionMap.delete(employeeId);
        }
      }

      if (deviceType === 'mobile') {
        io.emit('employee:offline', { employeeId, employeeName });
        Employee.findByIdAndUpdate(employeeId, { mobileConnected: false }).catch(() => {});
      }
    });
  });
};
