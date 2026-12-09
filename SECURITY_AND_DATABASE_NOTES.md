# Safe upgrade notes

## Secrets
- Never commit `.env` or production credentials.
- Rotate `SESSION_SECRET` in the Render service environment because a tracked `.env` file was present in the repository history.
- Keep production credentials only in Render Environment settings.
- Removing `.env` from this branch does not erase it from Git history; rotation is required.

## Database safety
- Do not run schema changes against the production database until a backup exists and the current schema and data have been inspected.
- Confirm the Render `DATABASE_URL` points to the intended PostgreSQL database.
- Take a verified backup before migrations or data imports.
- Test migrations against a separate staging database first.

## Current code review findings
- The root `server.js` stores members in a process-local array; this is not durable across restarts.
- The public registration and login JavaScript currently use browser `localStorage` and a hardcoded demo admin credential.
- Several route files refer to JSON files under `data/`, but the repository tree must be checked for those files and for the server mount configuration before enabling those routes.
- Existing PostgreSQL modules are present but the root server entry point currently does not load them.

## Deployment
- Keep the live Render service on the current default branch until the upgrade is reviewed and tested.
- Configure a separate staging service and staging database before testing the upgrade.
