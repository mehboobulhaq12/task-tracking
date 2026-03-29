# Effect3 AI - Task Tracker PWA 🚀

> **Close 5 clients in 10 days.** A hyper-focused task tracking web app built for the Effect3 AI launch campaign.

![Theme](https://img.shields.io/badge/theme-black%20%26%20orange-ff6b00) ![Platform](https://img.shields.io/badge/platform-Mac%20%26%20Mobile-success) ![PWA](https://img.shields.io/badge/PWA-installable-blue)

## Features

- **📊 Dashboard** — Real-time countdown, progress tracking, daily tasks at a glance
- **📋 Task Management** — Categories: Content, LinkedIn, Reddit, Instagram, Facebook, Lead Gen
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
