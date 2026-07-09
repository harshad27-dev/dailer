const express = require('express');
const mongoose = require('mongoose');
const CallHistory = require('../models/CallHistory');
const Customer = require('../models/Customer');
const mockDb = require('../utils/mockDb');
const auth = require('../middleware/auth');

const router = express.Router();

// ── POST /api/calls/start — Initiate a call from CRM ──
router.post('/start', auth, async (req, res) => {
  try {
    const { customerId, customerPhone } = req.body;
    const employeeId = req.employee._id;

    if (!customerId) {
      return res.status(400).json({
        success: false,
        error: { code: 'MISSING_CUSTOMER', message: 'customerId is required' }
      });
    }

    // Get Socket.IO instance and connection map
    const io = req.app.get('io');
    const connectionMap = io.connectionMap || new Map();
    const employeeConn = connectionMap.get(employeeId.toString());

    // Check if employee's mobile is connected
    if (!employeeConn || !employeeConn.mobile) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'EMPLOYEE_OFFLINE',
          message: 'Your mobile device is not connected. Open the Mobile Simulator and login.'
        }
      });
    }

    // Self-heal: a user can only be on one GSM call at a time, so any lingering
    // "active" record here is stale (a prior call whose end event was lost, e.g. the
    // mobile socket dropped). Auto-close it instead of hard-blocking the next call.
    const ACTIVE_STATES = ['INITIATED', 'CALLING', 'RINGING', 'CONNECTED'];
    if (mongoose.connection.readyState === 1) {
      const closed = await CallHistory.updateMany(
        { employee: employeeId, status: { $in: ACTIVE_STATES } },
        { $set: { status: 'COMPLETED', endedAt: new Date() } }
      );
      if (closed.modifiedCount > 0) {
        console.log(`⚠️  Auto-closed ${closed.modifiedCount} stale active call(s) for ${req.employee.employeeId}`);
      }
    } else {
      mockDb.callHistory.forEach(c => {
        if (c.employee._id === employeeId.toString() && ACTIVE_STATES.includes(c.status)) {
          c.status = 'COMPLETED';
          c.endedAt = new Date();
        }
      });
    }

    // Get customer
    let customer;
    if (mongoose.connection.readyState === 1) {
      customer = await Customer.findById(customerId);
    } else {
      customer = mockDb.findCustomerById(customerId);
    }

    if (!customer) {
      return res.status(404).json({
        success: false,
        error: { code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' }
      });
    }

    // Generate unique call ID
    const callId = `CALL-${Date.now()}-${req.employee.employeeId}`;

    // Create call history record
    let call;
    const initiatedAt = new Date();

    if (mongoose.connection.readyState === 1) {
      call = await CallHistory.create({
        callId,
        employee: employeeId,
        customer: customer._id,
        customerPhone: customerPhone || customer.phone,
        employeePhone: req.employee.phone,
        status: 'INITIATED',
        initiatedAt
      });
    } else {
      call = mockDb.addCall({
        _id: `mock-call-${Date.now()}`,
        callId,
        employee: { _id: employeeId.toString(), name: req.employee.name, employeeId: req.employee.employeeId, phone: req.employee.phone },
        customer: { _id: customer._id.toString(), name: customer.name, phone: customer.phone, company: customer.company },
        customerPhone: customerPhone || customer.phone,
        employeePhone: req.employee.phone,
        direction: 'outbound',
        status: 'INITIATED',
        initiatedAt,
        createdAt: initiatedAt
      });
    }

    // Emit Socket.IO event to employee's mobile device
    employeeConn.mobile.emit('call:new', {
      callId,
      customerName: customer.name,
      customerPhone: customerPhone || customer.phone,
      customerId: customer._id.toString()
    });

    console.log(`📞 Call initiated: ${callId} | ${req.employee.name} → ${customer.name} (${customer.phone})`);

    res.status(201).json({
      success: true,
      data: {
        callId,
        status: 'INITIATED',
        customerName: customer.name,
        customerPhone: customerPhone || customer.phone,
        initiatedAt: initiatedAt
      }
    });
  } catch (error) {
    console.error('Start call error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to initiate call' }
    });
  }
});

// ── POST /api/calls/end — End a call and store metadata ──
router.post('/end', auth, async (req, res) => {
  try {
    const { callId, status, endedAt, durationSeconds, callNotes, disposition, deviceInfo } = req.body;

    if (!callId) {
      return res.status(400).json({
        success: false,
        error: { code: 'MISSING_CALL_ID', message: 'callId is required' }
      });
    }

    if (mongoose.connection.readyState === 1) {
      const call = await CallHistory.findOne({ callId });
      if (!call) {
        return res.status(404).json({
          success: false,
          error: { code: 'CALL_NOT_FOUND', message: 'Call not found' }
        });
      }

      call.status = status || 'COMPLETED';
      call.endedAt = endedAt || new Date();
      call.durationSeconds = durationSeconds || 0;
      call.durationFormatted = call.formatDuration();
      if (callNotes) call.callNotes = callNotes;
      if (disposition) call.disposition = disposition;
      if (deviceInfo) call.deviceInfo = deviceInfo;

      await call.save();

      await Customer.findByIdAndUpdate(call.customer, {
        $inc: { totalCalls: 1 },
        lastCalledAt: new Date()
      });

      return res.json({
        success: true,
        data: {
          callId: call.callId,
          status: call.status,
          durationSeconds: call.durationSeconds,
          durationFormatted: call.durationFormatted
        }
      });
    } else {
      const call = mockDb.finalizeCall(callId, {
        status, endedAt, durationSeconds, callNotes, disposition, deviceInfo
      });
      if (!call) {
        return res.status(404).json({
          success: false,
          error: { code: 'CALL_NOT_FOUND', message: 'Call not found' }
        });
      }

      return res.json({
        success: true,
        data: {
          callId: call.callId,
          status: call.status,
          durationSeconds: call.durationSeconds,
          durationFormatted: call.durationFormatted
        }
      });
    }
  } catch (error) {
    console.error('End call error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to end call' }
    });
  }
});

// ── PUT /api/calls/:callId/state — Update call state ──
router.put('/:callId/state', auth, async (req, res) => {
  try {
    const { callId } = req.params;
    const { state, timestamp } = req.body;

    const ts = timestamp ? new Date(timestamp) : new Date();

    if (mongoose.connection.readyState === 1) {
      const call = await CallHistory.findOne({ callId });
      if (!call) {
        return res.status(404).json({
          success: false,
          error: { code: 'CALL_NOT_FOUND', message: 'Call not found' }
        });
      }

      // Never resurrect a finished call. A "connected fallback" timer on the phone can
      // fire late (JS timers are frozen while the app is backgrounded during the call)
      // and would otherwise downgrade a COMPLETED call back to CONNECTED.
      const TERMINAL = ['COMPLETED', 'FAILED', 'MISSED', 'REJECTED', 'BUSY', 'NO_ANSWER'];
      const ACTIVE = ['INITIATED', 'CALLING', 'RINGING', 'CONNECTED'];
      if (TERMINAL.includes(call.status) && ACTIVE.includes(state)) {
        return res.json({ success: true, data: { callId: call.callId, status: call.status, ignored: true } });
      }

      call.status = state;
      switch (state) {
        case 'CALLING': call.callingAt = ts; break;
        case 'RINGING': call.ringingAt = ts; break;
        case 'CONNECTED': call.connectedAt = ts; break;
        case 'COMPLETED':
        case 'FAILED':
        case 'MISSED':
        case 'REJECTED':
        case 'BUSY':
        case 'NO_ANSWER':
          call.endedAt = ts;
          break;
      }
      await call.save();

      return res.json({ success: true, data: { callId: call.callId, status: call.status } });
    } else {
      const call = mockDb.updateCallStatus(callId, state, ts);
      if (!call) {
        return res.status(404).json({
          success: false,
          error: { code: 'CALL_NOT_FOUND', message: 'Call not found' }
        });
      }
      return res.json({ success: true, data: { callId: call.callId, status: call.status } });
    }
  } catch (error) {
    console.error('Update state error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to update call state' }
    });
  }
});

// ── GET /api/calls/history — Get call history (paginated) ──
router.get('/history', auth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    if (mongoose.connection.readyState === 1) {
      const filter = {};
      if (req.query.employeeId) filter.employee = req.query.employeeId;
      if (req.query.status) filter.status = req.query.status;

      if (req.employee.role === 'sales_executive') {
        filter.employee = req.employee._id;
      }

      const [calls, total] = await Promise.all([
        CallHistory.find(filter)
          .populate('employee', 'name employeeId phone')
          .populate('customer', 'name phone company')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        CallHistory.countDocuments(filter)
      ]);

      return res.json({
        success: true,
        data: {
          calls,
          pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
        }
      });
    } else {
      // Fallback mock history filtering
      let list = [...mockDb.callHistory];
      if (req.employee.role === 'sales_executive') {
        list = list.filter(c => c.employee._id === req.employee._id);
      }
      return res.json({
        success: true,
        data: {
          calls: list.slice(skip, skip + limit),
          pagination: { page, limit, total: list.length, totalPages: Math.ceil(list.length / limit) }
        }
      });
    }
  } catch (error) {
    console.error('History error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to fetch call history' }
    });
  }
});

// ── GET /api/calls/stats — Get call statistics ──
router.get('/stats', auth, async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const [totalCalls, todayCalls, completedCalls, avgDuration] = await Promise.all([
        CallHistory.countDocuments({}),
        CallHistory.countDocuments({ createdAt: { $gte: today } }),
        CallHistory.countDocuments({ status: 'COMPLETED' }),
        CallHistory.aggregate([
          { $match: { status: 'COMPLETED', durationSeconds: { $gt: 0 } } },
          { $group: { _id: null, avg: { $avg: '$durationSeconds' } } }
        ])
      ]);

      return res.json({
        success: true,
        data: {
          totalCalls,
          todayCalls,
          completedCalls,
          failedCalls: totalCalls - completedCalls,
          avgDurationSeconds: avgDuration[0]?.avg || 0
        }
      });
    } else {
      const list = mockDb.callHistory;
      const completed = list.filter(c => c.status === 'COMPLETED');
      const totalSecs = completed.reduce((acc, c) => acc + (c.durationSeconds || 0), 0);
      
      return res.json({
        success: true,
        data: {
          totalCalls: list.length,
          todayCalls: list.length, // all mock calls are today
          completedCalls: completed.length,
          failedCalls: list.length - completed.length,
          avgDurationSeconds: completed.length ? totalSecs / completed.length : 0
        }
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to fetch stats' }
    });
  }
});

// ── POST /api/calls/:callId/recording — Upload call recording binary ──
// Authenticated (native uploader sends the employee's Bearer token). callId is
// validated against a strict charset so it can never traverse out of /uploads.
router.post('/:callId/recording', auth, express.raw({ type: '*/*', limit: '50mb' }), async (req, res) => {
  try {
    const fs = require('fs');
    const path = require('path');
    const { callId } = req.params;

    // Reject anything that isn't a plain call id — blocks path traversal (`../`),
    // absolute paths, and any character that could escape the uploads directory.
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(callId)) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_CALL_ID', message: 'Invalid callId' }
      });
    }

    const uploadsDir = path.join(__dirname, '../../uploads');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const filePath = path.join(uploadsDir, `recording_${callId}.m4a`);
    fs.writeFileSync(filePath, req.body);

    const fileSize = fs.statSync(filePath).size;
    const recordingUrl = `/uploads/recording_${callId}.m4a`;
    console.log(`💾 Saved call recording: ${filePath} (${(fileSize / 1024).toFixed(1)} KB)`);

    // Update in MongoDB or Mock DB
    if (mongoose.connection.readyState === 1) {
      await CallHistory.findOneAndUpdate({ callId }, { recordingUrl }).catch(() => {});
    } else {
      const call = mockDb.callHistory.find(c => c.callId === callId);
      if (call) {
        call.recordingUrl = recordingUrl;
        if (call.callNotes) {
          call.callNotes = `[Recording Available: ${recordingUrl}]\n${call.callNotes}`;
        } else {
          call.callNotes = `[Recording Available: ${recordingUrl}]`;
        }
      }
    }

    res.json({
      success: true,
      data: {
        recordingUrl,
        fileSize
      }
    });
  } catch (error) {
    console.error('Upload recording error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to upload recording' } });
  }
});

module.exports = router;
