# CRM Click-to-Call — Trial Version

A complete CRM Click-to-Call system that uses the Android device's SIM card to place normal GSM calls. This trial version runs entirely in the browser with a Mobile Simulator.

## Architecture

```
Desktop CRM (React + TypeScript + Tailwind)
     ↓ POST /api/calls/start
Backend (Node.js + Express + Socket.IO + MongoDB)
     ↓ Socket.IO event: call:new
Mobile Simulator (or React Native app)
     ↓ Android Telecom Framework (production)
SIM Card → Carrier → Customer Phone
```

## Quick Start

### 1. Start MongoDB (Docker)
```bash
docker run -d --name crm-mongodb -p 27017:27017 -v crm-mongo-data:/data/db mongo:7
```

### 2. Seed Database
```bash
cd crm-backend
npm run seed
```

### 3. Start Backend
```bash
cd crm-backend
npm start
```

### 4. Start CRM
```bash
cd crm-desktop
npm run dev
```

### 5. Test the Full Flow
1. Open **CRM**: http://localhost:5173
2. Open **Mobile Simulator**: http://localhost:4000/mobile (in a separate tab/window)
3. Login on both with: `harshad@crm.com` / `password123`
4. The CRM sidebar should show **Mobile: Online** (green)
5. Click **CALL** on any customer in the CRM
6. Watch the Mobile Simulator receive the call and simulate the GSM flow

## Login Credentials

| Email | Password | Role |
|-------|----------|------|
| harshad@crm.com | password123 | Admin |
| priya@crm.com | password123 | Sales Executive |
| rahul@crm.com | password123 | Manager |

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /api/auth/login | Login |
| GET | /api/auth/me | Current user |
| GET | /api/customers | List customers |
| POST | /api/calls/start | Initiate call |
| POST | /api/calls/end | End call |
| GET | /api/calls/history | Call history |
| GET | /api/calls/stats | Call statistics |
| GET | /api/calls/active | Active calls |

## Socket.IO Events

| Event | Direction | Description |
|-------|-----------|-------------|
| call:new | Server → Mobile | New call from CRM |
| call:accepted | Mobile → Server → CRM | Call accepted |
| call:rejected | Mobile → Server → CRM | Call rejected |
| call:state_change | Mobile → Server → CRM | State: CALLING/RINGING/CONNECTED |
| call:ended | Mobile → Server → CRM | Call ended with duration |
| call:cancelled | CRM → Server → Mobile | CRM cancelled pending call |
| employee:online | Server → All | Mobile device connected |
| employee:offline | Server → All | Mobile device disconnected |
