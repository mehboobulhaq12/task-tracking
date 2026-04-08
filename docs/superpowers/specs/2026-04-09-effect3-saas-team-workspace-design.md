# Effect3 SaaS Team Workspace Design

## Goal

Turn Effect3 Task Tracker into a premium multi-tenant SaaS for:

- solo founders and freelancers
- internal teams
- agencies
- enterprise-style workspaces

The product stays personal-first for day-to-day execution, while adding a premium collaborative project workspace, time planning, leadership visibility, and client-facing progress views.

This scope is too large for a single implementation pass, so the product is designed as one final architecture that will be built in implementation tracks.

## Product Principles

- Personal-first: users should first understand what they need to do now.
- Projects as collaboration hub: all multi-person coordination lives in Projects.
- Organized, never messy: information architecture must separate execution, collaboration, time, and communication.
- Premium feel: dashboards, client views, and project controls should feel polished and intentional.
- Multi-tenant by default: all workspace data must be isolated by workspace.
- Permission-driven: owners and admins decide who can create, assign, and manage.
- Support both solo and team use: every new signup can use the app alone, but the same system must scale to teams.

## Core Product Model

### Workspace Types

The system supports two workspace modes:

1. Personal workspace
   - created for solo founders, freelancers, and individuals
   - simplest experience
   - private tasks, calendar, reminders, notes, and productivity

2. Team workspace
   - created for companies and teams
   - includes org structure, projects, assignments, meetings, and client portal
   - supports multiple users with hierarchy and role permissions

### Signup And Onboarding

Every user signs up and lands in onboarding.

Onboarding flow:

1. company or brand name
2. choose setup type:
   - setting up for myself
   - setting up for a team
3. if personal:
   - create personal workspace immediately
4. if team:
   - create team workspace
   - ask employee count
   - ask a few light org questions
   - offer quick setup to generate starter hierarchy

The hierarchy is not fully built during signup. The system gathers only basic setup during onboarding, then opens guided workspace setup afterward.

### Team Joining

Team workspace members can join through:

- email invitation
- invite link
- join code

## Roles And Permissions

### Base Roles

- owner
- admin
- manager
- team lead
- senior contributor
- employee
- client

### Permission Model

Permissions are not hardcoded purely by title. Owner or admin grants who can:

- create projects
- edit projects
- assign tasks
- update deadlines
- post announcements
- invite members
- manage meetings
- access leadership views

This allows the workspace to match different company structures.

### Personal Contact Naming

Each user can assign their own saved label to another user.

Examples:

- Boss
- Lead
- Senior
- Client POC
- Intern

This is a viewer-specific alias only. Notifications and UI labels render using the saved alias for that viewer.

## Information Architecture

Top-level product structure:

- Home
- My Tasks
- Projects
- Calendar
- Inbox
- Workspace
- Meeting Notes

Client Portal exists as a restricted, project-scoped read-only experience, not as the main team workspace UI.

## Home

### Personal / Employee Home

Home is a role-aware summary page and remains personal-first.

Employee home includes:

- tasks assigned directly by hierarchy
- project tasks assigned to the user
- upcoming deadlines
- reminders
- today’s meetings
- new notifications
- requests from teammates
- announcements
- active productivity summary

### Leadership Home

Owners, admins, managers, and team leads get a leadership dashboard layer inside Home.

Leadership views include:

1. Today Overview
   - who is working today
   - who is active now
   - current focus
   - overdue work
   - tasks due within three days
   - blockers and help requests
   - upcoming meetings
   - active hours today
   - planned vs actual effort

2. Team Board
   - one card per employee
   - current status
   - current task
   - project name
   - active hours
   - overdue count
   - next deadline
   - blocker flag

3. Workload / Capacity View
   - overloaded users
   - underloaded users
   - idle users
   - deadline pressure
   - task count
   - active hour distribution

4. Project Birdview
   - project health
   - progress percentage
   - completed, pending, incomplete, and blocked work
   - who is blocking whom
   - at-risk deadlines
   - client-facing status

5. Assignment Command Center
   - assign task from Home without opening a full project
   - select assignee
   - link to project or keep personal
   - set deadline
   - set priority
   - set reminder rule

## My Tasks

My Tasks is the user’s execution center.

Views:

- All Tasks
- By Category
- Today
- Upcoming
- Assigned By Others
- My Own Tasks
- Completed

### Task Sources

My Tasks shows:

- direct assignments from boss, manager, team lead, senior, or other permitted assigners
- project tasks assigned to the user
- self-created tasks

### Bulk Add

Users can add multiple tasks at once.

After input, the app asks:

- is this one task with sub-steps
- or multiple separate tasks

Outcomes:

- one task with checklist items
- or bulk-created separate tasks

### Bulk Edit

Users can bulk-update their own tasks:

- due date
- reminder timing
- category
- priority

### Deadline Control Rules

For self-created tasks:

- user can edit deadline

For tasks assigned by hierarchy:

- user cannot directly change deadline
- user can:
  - request deadline change
  - request clarification
  - mark blocked
  - ask for help

### Presentation Rules

Assigned tasks should visibly show who assigned them, using the viewer’s saved personal alias when available.

## Projects

Projects is the premium collaboration workspace.

First action:

- Create Project

Each project contains:

- Overview
- Board / Kanban
- Table View
- Timeline View
- Birdview / Executive View
- Blockers
- Announcements
- Chat
- Members

### Project Overview

The project overview page is the single place leaders, contributors, and approved stakeholders can understand current progress.

It shows:

- project status
- progress percentage
- completed tasks
- pending tasks
- incomplete tasks
- blocked tasks
- who is blocking whom
- current active members
- upcoming deadlines
- upcoming meetings
- recent announcements
- help requests
- recent activity

### Task Behavior In Projects

Project leads can:

- create tasks
- assign tasks
- update status
- set priority
- set deadlines
- set reminders

When a project task is assigned to a user:

- it appears in the project
- it also appears automatically in the assignee’s My Tasks
- the user gets an in-app notification
- if applicable, it is included in reminders and calendar sync

### Views

Project views include:

- Kanban board for workflow status
- Table view for dense operational management
- Timeline view for deadlines and sequencing
- Birdview for leaders and executives

These views should feel comparable in usefulness to premium project tools while staying simpler and more structured.

### Blockers

Projects must explicitly support blockers.

Blocker view includes:

- blocked tasks
- blocking person
- blocked person
- reason
- time blocked
- urgency

### Help Requests

Users can request help from another teammate within a project.

This appears in:

- project help state
- recipient notifications
- project overview
- requester context

### Announcements

Managers, team leads, or other permitted users can post project announcements for:

- deadline changes
- client feedback
- leadership feedback
- scope changes
- status requests
- update requests

### Project Chat

Each project has a dedicated chat channel.

Requirements:

- project-scoped discussion history
- searchable
- retains documented project context
- users can convert a message or line into a task
- task creation from chat supports assignment during creation

## Calendar

Calendar is its own top-level section.

It is the time-planning center for:

- personal events
- team meetings
- deadlines
- reminders
- invites
- Google Calendar sync
- Apple Reminders sync

### App-Owned Calendar

The app has its own calendar as the internal source of truth.

Users can:

- create personal events
- create reminders
- create availability blocks

Leaders and permitted roles can:

- create team meetings
- add users to events
- attach meetings to projects

### Reminder Rules

Default reminder rule for deadlines:

- warn starting three days before due date

Supported reminder timing:

- same day
- one day before
- three days before
- one hour before
- custom date and time

### Notification Rules

If a user is:

- assigned a task
- added to a meeting
- added to an event
- given a deadline

they receive:

- in-app notification
- dashboard visibility
- calendar visibility
- external sync when connected

### External Integrations

Supported integrations:

- Google Calendar
- Apple Reminders

Calendar sync is additive to the app calendar; external tools are not the primary system of record.

## Inbox

Inbox is the centralized notification and action stream.

It includes:

- new task assigned
- project invitation
- workspace invitation
- meeting invitation
- event addition
- help request
- mention
- announcement
- reminder
- request for update

Inbox must support:

- unread state
- priority state
- direct links back to relevant object

## Workspace

Workspace is where organization setup and governance live.

It includes:

- company details
- membership
- invite tools
- invite links
- join code management
- org structure setup
- departments
- reporting structure
- permission configuration
- role assignment

### Hierarchy Setup

During setup, the workspace can generate a starter org structure from:

- employee count
- departments
- role mix

After setup, the structure can be edited in a guided tree UI.

## Meeting Notes

Meeting Notes is a dedicated top-level section.

It is not buried inside Projects because notes should also work for:

- internal meetings
- one-on-ones
- project meetings
- leadership reviews
- client meetings

Requirements:

- create note collections under a meeting name
- multiple teammates can contribute notes
- notes are saved under that meeting record
- notes can be attached to associated calendar meetings
- notes remain highly organized

### Live Collaboration Feel

Meeting notes should support premium presence indicators showing who is online or contributing.

The presence behavior should feel playful and polished, not noisy or childish.

## Client Portal

The client portal is a restricted read-only experience.

Clients can only see the progress of their own project.

Clients can see:

- project progress
- milestones
- status
- timeline
- which employees are working on related project tasks

Clients cannot see:

- internal team chat
- internal task discussions
- internal employee-only work
- unrelated project information
- internal productivity or performance controls

The client experience should feel premium and intentional.

## Productivity

The product uses task plus productivity tracking.

### Current Product Direction

Use:

- task activity
- updates
- assignments
- completion state
- productivity data

to power dashboards and leadership insight.

### Productive Metrics

For users:

- active time
- focus time
- progress by task

For leaders:

- active hours
- workload
- team utilization
- deadline pressure
- who is working on what

### Accuracy Constraint

True enterprise-grade “active hours” tracking may eventually require:

- browser extension
- desktop companion app

The architecture should allow this later, but the initial product design uses the current task plus productivity model.

## Multi-Tenancy And Data Boundaries

Everything must be workspace-scoped.

Primary entities:

- users
- workspaces
- memberships
- permissions
- teams / departments
- hierarchy relationships
- projects
- project members
- tasks
- task assignments
- blockers
- help requests
- announcements
- calendar events
- reminders
- meetings
- meeting notes
- chat messages
- client portal access
- productivity records
- notifications

Every query and permission check must respect workspace and role boundaries.

## UX Direction

### Personal-First Shell

The shell should feel simple and non-technical.

The user should immediately understand:

- what needs attention
- what is mine
- what changed
- what needs action

### Premium Project Workspace

The Projects area should feel more advanced and immersive:

- richer collaboration
- better project visibility
- stronger controls
- clearer progress views

### Organized Experience

To avoid mess:

- Home = summary
- My Tasks = execution
- Projects = collaboration
- Calendar = time planning
- Inbox = action stream
- Workspace = org and permissions
- Meeting Notes = documented conversations

## Engineering Decomposition

This product is too large for a single implementation plan. It should be built as one architecture across these implementation tracks:

### Track 1: Multi-Tenant Workspace Foundation

- workspace model
- memberships
- permissions
- onboarding
- personal vs team workspace
- invite flow

### Track 2: Personal Task Workspace

- My Tasks redesign
- category views
- bulk add
- bulk edit
- assignment rules
- deadline-change requests

### Track 3: Projects Collaboration Hub

- project model
- views
- overview
- assignments
- blockers
- announcements
- help requests

### Track 4: Calendar And Reminders

- app calendar
- reminder engine
- personal events
- team meetings
- Google Calendar integration
- Apple Reminders integration

### Track 5: Leadership Dashboard

- team overview
- capacity
- activity view
- assignment command center
- birdview

### Track 6: Client Portal

- client access model
- read-only project view
- premium presentation layer

### Track 7: Meeting Notes

- meeting entity
- note collaboration
- event attachments
- meeting activity presence

### Track 8: Chat And Message-To-Task

- project chat
- searchable history
- task creation from chat
- assignment from chat

## Non-Functional Requirements

- reliable multi-user data isolation
- permission-safe actions
- clean dashboards on both desktop and laptop
- scalable routing for future SaaS hosting
- compatibility with hosted backend deployment on a stable domain
- structured notifications and reminders
- no tunnel-based production architecture

## Success Criteria

The product is successful when:

- a solo user can onboard and use the app without team complexity
- a team owner can create a workspace and invite members easily
- an employee can immediately see assigned work after login
- project collaboration feels premium and organized
- leaders can see work, capacity, and risk without micromanaging through multiple screens
- clients can view their project progress cleanly without seeing internal team operations
- reminders, deadlines, meetings, and notifications are coherent across the app
