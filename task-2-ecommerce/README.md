# Task 2 — E-Commerce Web Application (Slab 2, Task 1)

Full-stack e-commerce web application built with Node.js REST APIs, SQLite (`node:sqlite`), HMAC-SHA256 JWT + scrypt authentication, and a responsive single-page frontend.

## Features
- **Authentication & RBAC**: Registration, sign-in, password hashing (`scrypt`), and customer/admin role enforcement.
- **Storefront**: Search, category filter, price range filter, sorting, and live stock indicators.
- **Shopping Cart & Transactional Orders**: Persistent SQLite cart, stock validation, atomic order checkout, and order history.
- **Admin Dashboard**: Create/edit/delete products and manage customer order statuses (`pending`, `processing`, `shipped`, `delivered`, `cancelled`).

## Demo Accounts
- **Customer**: `customer@novamart.dev` / `Customer@123`
- **Admin**: `admin@novamart.dev` / `Admin@123`

## Run & Test
```bash
npm test
npm start
# Open http://localhost:3002
```
