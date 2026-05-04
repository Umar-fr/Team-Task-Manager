# Team Task Manager

A full-stack team task manager with authentication, project teams, task assignment, status tracking, dashboard analytics, REST APIs, role-based access control, and SQLite persistence.

## Features

- Signup and login with hashed passwords and signed bearer tokens
- First registered user becomes an Admin; later signups become Members
- Admins can create projects, manage teams, assign project roles, and manage all tasks
- Members can view assigned projects and update tasks assigned to them
- Project dashboard with task totals, status breakdown, overdue work, due-soon work, and progress
- REST API backed by SQLite relationships and validation
- Dependency-light Node 24 app ready for Railway

## Run locally

```bash
npm start
```

Open `http://localhost:3000`.

Useful environment variables:

```bash
PORT=3000
AUTH_SECRET=replace-with-a-long-random-secret
DATA_DIR=./data
```

## Railway deployment

1. Push this folder to a GitHub repository.
2. Create a new Railway project from that repository.
3. Set `AUTH_SECRET` to a long random value.
4. Optional: add a Railway volume for persistence. The app automatically uses `RAILWAY_VOLUME_MOUNT_PATH` when present.
5. Deploy. Railway will run `npm start` using the included `railway.json`.

## API overview

Authentication:

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `GET /api/me`

Projects and teams:

- `GET /api/projects`
- `POST /api/projects`
- `GET /api/projects/:id`
- `PATCH /api/projects/:id`
- `DELETE /api/projects/:id`
- `GET /api/projects/:id/members`
- `POST /api/projects/:id/members`
- `DELETE /api/projects/:id/members/:userId`

Tasks and dashboard:

- `GET /api/tasks`
- `POST /api/tasks`
- `GET /api/tasks/:id`
- `PATCH /api/tasks/:id`
- `DELETE /api/tasks/:id`
- `GET /api/dashboard`

Users:

- `GET /api/users`
- `PATCH /api/users/:id/role`

All protected routes use `Authorization: Bearer <token>`.
