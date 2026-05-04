const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

const PORT = Number(process.env.PORT || 3000);
const AUTH_SECRET = process.env.AUTH_SECRET || "dev-secret-change-me";
const DATA_ROOT =
  process.env.DATA_DIR ||
  process.env.RAILWAY_VOLUME_MOUNT_PATH ||
  path.join(__dirname, "data");
const DB_PATH = process.env.DB_PATH || path.join(DATA_ROOT, "team-task-manager.sqlite");
const PUBLIC_DIR = path.join(__dirname, "public");

const STATUSES = ["todo", "in_progress", "review", "done"];
const PRIORITIES = ["low", "medium", "high", "urgent"];
const ROLES = ["admin", "member"];

fs.mkdirSync(DATA_ROOT, { recursive: true });
const db = new DatabaseSync(DB_PATH);

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function initDatabase() {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      deadline TEXT,
      owner_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_members (
      project_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      added_by INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (project_id, user_id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      assignee_id INTEGER,
      creator_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
      due_date TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
  `);
}

initDatabase();

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  });
  res.end(body);
}

function noContent(res) {
  res.writeHead(204, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  });
  res.end();
}

function sendError(res, error) {
  if (error instanceof HttpError) {
    return json(res, error.status, {
      error: error.message,
      details: error.details,
    });
  }
  console.error(error);
  return json(res, 500, { error: "Something went wrong." });
}

function assert(condition, status, message, details) {
  if (!condition) {
    throw new HttpError(status, message, details);
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";

    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new HttpError(413, "Request body is too large."));
        req.destroy();
      }
    });

    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, "Request body must be valid JSON."));
      }
    });

    req.on("error", reject);
  });
}

function cleanText(body, field, options = {}) {
  const { required = false, min = 0, max = 255, label = field } = options;
  const raw = body[field];

  if (raw === undefined || raw === null || raw === "") {
    assert(!required, 400, `${label} is required.`);
    return "";
  }

  assert(typeof raw === "string", 400, `${label} must be text.`);
  const value = raw.trim();
  assert(value.length >= min, 400, `${label} must be at least ${min} characters.`);
  assert(value.length <= max, 400, `${label} must be ${max} characters or fewer.`);
  return value;
}

function cleanEmail(body) {
  const email = cleanText(body, "email", { required: true, max: 180, label: "Email" }).toLowerCase();
  assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 400, "Email is invalid.");
  return email;
}

function cleanPassword(body) {
  const password = body.password;
  assert(typeof password === "string", 400, "Password is required.");
  assert(password.length >= 8, 400, "Password must be at least 8 characters.");
  assert(password.length <= 200, 400, "Password must be 200 characters or fewer.");
  return password;
}

function cleanDate(body, field, label) {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === "") return null;
  assert(typeof raw === "string", 400, `${label} must be a date.`);
  assert(/^\d{4}-\d{2}-\d{2}$/.test(raw), 400, `${label} must use YYYY-MM-DD format.`);
  const parsed = new Date(`${raw}T00:00:00Z`);
  assert(!Number.isNaN(parsed.getTime()), 400, `${label} is invalid.`);
  return raw;
}

function cleanChoice(body, field, allowed, fallback, label) {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === "") return fallback;
  assert(typeof raw === "string", 400, `${label} is invalid.`);
  assert(allowed.includes(raw), 400, `${label} must be one of: ${allowed.join(", ")}.`);
  return raw;
}

function cleanId(value, label) {
  const id = Number(value);
  assert(Number.isInteger(id) && id > 0, 400, `${label} is invalid.`);
  return id;
}

function now() {
  return new Date().toISOString();
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function hashPassword(password) {
  const iterations = 120000;
  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256").toString("base64url");
  return `pbkdf2$${iterations}$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  const [scheme, iterationsText, salt, hash] = stored.split("$");
  if (scheme !== "pbkdf2") return false;
  const iterations = Number(iterationsText);
  if (!Number.isInteger(iterations) || !salt || !hash) return false;
  const candidate = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256").toString("base64url");
  const expectedBuffer = Buffer.from(hash);
  const candidateBuffer = Buffer.from(candidate);
  return expectedBuffer.length === candidateBuffer.length && crypto.timingSafeEqual(expectedBuffer, candidateBuffer);
}

function base64urlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function hmac(value) {
  return crypto.createHmac("sha256", AUTH_SECRET).update(value).digest("base64url");
}

function signToken(user) {
  const header = base64urlJson({ alg: "HS256", typ: "JWT" });
  const payload = base64urlJson({
    sub: user.id,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
  });
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${hmac(unsigned)}`;
}

function verifyToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const unsigned = `${parts[0]}.${parts[1]}`;
  const expected = hmac(unsigned);
  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(parts[2]);
  if (expectedBuffer.length !== actualBuffer.length) return null;
  if (!crypto.timingSafeEqual(expectedBuffer, actualBuffer)) return null;

  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!payload.sub || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    created_at: row.created_at,
  };
}

function getUserById(id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}

function getAuthenticatedUser(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  assert(match, 401, "Authentication required.");
  const payload = verifyToken(match[1]);
  assert(payload, 401, "Session expired or invalid.");
  const user = getUserById(payload.sub);
  assert(user, 401, "Session user no longer exists.");
  return user;
}

function isGlobalAdmin(user) {
  return user.role === "admin";
}

function getProject(projectId) {
  return db
    .prepare(
      `SELECT p.*, u.name AS owner_name, u.email AS owner_email
       FROM projects p
       JOIN users u ON u.id = p.owner_id
       WHERE p.id = ?`
    )
    .get(projectId);
}

function getProjectAccess(projectId, user) {
  const project = getProject(projectId);
  assert(project, 404, "Project not found.");

  const membership = db
    .prepare("SELECT * FROM project_members WHERE project_id = ? AND user_id = ?")
    .get(projectId, user.id);
  const canRead = isGlobalAdmin(user) || Boolean(membership);
  const canManage = isGlobalAdmin(user) || project.owner_id === user.id || membership?.role === "admin";

  return { project, membership, canRead, canManage };
}

function requireProjectRead(projectId, user) {
  const access = getProjectAccess(projectId, user);
  assert(access.canRead, 403, "You do not have access to this project.");
  return access;
}

function requireProjectManage(projectId, user) {
  const access = getProjectAccess(projectId, user);
  assert(access.canManage, 403, "Only admins can manage this project.");
  return access;
}

function userIsProjectMember(projectId, userId) {
  return Boolean(
    db.prepare("SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?").get(projectId, userId)
  );
}

function listAccessibleProjectIds(user) {
  const rows = isGlobalAdmin(user)
    ? db.prepare("SELECT id FROM projects ORDER BY created_at DESC").all()
    : db.prepare("SELECT project_id AS id FROM project_members WHERE user_id = ?").all(user.id);
  return rows.map((row) => row.id);
}

function normalizeProject(row) {
  const taskCount = row.task_count || 0;
  const doneCount = row.done_count || 0;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    deadline: row.deadline,
    owner_id: row.owner_id,
    owner_name: row.owner_name,
    owner_email: row.owner_email,
    my_role: row.my_role || null,
    created_at: row.created_at,
    member_count: row.member_count || 0,
    task_count: taskCount,
    done_count: doneCount,
    overdue_count: row.overdue_count || 0,
    progress: taskCount ? Math.round((doneCount / taskCount) * 100) : 0,
  };
}

function listProjects(user) {
  const base = `
    SELECT
      p.*,
      owner.name AS owner_name,
      owner.email AS owner_email,
      pm.role AS my_role,
      (SELECT COUNT(*) FROM project_members WHERE project_id = p.id) AS member_count,
      (SELECT COUNT(*) FROM tasks WHERE project_id = p.id) AS task_count,
      (SELECT COUNT(*) FROM tasks WHERE project_id = p.id AND status = 'done') AS done_count,
      (
        SELECT COUNT(*)
        FROM tasks
        WHERE project_id = p.id
          AND due_date IS NOT NULL
          AND due_date < ?
          AND status != 'done'
      ) AS overdue_count
    FROM projects p
    JOIN users owner ON owner.id = p.owner_id
    LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
  `;

  const params = [today(), user.id];
  const where = isGlobalAdmin(user)
    ? ""
    : "WHERE p.id IN (SELECT project_id FROM project_members WHERE user_id = ?)";
  if (!isGlobalAdmin(user)) params.push(user.id);

  return db
    .prepare(`${base} ${where} ORDER BY p.created_at DESC`)
    .all(...params)
    .map(normalizeProject);
}

function normalizeMember(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    global_role: row.global_role,
    project_role: row.project_role,
    joined_at: row.joined_at,
  };
}

function listMembers(projectId, user) {
  requireProjectRead(projectId, user);
  return db
    .prepare(
      `SELECT
        u.id,
        u.name,
        u.email,
        u.role AS global_role,
        pm.role AS project_role,
        pm.created_at AS joined_at
      FROM project_members pm
      JOIN users u ON u.id = pm.user_id
      WHERE pm.project_id = ?
      ORDER BY CASE pm.role WHEN 'admin' THEN 0 ELSE 1 END, u.name`
    )
    .all(projectId)
    .map(normalizeMember);
}

function taskSelectSql() {
  return `
    SELECT
      t.*,
      p.name AS project_name,
      assignee.name AS assignee_name,
      assignee.email AS assignee_email,
      creator.name AS creator_name
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    LEFT JOIN users assignee ON assignee.id = t.assignee_id
    JOIN users creator ON creator.id = t.creator_id
  `;
}

function normalizeTask(row) {
  const day = today();
  return {
    id: row.id,
    project_id: row.project_id,
    project_name: row.project_name,
    title: row.title,
    description: row.description,
    assignee_id: row.assignee_id,
    assignee_name: row.assignee_name,
    assignee_email: row.assignee_email,
    creator_id: row.creator_id,
    creator_name: row.creator_name,
    status: row.status,
    priority: row.priority,
    due_date: row.due_date,
    created_at: row.created_at,
    updated_at: row.updated_at,
    completed_at: row.completed_at,
    is_overdue: Boolean(row.due_date && row.due_date < day && row.status !== "done"),
  };
}

function getTask(taskId) {
  const task = db.prepare(`${taskSelectSql()} WHERE t.id = ?`).get(taskId);
  return task ? normalizeTask(task) : null;
}

function listTasks(user, filters = {}) {
  const params = [];
  const clauses = [];

  if (filters.project_id) {
    requireProjectRead(filters.project_id, user);
    clauses.push("t.project_id = ?");
    params.push(filters.project_id);
  } else if (!isGlobalAdmin(user)) {
    const ids = listAccessibleProjectIds(user);
    if (!ids.length) return [];
    clauses.push(`t.project_id IN (${ids.map(() => "?").join(", ")})`);
    params.push(...ids);
  }

  if (filters.status) {
    assert(STATUSES.includes(filters.status), 400, "Status filter is invalid.");
    clauses.push("t.status = ?");
    params.push(filters.status);
  }

  if (filters.mine) {
    clauses.push("t.assignee_id = ?");
    params.push(user.id);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `${taskSelectSql()}
       ${where}
       ORDER BY
         CASE t.status
           WHEN 'todo' THEN 0
           WHEN 'in_progress' THEN 1
           WHEN 'review' THEN 2
           ELSE 3
         END,
         CASE t.priority
           WHEN 'urgent' THEN 0
           WHEN 'high' THEN 1
           WHEN 'medium' THEN 2
           ELSE 3
         END,
         COALESCE(t.due_date, '9999-12-31') ASC,
         t.created_at DESC`
    )
    .all(...params);

  return rows.map(normalizeTask);
}

function requireTaskAccess(taskId, user) {
  const task = getTask(taskId);
  assert(task, 404, "Task not found.");
  const access = requireProjectRead(task.project_id, user);
  return { task, access };
}

function createSignup(body) {
  const name = cleanText(body, "name", { required: true, min: 2, max: 80, label: "Name" });
  const email = cleanEmail(body);
  const password = cleanPassword(body);
  const existing = db.prepare("SELECT 1 FROM users WHERE email = ?").get(email);
  assert(!existing, 409, "An account with this email already exists.");

  const userCount = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  const role = userCount === 0 ? "admin" : "member";
  const result = db
    .prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)")
    .run(name, email, hashPassword(password), role);
  const user = getUserById(Number(result.lastInsertRowid));
  return { token: signToken(user), user: publicUser(user) };
}

function login(body) {
  const email = cleanEmail(body);
  const password = cleanPassword(body);
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  assert(user && verifyPassword(password, user.password_hash), 401, "Email or password is incorrect.");
  return { token: signToken(user), user: publicUser(user) };
}

function createProject(body, user) {
  assert(isGlobalAdmin(user), 403, "Only admins can create projects.");
  const name = cleanText(body, "name", { required: true, min: 2, max: 120, label: "Project name" });
  const description = cleanText(body, "description", { max: 1000, label: "Description" });
  const deadline = cleanDate(body, "deadline", "Deadline");

  db.exec("BEGIN");
  try {
    const result = db
      .prepare("INSERT INTO projects (name, description, deadline, owner_id) VALUES (?, ?, ?, ?)")
      .run(name, description, deadline, user.id);
    const projectId = Number(result.lastInsertRowid);
    db.prepare("INSERT INTO project_members (project_id, user_id, role, added_by) VALUES (?, ?, 'admin', ?)")
      .run(projectId, user.id, user.id);
    db.exec("COMMIT");
    return normalizeProject(
      db
        .prepare(
          `SELECT
             p.*,
             owner.name AS owner_name,
             owner.email AS owner_email,
             'admin' AS my_role,
             1 AS member_count,
             0 AS task_count,
             0 AS done_count,
             0 AS overdue_count
           FROM projects p
           JOIN users owner ON owner.id = p.owner_id
           WHERE p.id = ?`
        )
        .get(projectId)
    );
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function updateProject(projectId, body, user) {
  requireProjectManage(projectId, user);
  const fields = {};
  if (Object.prototype.hasOwnProperty.call(body, "name")) {
    fields.name = cleanText(body, "name", { required: true, min: 2, max: 120, label: "Project name" });
  }
  if (Object.prototype.hasOwnProperty.call(body, "description")) {
    fields.description = cleanText(body, "description", { max: 1000, label: "Description" });
  }
  if (Object.prototype.hasOwnProperty.call(body, "deadline")) {
    fields.deadline = cleanDate(body, "deadline", "Deadline");
  }
  assert(Object.keys(fields).length, 400, "No project fields were provided.");

  const assignments = Object.keys(fields).map((field) => `${field} = ?`).join(", ");
  db.prepare(`UPDATE projects SET ${assignments} WHERE id = ?`).run(...Object.values(fields), projectId);
  return listProjects(user).find((project) => project.id === projectId);
}

function deleteProject(projectId, user) {
  requireProjectManage(projectId, user);
  db.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
  return { ok: true };
}

function addMember(projectId, body, user) {
  requireProjectManage(projectId, user);
  const userId = cleanId(body.user_id, "User");
  const role = cleanChoice(body, "role", ROLES, "member", "Role");
  const targetUser = getUserById(userId);
  assert(targetUser, 404, "User not found.");

  db.prepare(
    `INSERT INTO project_members (project_id, user_id, role, added_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`
  ).run(projectId, userId, role, user.id);

  return listMembers(projectId, user);
}

function removeMember(projectId, userId, user) {
  const access = requireProjectManage(projectId, user);
  assert(access.project.owner_id !== userId, 400, "Project owner cannot be removed.");

  const targetMembership = db
    .prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
    .get(projectId, userId);
  assert(targetMembership, 404, "Project member not found.");

  if (targetMembership.role === "admin") {
    const adminCount = db
      .prepare("SELECT COUNT(*) AS count FROM project_members WHERE project_id = ? AND role = 'admin'")
      .get(projectId).count;
    assert(adminCount > 1, 400, "A project needs at least one admin.");
  }

  db.prepare("DELETE FROM project_members WHERE project_id = ? AND user_id = ?").run(projectId, userId);
  return listMembers(projectId, user);
}

function createTask(body, user) {
  const projectId = cleanId(body.project_id, "Project");
  requireProjectManage(projectId, user);
  const title = cleanText(body, "title", { required: true, min: 2, max: 160, label: "Task title" });
  const description = cleanText(body, "description", { max: 1500, label: "Description" });
  const assigneeId = body.assignee_id ? cleanId(body.assignee_id, "Assignee") : null;
  const status = cleanChoice(body, "status", STATUSES, "todo", "Status");
  const priority = cleanChoice(body, "priority", PRIORITIES, "medium", "Priority");
  const dueDate = cleanDate(body, "due_date", "Due date");

  if (assigneeId) {
    assert(getUserById(assigneeId), 404, "Assignee not found.");
    assert(userIsProjectMember(projectId, assigneeId), 400, "Assignee must be a member of this project.");
  }

  const completedAt = status === "done" ? now() : null;
  const result = db
    .prepare(
      `INSERT INTO tasks
        (project_id, title, description, assignee_id, creator_id, status, priority, due_date, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(projectId, title, description, assigneeId, user.id, status, priority, dueDate, completedAt);

  return getTask(Number(result.lastInsertRowid));
}

function updateTask(taskId, body, user) {
  const { task, access } = requireTaskAccess(taskId, user);
  const isAssignee = task.assignee_id === user.id;
  const canManage = access.canManage;
  assert(canManage || isAssignee, 403, "You can update only tasks assigned to you.");

  if (!canManage) {
    const allowed = Object.keys(body).every((field) => field === "status");
    assert(allowed, 403, "Members can update only task status.");
  }

  const fields = {};
  if (Object.prototype.hasOwnProperty.call(body, "title")) {
    fields.title = cleanText(body, "title", { required: true, min: 2, max: 160, label: "Task title" });
  }
  if (Object.prototype.hasOwnProperty.call(body, "description")) {
    fields.description = cleanText(body, "description", { max: 1500, label: "Description" });
  }
  if (Object.prototype.hasOwnProperty.call(body, "assignee_id")) {
    fields.assignee_id = body.assignee_id ? cleanId(body.assignee_id, "Assignee") : null;
    if (fields.assignee_id) {
      assert(getUserById(fields.assignee_id), 404, "Assignee not found.");
      assert(userIsProjectMember(task.project_id, fields.assignee_id), 400, "Assignee must be a project member.");
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "status")) {
    fields.status = cleanChoice(body, "status", STATUSES, task.status, "Status");
    fields.completed_at = fields.status === "done" ? now() : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, "priority")) {
    fields.priority = cleanChoice(body, "priority", PRIORITIES, task.priority, "Priority");
  }
  if (Object.prototype.hasOwnProperty.call(body, "due_date")) {
    fields.due_date = cleanDate(body, "due_date", "Due date");
  }
  assert(Object.keys(fields).length, 400, "No task fields were provided.");

  fields.updated_at = now();
  const assignments = Object.keys(fields).map((field) => `${field} = ?`).join(", ");
  db.prepare(`UPDATE tasks SET ${assignments} WHERE id = ?`).run(...Object.values(fields), taskId);
  return getTask(taskId);
}

function deleteTask(taskId, user) {
  const { access } = requireTaskAccess(taskId, user);
  assert(access.canManage, 403, "Only admins can delete tasks.");
  db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
  return { ok: true };
}

function listUsers(user) {
  assert(isGlobalAdmin(user), 403, "Only admins can view all users.");
  return db
    .prepare("SELECT id, name, email, role, created_at FROM users ORDER BY created_at DESC")
    .all()
    .map(publicUser);
}

function updateUserRole(userId, body, user) {
  assert(isGlobalAdmin(user), 403, "Only admins can update roles.");
  const role = cleanChoice(body, "role", ROLES, null, "Role");
  assert(role, 400, "Role is required.");
  const target = getUserById(userId);
  assert(target, 404, "User not found.");

  if (target.role === "admin" && role !== "admin") {
    const adminCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count;
    assert(adminCount > 1, 400, "The app needs at least one admin.");
  }

  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
  return publicUser(getUserById(userId));
}

function dashboard(user) {
  const projects = listProjects(user);
  const tasks = listTasks(user);
  const statusCounts = Object.fromEntries(STATUSES.map((status) => [status, 0]));
  const day = today();
  const soon = addDays(7);

  for (const task of tasks) {
    statusCounts[task.status] += 1;
  }

  const overdue = tasks.filter((task) => task.is_overdue);
  const dueSoon = tasks
    .filter((task) => task.due_date && task.due_date >= day && task.due_date <= soon && task.status !== "done")
    .slice(0, 8);

  return {
    stats: {
      projects: projects.length,
      tasks: tasks.length,
      overdue: overdue.length,
      done: statusCounts.done,
      in_progress: statusCounts.in_progress + statusCounts.review,
    },
    status_counts: statusCounts,
    overdue_tasks: overdue.slice(0, 8),
    due_soon: dueSoon,
    projects: projects.slice(0, 8),
  };
}

async function handleApi(req, res, url) {
  if (req.method === "OPTIONS") return noContent(res);
  if (req.method === "GET" && url.pathname === "/api/health") {
    return json(res, 200, { ok: true, database: path.basename(DB_PATH) });
  }

  try {
    if (req.method === "POST" && url.pathname === "/api/auth/signup") {
      return json(res, 201, createSignup(await readJson(req)));
    }
    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      return json(res, 200, login(await readJson(req)));
    }

    const user = getAuthenticatedUser(req);

    if (req.method === "GET" && url.pathname === "/api/me") {
      return json(res, 200, { user: publicUser(user) });
    }
    if (req.method === "GET" && url.pathname === "/api/dashboard") {
      return json(res, 200, dashboard(user));
    }
    if (req.method === "GET" && url.pathname === "/api/users") {
      return json(res, 200, { users: listUsers(user) });
    }

    const userRoleMatch = url.pathname.match(/^\/api\/users\/(\d+)\/role$/);
    if (userRoleMatch && req.method === "PATCH") {
      return json(res, 200, { user: updateUserRole(cleanId(userRoleMatch[1], "User"), await readJson(req), user) });
    }

    if (req.method === "GET" && url.pathname === "/api/projects") {
      return json(res, 200, { projects: listProjects(user) });
    }
    if (req.method === "POST" && url.pathname === "/api/projects") {
      return json(res, 201, { project: createProject(await readJson(req), user) });
    }

    const projectMatch = url.pathname.match(/^\/api\/projects\/(\d+)$/);
    if (projectMatch) {
      const projectId = cleanId(projectMatch[1], "Project");
      if (req.method === "GET") {
        const access = requireProjectRead(projectId, user);
        const project = listProjects(user).find((item) => item.id === access.project.id) || normalizeProject(access.project);
        return json(res, 200, { project });
      }
      if (req.method === "PATCH") {
        return json(res, 200, { project: updateProject(projectId, await readJson(req), user) });
      }
      if (req.method === "DELETE") {
        return json(res, 200, deleteProject(projectId, user));
      }
    }

    const projectMembersMatch = url.pathname.match(/^\/api\/projects\/(\d+)\/members$/);
    if (projectMembersMatch) {
      const projectId = cleanId(projectMembersMatch[1], "Project");
      if (req.method === "GET") {
        return json(res, 200, { members: listMembers(projectId, user) });
      }
      if (req.method === "POST") {
        return json(res, 200, { members: addMember(projectId, await readJson(req), user) });
      }
    }

    const projectMemberMatch = url.pathname.match(/^\/api\/projects\/(\d+)\/members\/(\d+)$/);
    if (projectMemberMatch && req.method === "DELETE") {
      const projectId = cleanId(projectMemberMatch[1], "Project");
      const userId = cleanId(projectMemberMatch[2], "User");
      return json(res, 200, { members: removeMember(projectId, userId, user) });
    }

    if (req.method === "GET" && url.pathname === "/api/tasks") {
      const filters = {
        project_id: url.searchParams.get("project_id") ? cleanId(url.searchParams.get("project_id"), "Project") : null,
        status: url.searchParams.get("status") || null,
        mine: url.searchParams.get("mine") === "true",
      };
      return json(res, 200, { tasks: listTasks(user, filters) });
    }
    if (req.method === "POST" && url.pathname === "/api/tasks") {
      return json(res, 201, { task: createTask(await readJson(req), user) });
    }

    const taskMatch = url.pathname.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch) {
      const taskId = cleanId(taskMatch[1], "Task");
      if (req.method === "GET") {
        const { task } = requireTaskAccess(taskId, user);
        return json(res, 200, { task });
      }
      if (req.method === "PATCH") {
        return json(res, 200, { task: updateTask(taskId, await readJson(req), user) });
      }
      if (req.method === "DELETE") {
        return json(res, 200, deleteTask(taskId, user));
      }
    }

    return json(res, 404, { error: "Route not found." });
  } catch (error) {
    return sendError(res, error);
  }
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
};

function serveStatic(req, res, pathname) {
  if (!["GET", "HEAD"].includes(req.method)) {
    res.writeHead(405);
    return res.end("Method not allowed");
  }

  const safePath = decodeURIComponent(pathname.split("?")[0]);
  const requested = safePath === "/" ? "index.html" : safePath.replace(/^\/+/, "");
  let filePath = path.resolve(PUBLIC_DIR, requested);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, "index.html");
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes[ext] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": contentType });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/")) {
    return handleApi(req, res, url);
  }
  return serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`Team Task Manager running at http://localhost:${PORT}`);
  console.log(`SQLite database: ${DB_PATH}`);
});
