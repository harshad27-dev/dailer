require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');
const connectDB = require('./src/config/db');
const setupSocket = require('./src/socket/handler');

const app = express();
const server = http.createServer(app);

// ── Socket.IO Server ──
const io = new Server(server, {
  cors: {
    origin: ['http://localhost:5173', 'http://localhost:3000', 'http://localhost:4000'],
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true
  }
});

// ── Middleware ──
app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:3000', 'http://localhost:4000'],
  credentials: true
}));
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(morgan('dev'));
app.use(express.json());

// ── Serve Mobile Simulator ──
app.use('/mobile', express.static(path.join(__dirname, 'public', 'mobile')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ── Make io accessible to routes ──
app.set('io', io);

// ── API Routes ──
app.use('/api/auth', require('./src/routes/auth'));
app.use('/api/calls', require('./src/routes/calls'));
app.use('/api/customers', require('./src/routes/customers'));

// ── Health Check ──
app.get('/api/health', (req, res) => {
  const connections = io.connectionMap || new Map();
  res.json({
    success: true,
    server: 'CRM Click-to-Call Backend',
    version: '1.0.0-trial',
    uptime: process.uptime(),
    connectedDevices: connections.size
  });
});

// ── Global Error Handler ──
app.use((err, req, res, next) => {
  console.error('Error:', err.message);
  res.status(err.statusCode || 500).json({
    success: false,
    error: {
      code: err.code || 'SERVER_ERROR',
      message: err.message || 'Internal server error'
    }
  });
});

// ── Setup Socket.IO ──
setupSocket(io);

// ── Start Server ──
const PORT = process.env.PORT || 4000;

connectDB().then(() => {
  server.listen(PORT, () => {
    console.log('');
    console.log('╔══════════════════════════════════════════════════╗');
    console.log('║       CRM Click-to-Call Backend — Trial         ║');
    console.log('╠══════════════════════════════════════════════════╣');
    console.log(`║  Server:     http://localhost:${PORT}              ║`);
    console.log(`║  Mobile Sim: http://localhost:${PORT}/mobile       ║`);
    console.log('║  CRM:        http://localhost:5173              ║');
    console.log('╠══════════════════════════════════════════════════╣');
    console.log('║  Database:   Connected ✓                       ║');
    console.log('╚══════════════════════════════════════════════════╝');
    console.log('');
  });
}).catch(err => {
  console.error('MongoDB connection failed:', err.message);
  console.log('Starting server without database...');
  server.listen(PORT, () => {
    console.log(`Server on port ${PORT} (NO DATABASE — run MongoDB first)`);
  });
});
