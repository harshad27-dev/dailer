const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Employee = require('../models/Employee');
const mockDb = require('../utils/mockDb');

const auth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: { code: 'NO_TOKEN', message: 'Access token is required' }
      });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    let employee;
    
    // Check if MongoDB is connected
    if (mongoose.connection.readyState === 1) {
      employee = await Employee.findById(decoded.id);
    } else {
      // Fallback to Mock DB
      employee = mockDb.findEmployeeById(decoded.id);
    }

    if (!employee) {
      return res.status(401).json({
        success: false,
        error: { code: 'INVALID_TOKEN', message: 'Employee not found' }
      });
    }

    if (employee.isActive === false) {
      return res.status(403).json({
        success: false,
        error: { code: 'ACCOUNT_DISABLED', message: 'Account is disabled' }
      });
    }

    req.employee = employee;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: { code: 'TOKEN_EXPIRED', message: 'Token has expired' }
      });
    }
    return res.status(401).json({
      success: false,
      error: { code: 'INVALID_TOKEN', message: 'Invalid token' }
    });
  }
};

module.exports = auth;
