/**
 * Seed Script — Populates MongoDB with sample employees and customers
 * Run: node src/seed.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Employee = require('./models/Employee');
const Customer = require('./models/Customer');

const employees = [
  {
    employeeId: 'EMP001',
    name: 'Harshad',
    email: 'harshad@crm.com',
    password: 'password123',
    phone: '9959456647',
    role: 'admin',
    department: 'Sales'
  },
  {
    employeeId: 'EMP002',
    name: 'Priya Sharma',
    email: 'priya@crm.com',
    password: 'password123',
    phone: '9876543210',
    role: 'sales_executive',
    department: 'Sales'
  },
  {
    employeeId: 'EMP003',
    name: 'Rahul Verma',
    email: 'rahul@crm.com',
    password: 'password123',
    phone: '9123456789',
    role: 'manager',
    department: 'Sales'
  }
];

async function seed() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crm_click_to_call');
    console.log('Connected to MongoDB');

    // Clear existing data
    await Employee.deleteMany({});
    await Customer.deleteMany({});
    console.log('Cleared existing data');

    // Create employees
    const createdEmployees = [];
    for (const emp of employees) {
      const created = await Employee.create(emp);
      createdEmployees.push(created);
      console.log(`✓ Employee: ${created.name} (${created.email})`);
    }

    const harshad = createdEmployees[0];
    const priya = createdEmployees[1];

    // Create customers
    const customers = [
      {
        customerId: 'CUST001',
        name: 'John Miller',
        email: 'john@techcorp.com',
        phone: '9985141299',
        company: 'TechCorp Solutions',
        designation: 'CTO',
        source: 'website',
        status: 'lead',
        assignedTo: harshad._id,
        tags: ['premium', 'tech'],
        address: { city: 'Hyderabad', state: 'Telangana', country: 'India' }
      },
      {
        customerId: 'CUST002',
        name: 'Sarah Johnson',
        email: 'sarah@innovate.io',
        phone: '9959456647',
        company: 'Innovate.io',
        designation: 'CEO',
        source: 'referral',
        status: 'prospect',
        assignedTo: harshad._id,
        tags: ['startup', 'high-value'],
        address: { city: 'Bangalore', state: 'Karnataka', country: 'India' }
      },
      {
        customerId: 'CUST003',
        name: 'Rajesh Kumar',
        email: 'rajesh@megaind.com',
        phone: '9551234567',
        company: 'Mega Industries',
        designation: 'Managing Director',
        source: 'cold_call',
        status: 'customer',
        assignedTo: harshad._id,
        tags: ['enterprise'],
        address: { city: 'Mumbai', state: 'Maharashtra', country: 'India' }
      },
      {
        customerId: 'CUST004',
        name: 'Anita Desai',
        email: 'anita@cloudserve.in',
        phone: '9443216789',
        company: 'CloudServe India',
        designation: 'VP Engineering',
        source: 'social_media',
        status: 'lead',
        assignedTo: priya._id,
        tags: ['cloud', 'enterprise'],
        address: { city: 'Chennai', state: 'Tamil Nadu', country: 'India' }
      },
      {
        customerId: 'CUST005',
        name: 'Mike Chen',
        email: 'mike@globaltech.com',
        phone: '9332145678',
        company: 'GlobalTech',
        designation: 'Product Manager',
        source: 'walk_in',
        status: 'prospect',
        assignedTo: priya._id,
        tags: ['international'],
        address: { city: 'Delhi', state: 'Delhi', country: 'India' }
      },
      {
        customerId: 'CUST006',
        name: 'Lisa Patel',
        email: 'lisa@finserv.com',
        phone: '9221098765',
        company: 'FinServ Solutions',
        designation: 'Director of Operations',
        source: 'referral',
        status: 'customer',
        assignedTo: harshad._id,
        tags: ['finance', 'premium'],
        address: { city: 'Pune', state: 'Maharashtra', country: 'India' }
      },
      {
        customerId: 'CUST007',
        name: 'David Wilson',
        email: 'david@nextgen.io',
        phone: '9667890123',
        company: 'NextGen Systems',
        designation: 'Head of IT',
        source: 'website',
        status: 'lead',
        assignedTo: harshad._id,
        tags: ['IT', 'mid-market'],
        address: { city: 'Hyderabad', state: 'Telangana', country: 'India' }
      },
      {
        customerId: 'CUST008',
        name: 'Priyanka Reddy',
        email: 'priyanka@shopease.in',
        phone: '9998877665',
        company: 'ShopEase India',
        designation: 'Founder',
        source: 'social_media',
        status: 'prospect',
        assignedTo: priya._id,
        tags: ['ecommerce', 'startup'],
        address: { city: 'Visakhapatnam', state: 'Andhra Pradesh', country: 'India' }
      }
    ];

    for (const cust of customers) {
      const created = await Customer.create(cust);
      console.log(`✓ Customer: ${created.name} (${created.phone}) → Assigned to ${cust.assignedTo.equals(harshad._id) ? 'Harshad' : 'Priya'}`);
    }

    console.log('');
    console.log('╔═══════════════════════════════════════════════╗');
    console.log('║           Seed Complete ✓                     ║');
    console.log('╠═══════════════════════════════════════════════╣');
    console.log('║  Employees: 3                                ║');
    console.log('║  Customers: 8                                ║');
    console.log('╠═══════════════════════════════════════════════╣');
    console.log('║  Login Credentials:                          ║');
    console.log('║  ─────────────────                           ║');
    console.log('║  harshad@crm.com  / password123 (admin)      ║');
    console.log('║  priya@crm.com    / password123 (sales)      ║');
    console.log('║  rahul@crm.com    / password123 (manager)    ║');
    console.log('╚═══════════════════════════════════════════════╝');

    process.exit(0);
  } catch (error) {
    console.error('Seed error:', error);
    process.exit(1);
  }
}

seed();
