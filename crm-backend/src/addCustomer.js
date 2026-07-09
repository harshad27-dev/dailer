/**
 * One-off: add a single customer without wiping existing data.
 * Run: node src/addCustomer.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Employee = require('./models/Employee');
const Customer = require('./models/Customer');

async function run() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crm_click_to_call');

  const phone = '8686070044';
  const existing = await Customer.findOne({ phone });
  if (existing) {
    console.log(`Customer with phone ${phone} already exists: ${existing.name} (${existing.customerId})`);
    await mongoose.disconnect();
    return;
  }

  const harshad = await Employee.findOne({ email: 'harshad@crm.com' });
  const count = await Customer.countDocuments({});
  const customerId = 'CUST' + String(count + 1).padStart(3, '0');

  const customer = await Customer.create({
    customerId,
    name: 'Ajay Sagar',
    phone,
    status: 'lead',
    source: 'other',
    assignedTo: harshad ? harshad._id : undefined,
  });

  console.log(`✓ Added customer: ${customer.name} (${customer.phone}) → ${customer.customerId}, assigned to ${harshad ? harshad.name : 'unassigned'}`);
  await mongoose.disconnect();
}

run().catch((err) => { console.error(err); process.exit(1); });
