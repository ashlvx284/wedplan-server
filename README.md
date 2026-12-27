# WedPlan — Server API

Backend REST API for WedPlan, a role-based wedding planning platform built with Express.js, MongoDB, Better Auth, JWT, and Stripe Checkout.

## Important Features
Role-based authentication & authorization (Admin, Vendor, Customer) via Better Auth + JWT
Wedding service CRUD with search, category/location filtering, and price sorting
Customer & vendor booking request workflow with duplicate-booking prevention
Admin management for users (block/unblock), services (approve/reject/delete), and transactions
Stripe Checkout & verified webhook integration for Premium Vendor subscriptions


## Tech Stack
Node.js, Express.js, MongoDB
Better Auth, JWT (jsonwebtoken)
Stripe Checkout & Webhooks


## Installation & How to Run Locally
1.Install dependencies:

   ```bash
   npm install

2. Create a .env file using .env.example and add your credentials.
3. Run the development server: npm run dev   

