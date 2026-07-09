const express = require('express');
const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const mockDb = require('../utils/mockDb');
const auth = require('../middleware/auth');

const router = express.Router();

// ── GET /api/customers — List all customers ──
router.get('/', auth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

    // Check if MongoDB is connected
    if (mongoose.connection.readyState === 1) {
      const filter = {};
      if (req.query.status) filter.status = req.query.status;
      if (req.query.search) {
        filter.$or = [
          { name: { $regex: req.query.search, $options: 'i' } },
          { phone: { $regex: req.query.search, $options: 'i' } },
          { company: { $regex: req.query.search, $options: 'i' } }
        ];
      }

      if (req.employee.role === 'sales_executive') {
        filter.assignedTo = req.employee._id;
      }

      const [customers, total] = await Promise.all([
        Customer.find(filter)
          .populate('assignedTo', 'name employeeId')
          .sort({ updatedAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        Customer.countDocuments(filter)
      ]);

      return res.json({
        success: true,
        data: {
          customers,
          pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
        }
      });
    } else {
      // Fallback to Mock DB
      let filtered = [...mockDb.customers];
      
      if (req.query.search) {
        const q = req.query.search.toLowerCase();
        filtered = filtered.filter(c => 
          c.name.toLowerCase().includes(q) || 
          c.phone.includes(q) || 
          (c.company && c.company.toLowerCase().includes(q))
        );
      }
      
      return res.json({
        success: true,
        data: {
          customers: filtered,
          pagination: { page: 1, limit: 50, total: filtered.length, totalPages: 1 }
        }
      });
    }
  } catch (error) {
    console.error('Get customers error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to fetch customers' }
    });
  }
});

// ── GET /api/customers/:id — Single customer detail ──
router.get('/:id', auth, async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const customer = await Customer.findById(req.params.id)
        .populate('assignedTo', 'name employeeId phone');

      if (!customer) {
        return res.status(404).json({
          success: false,
          error: { code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' }
        });
      }

      return res.json({ success: true, data: customer });
    } else {
      const customer = mockDb.findCustomerById(req.params.id);
      if (!customer) {
        return res.status(404).json({
          success: false,
          error: { code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' }
        });
      }
      return res.json({ success: true, data: customer });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to fetch customer' }
    });
  }
});

module.exports = router;
