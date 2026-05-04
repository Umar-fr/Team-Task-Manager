# Team Task Manager

A full-stack web app I built to handle team collaboration — think project management, task assignment, and role-based access, all tied together with a clean REST API and SQLite under the hood. It's been a fun project to work on and covers most of what you'd expect from a real team workflow tool.

---

## What it does

Here's a quick rundown of the main things the app supports:

- **Auth that actually works** — signup and login with properly hashed passwords and signed bearer tokens. Nothing fancy, just solid.
- **Auto role assignment** — the first person to sign up becomes an Admin. Everyone after that starts as a Member. Simple and effective for small teams.
- **Admin controls** — Admins can create projects, put together teams, assign roles within projects, and manage every task across the board.
- **Member access** — Members can see the projects they're part of and update tasks that have been assigned to them. Clean separation of concerns.
- **Project dashboard** — each project has a live dashboard showing task counts, status breakdowns, what's overdue, what's due soon, and overall progress. Really useful for a quick health check.
- **SQLite persistence** — lightweight, zero-config, and works great for this scale.
- **Railway-ready** — minimal dependencies, Node 24, and a `railway.json` already included.

---

## Deployed at Railway

Link: https://team-task-manager-production-2684.up.railway.app/

## Running it locally

```bash
npm start
```

Then open your browser and go to `http://localhost:3000`. That's it.

A few environment variables worth knowing about:

```
PORT=3000
AUTH_SECRET=replace-with-a-long-random-secret
DATA_DIR=./data
```

The `AUTH_SECRET` is the important one — swap it out for something long and random before you go anywhere near production.

---

## Deploying to Railway

1. Push this folder to a GitHub repo.
2. Create a new Railway project and point it at that repo.
3. Set `AUTH_SECRET` to a long random string in your Railway environment variables.
4. If you want data to stick around between deploys, add a Railway volume. The app will automatically pick up `RAILWAY_VOLUME_MOUNT_PATH` if it's set.
5. Hit deploy. Railway will use the included `railway.json` and run `npm start`.

---

## API Overview

All protected routes expect an `Authorization: Bearer <token>` header.

**Authentication**
- `POST /api/auth/signup`
- `POST /api/auth/login`
- `GET /api/me`

**Projects & Teams**
- `GET /api/projects`
- `POST /api/projects`
- `GET /api/projects/:id`
- `PATCH /api/projects/:id`
- `DELETE /api/projects/:id`
- `GET /api/projects/:id/members`
- `POST /api/projects/:id/members`
- `DELETE /api/projects/:id/members/:userId`

**Tasks & Dashboard**
- `GET /api/tasks`
- `POST /api/tasks`
- `GET /api/tasks/:id`
- `PATCH /api/tasks/:id`
- `DELETE /api/tasks/:id`
- `GET /api/dashboard`

**Users**
- `GET /api/users`
- `PATCH /api/users/:id/role`

---

Made with love by **Mohd Umar Farooq** ❤️
