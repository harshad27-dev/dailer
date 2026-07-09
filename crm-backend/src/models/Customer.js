const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema({
  customerId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    lowercase: true,
    trim: true
  },
  phone: {
    type: String,
    required: true,
    index: true
  },
  alternatePhone: String,
  company: {
    type: String,
    trim: true
  },
  designation: String,
  address: {
    street: String,
    city: String,
    state: String,
    pincode: String,
    country: { type: String, default: 'India' }
  },
  source: {
    type: String,
    enum: ['website', 'referral', 'cold_call', 'social_media', 'walk_in', 'other'],
    default: 'other'
  },
  status: {
    type: String,
    enum: ['lead', 'prospect', 'customer', 'churned'],
    default: 'lead',
    index: true
  },
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Employee',
    index: true
  },
  tags: [String],
  notes: String,
  totalCalls: {
    type: Number,
    default: 0
  },
  lastCalledAt: Date
}, {
  timestamps: true
});

module.exports = mongoose.model('Customer', customerSchema);
