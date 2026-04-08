# Effect3 AI - Task Tracker PWA 🚀

> **Close 5 clients in 10 days.** A hyper-focused task tracking web app built for the Effect3 AI launch campaign.

![Theme](https://img.shields.io/badge/theme-black%20%26%20orange-ff6b00) ![Platform](https://img.shields.io/badge/platform-Mac%20%26%20Mobile-success) ![PWA](https://img.shields.io/badge/PWA-installable-blue)

## Features

- **🏢 Workspace Foundation** — Personal or team workspace onboarding, workspace switcher, invite codes, and role-aware shell
- **🏠 Premium SaaS Shell** — Home, My Tasks, Projects, Calendar, Inbox, Workspace, and Meeting Notes navigation
- **📊 Dashboard / Home** — Real-time countdown, progress tracking, daily tasks at a glance
- **📋 Task Management** — Categories: Content, LinkedIn, Reddit, Instagram, Facebook, Lead Gen, with workspace-aware task ownership columns
- **🤝 Client Pipeline** — Track prospects through your sales funnel (Prospect → Closed)
- **⚡ Productivity Monitor** — Track active apps, filter productive vs. distracting time
- **📱 Apple Reminders** — Auto-sync tasks to Apple Reminders (macOS)
- **📅 Google Calendar** — Sync tasks as calendar events with reminders
- **🔔 Push Notifications** — Browser notifications for task reminders
- **📱 PWA** — Install on your phone's home screen for native app experience
- **🎨 Black & Orange Theme** — Minimalistic, distraction-free UI

## Quick Start

```bash
# Install dependencies
npm install

# Start the server
npm start

# Open in browser
open http://localhost:3000
```

If you want the same local SaaS-shaped route used in deployment planning:

```bash
APP_BASE_PATH=/tasktracker HOST=127.0.0.1 PORT=4231 npm start
open http://localhost:4231/tasktracker/
```

## SaaS Foundation Notes

- New signups create a personal workspace automatically
- Authenticated users now receive `activeWorkspace`, `workspaces`, and `onboardingCompleted` in the session payload
- If onboarding is incomplete, the app shows a focused workspace onboarding flow before opening the main shell
- Team workspaces can be created after signup and switched from the sidebar workspace switcher
- Workspace invites already support email invites, shareable links, and join codes at the API layer

## Top-Level Sections

- `Home`
- `My Tasks`
- `Projects`
- `Calendar`
- `Inbox`
- `Workspace`
- `Meeting Notes`

The current branch implements the premium shell and workspace foundation first. Projects, Calendar, Inbox, and Meeting Notes are intentionally structured as polished SaaS sections with placeholder surfaces while later tracks add their full collaboration systems.

## Production Deployment Shape

For `theeffect3.com/tasktracker`, use this architecture:

1. Static frontend on the main website path:
   - `/tasktracker`
2. Stable Node backend on a real Node host:
   - example: `https://tracker-api.theeffect3.com/tasktracker`

The current Hostinger shared hosting setup should not be used as a reverse proxy to a tunnel. It is not reliable enough for authentication flows.

### Backend env

Use `deploy/backend.env.example` as the template for production env vars.

Important vars:

- `APP_BASE_PATH=/tasktracker`
- `APP_ALLOWED_ORIGINS=https://theeffect3.com,https://www.theeffect3.com`
- `COOKIE_SAME_SITE=Lax`
- `COOKIE_SECURE=true`
- `GOOGLE_AUTH_CLIENT_ID`
- `GOOGLE_AUTH_CLIENT_SECRET`
- `GOOGLE_SHEETS_SPREADSHEET_ID`
- `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON`

### Build the static frontend

```bash
APP_BASE_PATH=/tasktracker \
APP_PUBLIC_API_ORIGIN=https://tracker-api.theeffect3.com \
npm run build:static
```

Output:

- `deploy/dist/tasktracker`

Upload everything from that folder into your Hostinger `/tasktracker/` directory.

### Google sign-in

Google sign-in is already implemented in the app, but the Google OAuth client must allow the production frontend origin.

Add this JavaScript origin in Google Cloud Console:

- `https://theeffect3.com`

If you serve the frontend from another origin, add that too.

### Google Sheets sync

Google Sheets sync is implemented, but production should use a service account instead of the current local OAuth token.

Required steps:

1. Create a Google service account with Sheets API enabled
2. Share this sheet with the service account email:
   - `https://docs.google.com/spreadsheets/d/16FSsGORxcgv0SIpfhv5SzYRiqfUNpekdGzOICLHpDB0/edit?gid=0#gid=0`
3. Set `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON` on the backend

Without that, the tracker will continue using SQLite only and Sheets sync will return `false`.

## Install as PWA (Phone)

1. Open `http://your-mac-ip:3000` on your phone's browser
2. **Safari (iOS)**: Tap Share → "Add to Home Screen"
3. **Chrome (Android)**: Tap menu → "Install app"

## Google Calendar Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a project → Enable **Google Calendar API**
3. Create **OAuth 2.0 credentials** (Web application)
4. Set redirect URI to `http://localhost:3000/api/calendar/callback`
5. Download `credentials.json` → place in project root
6. Connect via Settings page in the app

## Apple Reminders

- Works automatically on macOS
- Creates an "Effect3 Tasks" list in Apple Reminders
- Click "Connect & Sync" in Settings

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Backend | Node.js + Express |
| Database | SQLite (better-sqlite3) |
| Frontend | Vanilla HTML/CSS/JS |
| PWA | Service Worker + Manifest |
| Calendar | Google Calendar API |
| Reminders | AppleScript (macOS) |

## Keyboard Shortcuts

- `Cmd/Ctrl + N` — New task
- `Esc` — Close modal

## Project Structure

```
├── server.js           # Express server
├── db/database.js      # SQLite database & schema
├── routes/
│   ├── tasks.js        # Task CRUD API
│   ├── goals.js        # Client pipeline API
│   ├── reminders.js    # Reminders & Apple integration
│   ├── calendar.js     # Google Calendar integration
│   └── productivity.js # Productivity tracking API
├── public/
│   ├── index.html      # Single-page app
│   ├── manifest.json   # PWA manifest
│   ├── sw.js           # Service Worker
│   ├── css/style.css   # Black & orange theme
│   ├── js/api.js       # API client
│   └── js/app.js       # Main application logic
└── package.json
```

---

**Built for [Effect3 AI](https://theeffect3.com)** — Close 5 clients. 10 days. No excuses. 🔥
