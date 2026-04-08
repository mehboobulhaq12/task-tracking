# Stable Deployment Plan

This app should be deployed in two pieces:

1. Frontend:
   - static files on `https://theeffect3.com/tasktracker`
2. Backend:
   - stable Node host on `https://tracker-api.theeffect3.com/tasktracker`

This architecture avoids the unstable tunnel setup and keeps the app compatible
with SQLite sessions and Google sign-in.

## 1. Deploy backend

Recommended target: Render web service with persistent disk.

Files already prepared:

- `render.yaml`
- `Dockerfile`
- `deploy/backend.env.example`

Required backend env vars:

- `APP_BASE_PATH=/tasktracker`
- `DATA_DIR=/var/data`
- `APP_ALLOWED_ORIGINS=https://theeffect3.com,https://www.theeffect3.com`
- `COOKIE_SAME_SITE=Lax`
- `COOKIE_SECURE=true`
- `GOOGLE_AUTH_CLIENT_ID`
- `GOOGLE_AUTH_CLIENT_SECRET`
- `GOOGLE_SHEETS_SPREADSHEET_ID=16FSsGORxcgv0SIpfhv5SzYRiqfUNpekdGzOICLHpDB0`
- `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON`

After deploy, verify:

- `/tasktracker/api/health`
- `/tasktracker/api/auth/session`

## 2. Add backend domain

Attach a stable subdomain to the backend service:

- `tracker-api.theeffect3.com`

Once attached, the backend base URL should be:

- `https://tracker-api.theeffect3.com/tasktracker`

## 3. Build static frontend

Run:

```bash
APP_BASE_PATH=/tasktracker \
APP_PUBLIC_API_ORIGIN=https://tracker-api.theeffect3.com \
npm run build:static
```

Output folder:

- `deploy/dist/tasktracker`

## 4. Upload static frontend to Hostinger

Upload everything inside:

- `deploy/dist/tasktracker`

into the Hostinger folder:

- `/tasktracker/`

That upload contains:

- `index.html`
- `.htaccess`
- `css/`
- `js/`
- `images/`
- `icons/`
- `manifest.json`
- `sw.js`

## 5. Google sign-in production setup

In Google Cloud Console for the existing OAuth client:

Add JavaScript origins:

- `https://theeffect3.com`
- `https://www.theeffect3.com`

No frontend tunnel URL should be used in production.

## 6. Google Sheets sync production setup

Use a service account, not the current local OAuth token.

Steps:

1. Create a Google service account with Sheets API enabled
2. Share the sheet with the service account email:
   - `https://docs.google.com/spreadsheets/d/16FSsGORxcgv0SIpfhv5SzYRiqfUNpekdGzOICLHpDB0/edit?gid=0#gid=0`
3. Put the JSON into:
   - `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON`

## 7. Final live checks

Frontend:

- `https://theeffect3.com/tasktracker/`

Backend:

- `https://tracker-api.theeffect3.com/tasktracker/api/health`

Auth:

- email signup
- email login
- Google sign-in

Data:

- new user appears in SQLite
- `syncUserToSheets(...)` returns `true`
