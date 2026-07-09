const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Employee = require('../models/Employee');
const mockDb = require('../utils/mockDb');
const auth = require('../middleware/auth');
const bcrypt = require('bcryptjs');

const router = express.Router();

// ── POST /api/auth/login ──
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: { code: 'MISSING_FIELDS', message: 'Email and password are required' }
      });
    }

    let employee;
    let isMatch = false;

    // Check if MongoDB is connected
    if (mongoose.connection.readyState === 1) {
      // Find employee with password field
      employee = await Employee.findOne({ email }).select('+password');
      if (employee) {
        isMatch = await employee.comparePassword(password);
      }
    } else {
      // Fallback to Mock DB
      employee = mockDb.findEmployeeByEmail(email);
      if (employee) {
        isMatch = bcrypt.compareSync(password, employee.passwordHash);
      }
    }

    if (!employee || !isMatch) {
      return res.status(401).json({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }
      });
    }

    // Generate JWT
    const token = jwt.sign(
      { id: employee._id, employeeId: employee.employeeId, role: employee.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.json({
      success: true,
      data: {
        token,
        employee: {
          _id: employee._id,
          employeeId: employee.employeeId,
          name: employee.name,
          email: employee.email,
          phone: employee.phone,
          role: employee.role,
          department: employee.department
        }
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Login failed' }
    });
  }
});

// ── GET /api/auth/me ──
router.get('/me', auth, async (req, res) => {
  res.json({
    success: true,
    data: { employee: req.employee }
  });
});

module.exports = router;
