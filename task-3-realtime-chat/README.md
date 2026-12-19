# Task 3 — Real-Time Chat & Collaboration Application (Slab 2, Task 4)

Full-stack real-time chat application built with Node.js REST APIs, a zero-dependency RFC 6455 WebSocket server, SQLite (`node:sqlite`), and a responsive messaging UI.

## Features
- **Authentication**: Account registration, login, and JWT session validation.
- **User Discovery & Conversations**: Search users, start 1-on-1 direct messages, or create group collaboration channels.
- **Real-Time WebSockets**: Instant message delivery, live online/offline presence indicators, typing alerts, and read receipts (`Sent` / `Seen`).
- **Authorization & Persistence**: Conversation membership checks on both REST and WebSocket endpoints, with SQLite message history.

## Demo Accounts
- `aarav@pulsechat.dev` / `Pulse@123`
- `priya@pulsechat.dev` / `Pulse@123`
- `kabir@pulsechat.dev` / `Pulse@123`

## Run & Test
```bash
npm test
npm start
# Open http://localhost:3003
```
