# DigiTech Fitness & Wellness Lab

Gym management system for the Ishiara Branch.

## Upgrade branch
This branch contains the first PostgreSQL-backed application foundation. It is not deployed to the live Render service.

## Foundation features
- PostgreSQL-backed member records and payments
- Separate registration fee and session charge payment entries
- Daily, weekly and monthly session package expiry calculation
- Admin login using hashed passwords and server-side sessions
- Dashboard totals, member search and session package status
- Attendance check-in, duplicate open-check-in prevention and check-out
- Responsive orange, black and white interface

## Render environment variables
Set these in Render Environment settings; never commit real values:
- DATABASE_URL: connection string for the Render PostgreSQL database
- SESSION_SECRET: random secret with at least 32 characters
- ADMIN_USERNAME: initial administrator username
- ADMIN_PASSWORD: initial administrator password, at least 12 characters
- NODE_ENV=production

The first administrator is created only when the admins table is empty and both admin environment variables are present. There is no hardcoded default password.

## Database safety
Tables are created using additive CREATE TABLE IF NOT EXISTS statements. No production database migration or deployment has been run from this branch. Test against a separate staging database first.

## Run locally
Install dependencies with npm install, set environment variables, then run npm start.

## Payment SMS confirmations
- After a payment is committed to PostgreSQL, the app prepares a confirmation SMS for the member's saved phone number.
- Greeting and closing are selected using Kenya time (Africa/Nairobi): morning 05:00–11:59, afternoon 12:00–16:59, evening 17:00–19:59, and night 20:00–04:59.
- SMS delivery status is stored in the `sms_logs` table. A payment remains recorded even if SMS delivery fails.
- Configure `AT_USERNAME` and `AT_API_KEY` in the Render service Environment settings. `AT_SENDER_ID` is optional and must be approved by the provider.
- Do not place API keys in GitHub, source files, or chat. Test with your own phone number before enabling member notifications.
