const STATUSES = [
  { value: "todo", label: "Todo" },
  { value: "in_progress", label: "In progress" },
  { value: "review", label: "Review" },
  { value: "done", label: "Done" },
];

const PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];

const state = {
  token: localStorage.getItem("ttm_token"),
  authMode: "login",
  view: "dashboard",
  user: null,
  dashboard: null,
  projects: [],
  users: [],
  members: [],
  tasks: [],
  selectedProjectId: null,
  taskFilters: {
    project_id: "",
    status: "",
    mine: false,
  },
};

const els = {
  toast: document.querySelector("#toast"),
  authScreen: document.querySelector("#authScreen"),
  appShell: document.querySelector("#appShell"),
  authForm: document.querySelector("#authForm"),
  authMessage: document.querySelector("#authMessage"),
  authSubmit: document.querySelector("#authSubmit"),
  nameField: document.querySelector("#nameField"),
  userRoleLabel: document.querySelector("#userRoleLabel"),
  projectCount: document.querySelector("#projectCount"),
  projectList: document.querySelector("#projectList"),
  pageTitle: document.querySelector("#pageTitle"),
  pageSubtitle: document.querySelector("#pageSubtitle"),
  currentUser: document.querySelector("#currentUser"),
  dashboardView: document.querySelector("#dashboardView"),
  projectsView: document.querySelector("#projectsView"),
  tasksView: document.querySelector("#tasksView"),
  teamView: document.querySelector("#teamView"),
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function labelFor(collection, value) {
  return collection.find((item) => item.value === value)?.label || value;
}

function formatDate(value) {
  if (!value) return "No date";
  const date = new Date(`${value}T00:00:00`);
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function initials(name) {
  return String(name || "U")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function selectedProject() {
  return state.projects.find((project) => project.id === state.selectedProjectId) || null;
}

function projectById(projectId) {
  return state.projects.find((project) => project.id === Number(projectId)) || null;
}

function canManageProjectById(projectId) {
  if (!state.user) return false;
  if (state.user.role === "admin") return true;
  const project = projectById(projectId);
  return project?.my_role === "admin";
}

function canManageSelectedProject() {
  const project = selectedProject();
  return project ? canManageProjectById(project.id) : state.user?.role === "admin";
}

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.style.borderColor = isError ? "var(--red-soft)" : "var(--border)";
  els.toast.style.color = isError ? "var(--red)" : "var(--ink)";
  els.toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => els.toast.classList.remove("show"), 2800);
}

async function api(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  const response = await fetch(path, {
    ...options,
    headers,
  });
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 401 && state.token) {
      logout(false);
    }
    throw new Error(payload.error || "Request failed.");
  }

  return payload;
}

async function boot() {
  renderAuth();
  if (!state.token) {
    showAuth();
    return;
  }

  try {
    const me = await api("/api/me");
    state.user = me.user;
    await refreshData();
    showApp();
  } catch (error) {
    logout(false);
    showAuth();
  }
}

function showAuth() {
  els.authScreen.classList.remove("hidden");
  els.appShell.classList.add("hidden");
}

function showApp() {
  els.authScreen.classList.add("hidden");
  els.appShell.classList.remove("hidden");
  render();
}

function logout(showMessage = true) {
  localStorage.removeItem("ttm_token");
  state.token = null;
  state.user = null;
  state.dashboard = null;
  state.projects = [];
  state.users = [];
  state.members = [];
  state.tasks = [];
  state.selectedProjectId = null;
  showAuth();
  if (showMessage) showToast("Logged out.");
}

async function refreshData() {
  const [dashboardPayload, projectsPayload] = await Promise.all([
    api("/api/dashboard"),
    api("/api/projects"),
  ]);

  state.dashboard = dashboardPayload;
  state.projects = projectsPayload.projects || [];

  if (state.user?.role === "admin") {
    const usersPayload = await api("/api/users");
    state.users = usersPayload.users || [];
  } else {
    state.users = [];
  }

  if (!state.projects.some((project) => project.id === state.selectedProjectId)) {
    state.selectedProjectId = state.projects[0]?.id || null;
  }

  if (state.taskFilters.project_id && !state.projects.some((project) => String(project.id) === state.taskFilters.project_id)) {
    state.taskFilters.project_id = "";
  }

  await Promise.all([loadMembers(), loadTasks()]);
}

async function loadMembers() {
  if (!state.selectedProjectId) {
    state.members = [];
    return;
  }
  const payload = await api(`/api/projects/${state.selectedProjectId}/members`);
  state.members = payload.members || [];
}

async function loadTasks() {
  const params = new URLSearchParams();
  if (state.taskFilters.project_id) params.set("project_id", state.taskFilters.project_id);
  if (state.taskFilters.status) params.set("status", state.taskFilters.status);
  if (state.taskFilters.mine) params.set("mine", "true");
  const query = params.toString();
  const payload = await api(`/api/tasks${query ? `?${query}` : ""}`);
  state.tasks = payload.tasks || [];
}

function renderAuth() {
  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.authMode === state.authMode);
  });
  els.nameField.classList.toggle("hidden", state.authMode !== "signup");
  els.authSubmit.textContent = state.authMode === "login" ? "Login" : "Create account";
  document.querySelector("#authPassword").autocomplete =
    state.authMode === "login" ? "current-password" : "new-password";
  els.authMessage.textContent = "";
}

function render() {
  if (!state.user) return;
  renderShell();
  renderDashboard();
  renderProjects();
  renderTasks();
  renderTeam();

  for (const view of ["dashboard", "projects", "tasks", "team"]) {
    document.querySelector(`#${view}View`).classList.toggle("hidden", state.view !== view);
  }
}

function renderShell() {
  const roleLabel = state.user.role === "admin" ? "Admin" : "Member";
  els.userRoleLabel.textContent = roleLabel;
  els.projectCount.textContent = state.projects.length;
  els.currentUser.innerHTML = `
    <span class="brand-mark">${escapeHtml(initials(state.user.name))}</span>
    <div>
      <strong>${escapeHtml(state.user.name)}</strong>
      <span class="compact-meta">${escapeHtml(state.user.email)}</span>
    </div>
  `;

  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === state.view);
  });

  const titles = {
    dashboard: ["Dashboard", `${state.dashboard?.stats.tasks || 0} tasks across ${state.projects.length} projects`],
    projects: ["Projects", selectedProject()?.name || "No project selected"],
    tasks: ["Tasks", state.taskFilters.project_id ? selectedProject()?.name || "Filtered project" : "All accessible tasks"],
    team: ["Team", selectedProject()?.name || "No project selected"],
  };
  els.pageTitle.textContent = titles[state.view][0];
  els.pageSubtitle.textContent = titles[state.view][1];

  els.projectList.innerHTML = state.projects.length
    ? state.projects.map(renderProjectChip).join("")
    : `<p class="empty-state">No projects yet.</p>`;
}

function renderProjectChip(project) {
  return `
    <button type="button" class="project-chip ${project.id === state.selectedProjectId ? "active" : ""}" data-select-project="${project.id}">
      <strong>${escapeHtml(project.name)}</strong>
      <span class="compact-meta">
        <span>${project.task_count} tasks</span>
        <span>${project.member_count} members</span>
        <span>${project.progress}% done</span>
      </span>
      <span class="progress-track" aria-hidden="true">
        <span class="progress-fill" style="--progress:${project.progress}%"></span>
      </span>
    </button>
  `;
}

function metricCard(label, value) {
  return `
    <article class="metric-card">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
    </article>
  `;
}

function renderDashboard() {
  const dashboard = state.dashboard || {
    stats: { projects: 0, tasks: 0, overdue: 0, done: 0, in_progress: 0 },
    status_counts: {},
    overdue_tasks: [],
    due_soon: [],
    projects: [],
  };

  els.dashboardView.innerHTML = `
    <div class="metric-grid">
      ${metricCard("Projects", dashboard.stats.projects)}
      ${metricCard("Tasks", dashboard.stats.tasks)}
      ${metricCard("In progress", dashboard.stats.in_progress)}
      ${metricCard("Completed", dashboard.stats.done)}
      ${metricCard("Overdue", dashboard.stats.overdue)}
    </div>

    <div class="content-grid">
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>Status</h2>
            <p>${dashboard.stats.tasks} total tasks</p>
          </div>
        </div>
        ${renderStatusBars(dashboard.status_counts || {})}
      </section>

      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>Due Soon</h2>
            <p>Open work due in the next 7 days</p>
          </div>
        </div>
        ${renderMiniTaskList(dashboard.due_soon, "No upcoming due dates.")}
      </section>
    </div>

    <div class="content-grid">
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>Project Progress</h2>
            <p>${dashboard.projects.length} active snapshots</p>
          </div>
        </div>
        <div class="list-stack">
          ${
            dashboard.projects.length
              ? dashboard.projects.map(renderProjectSummary).join("")
              : `<p class="empty-state">No projects to show.</p>`
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>Overdue</h2>
            <p>Open tasks past their due date</p>
          </div>
        </div>
        ${renderMiniTaskList(dashboard.overdue_tasks, "No overdue tasks.")}
      </section>
    </div>
  `;
}

function renderStatusBars(counts) {
  const max = Math.max(1, ...STATUSES.map((status) => counts[status.value] || 0));
  return `
    <div class="status-bars">
      ${STATUSES.map((status) => {
        const count = counts[status.value] || 0;
        const width = Math.round((count / max) * 100);
        return `
          <div class="status-row">
            <span>${status.label}</span>
            <span class="progress-track"><span class="progress-fill" style="--progress:${width}%"></span></span>
            <strong>${count}</strong>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderMiniTaskList(tasks, emptyText) {
  return `
    <div class="list-stack">
      ${
        tasks?.length
          ? tasks.map((task) => `
              <div class="mini-list-item">
                <div>
                  <strong>${escapeHtml(task.title)}</strong>
                  <span class="compact-meta">
                    <span>${escapeHtml(task.project_name)}</span>
                    <span>${formatDate(task.due_date)}</span>
                  </span>
                </div>
                <span class="status-pill ${task.status}">${labelFor(STATUSES, task.status)}</span>
              </div>
            `).join("")
          : `<p class="empty-state">${escapeHtml(emptyText)}</p>`
      }
    </div>
  `;
}

function renderProjectSummary(project) {
  return `
    <div class="project-summary">
      <div>
        <strong>${escapeHtml(project.name)}</strong>
        <span class="compact-meta">
          <span>${project.task_count} tasks</span>
          <span>${project.member_count} members</span>
          <span>${project.overdue_count} overdue</span>
        </span>
      </div>
      <div class="row-actions">
        <span class="count-pill">${project.progress}%</span>
      </div>
    </div>
  `;
}

function renderProjects() {
  const project = selectedProject();
  const canManage = canManageSelectedProject();
  const createPanel = state.user.role === "admin" ? renderProjectCreatePanel() : "";

  els.projectsView.innerHTML = `
    <div class="two-column">
      ${createPanel}
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>${project ? escapeHtml(project.name) : "Project"}</h2>
            <p>${project ? `${project.progress}% complete` : "No project selected"}</p>
          </div>
          ${project ? `<span class="role-pill ${project.my_role || state.user.role}">${escapeHtml(project.my_role || state.user.role)}</span>` : ""}
        </div>
        ${project ? renderProjectDetail(project, canManage) : `<p class="empty-state">No projects yet.</p>`}
      </section>
    </div>
  `;
}

function renderProjectCreatePanel() {
  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>New Project</h2>
          <p>Admins own new projects automatically</p>
        </div>
      </div>
      <form id="createProjectForm" class="stacked-form">
        <label class="field">
          <span>Name</span>
          <input name="name" required minlength="2" maxlength="120" />
        </label>
        <label class="field">
          <span>Deadline</span>
          <input name="deadline" type="date" />
        </label>
        <label class="field">
          <span>Description</span>
          <textarea name="description" maxlength="1000"></textarea>
        </label>
        <button class="primary-button" type="submit">Create project</button>
      </form>
    </section>
  `;
}

function renderProjectDetail(project, canManage) {
  if (!canManage) {
    return `
      <p class="project-detail-copy">${escapeHtml(project.description || "No description.")}</p>
      <div class="three-column">
        ${metricCard("Deadline", formatDate(project.deadline))}
        ${metricCard("Members", project.member_count)}
        ${metricCard("Tasks", project.task_count)}
      </div>
    `;
  }

  return `
    <form id="updateProjectForm" class="stacked-form">
      <label class="field">
        <span>Name</span>
        <input name="name" value="${escapeHtml(project.name)}" required minlength="2" maxlength="120" />
      </label>
      <label class="field">
        <span>Deadline</span>
        <input name="deadline" type="date" value="${escapeHtml(project.deadline || "")}" />
      </label>
      <label class="field">
        <span>Description</span>
        <textarea name="description" maxlength="1000">${escapeHtml(project.description || "")}</textarea>
      </label>
      <div class="toolbar">
        <button class="primary-button" type="submit">Save project</button>
        <button class="danger-button" type="button" data-delete-project="${project.id}">Delete project</button>
      </div>
    </form>
  `;
}

function renderTasks() {
  const project = selectedProject();
  const canCreate = project && canManageProjectById(project.id);
  const tasksByStatus = Object.fromEntries(STATUSES.map((status) => [status.value, []]));
  for (const task of state.tasks) {
    tasksByStatus[task.status]?.push(task);
  }

  els.tasksView.innerHTML = `
    <section class="panel">
      <div class="toolbar">
        <label class="field-inline">
          <span>Project</span>
          <select id="taskProjectFilter">
            <option value="">All projects</option>
            ${state.projects.map((item) => `
              <option value="${item.id}" ${state.taskFilters.project_id === String(item.id) ? "selected" : ""}>
                ${escapeHtml(item.name)}
              </option>
            `).join("")}
          </select>
        </label>
        <label class="field-inline">
          <span>Status</span>
          <select id="taskStatusFilter">
            <option value="">Any status</option>
            ${STATUSES.map((status) => `
              <option value="${status.value}" ${state.taskFilters.status === status.value ? "selected" : ""}>
                ${status.label}
              </option>
            `).join("")}
          </select>
        </label>
        <label class="check-field">
          <input id="taskMineFilter" type="checkbox" ${state.taskFilters.mine ? "checked" : ""} />
          Mine
        </label>
      </div>
    </section>

    ${canCreate ? renderTaskCreatePanel(project) : ""}

    <div class="board">
      ${STATUSES.map((status) => `
        <section class="board-column">
          <div class="board-header">
            <h2>${status.label}</h2>
            <span class="count-pill">${tasksByStatus[status.value].length}</span>
          </div>
          <div class="task-stack">
            ${
              tasksByStatus[status.value].length
                ? tasksByStatus[status.value].map(renderTaskCard).join("")
                : `<p class="empty-state">No tasks.</p>`
            }
          </div>
        </section>
      `).join("")}
    </div>
  `;
}

function renderTaskCreatePanel(project) {
  const members = state.members;
  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>New Task</h2>
          <p>${escapeHtml(project.name)}</p>
        </div>
      </div>
      <form id="createTaskForm" class="stacked-form">
        <div class="field-grid">
          <label class="field wide">
            <span>Title</span>
            <input name="title" required minlength="2" maxlength="160" />
          </label>
          <label class="field">
            <span>Assignee</span>
            <select name="assignee_id">
              <option value="">Unassigned</option>
              ${members.map((member) => `
                <option value="${member.id}">${escapeHtml(member.name)}</option>
              `).join("")}
            </select>
          </label>
          <label class="field">
            <span>Priority</span>
            <select name="priority">
              ${PRIORITIES.map((priority) => `
                <option value="${priority.value}" ${priority.value === "medium" ? "selected" : ""}>${priority.label}</option>
              `).join("")}
            </select>
          </label>
          <label class="field">
            <span>Status</span>
            <select name="status">
              ${STATUSES.map((status) => `<option value="${status.value}">${status.label}</option>`).join("")}
            </select>
          </label>
          <label class="field">
            <span>Due date</span>
            <input name="due_date" type="date" />
          </label>
          <label class="field wide">
            <span>Description</span>
            <textarea name="description" maxlength="1500"></textarea>
          </label>
        </div>
        <button class="primary-button" type="submit">Create task</button>
      </form>
    </section>
  `;
}

function renderTaskCard(task) {
  const canUpdateStatus = canManageProjectById(task.project_id) || task.assignee_id === state.user.id;
  const canDelete = canManageProjectById(task.project_id);
  return `
    <article class="task-card">
      <div class="task-card-title">
        <strong>${escapeHtml(task.title)}</strong>
        <span class="priority-pill ${task.priority}">${labelFor(PRIORITIES, task.priority)}</span>
      </div>
      ${
        task.description
          ? `<p class="task-description">${escapeHtml(task.description)}</p>`
          : ""
      }
      <div class="task-meta">
        <span>${escapeHtml(task.project_name)}</span>
        <span>${task.assignee_name ? escapeHtml(task.assignee_name) : "Unassigned"}</span>
        <span>${formatDate(task.due_date)}</span>
        ${task.is_overdue ? `<span class="priority-pill urgent">Overdue</span>` : ""}
      </div>
      <div class="task-actions">
        ${
          canUpdateStatus
            ? `<select data-task-status="${task.id}">
                ${STATUSES.map((status) => `
                  <option value="${status.value}" ${task.status === status.value ? "selected" : ""}>${status.label}</option>
                `).join("")}
              </select>`
            : `<span class="status-pill ${task.status}">${labelFor(STATUSES, task.status)}</span>`
        }
        ${canDelete ? `<button class="mini-button" type="button" data-delete-task="${task.id}">Delete</button>` : ""}
      </div>
    </article>
  `;
}

function renderTeam() {
  const project = selectedProject();
  const canManage = canManageSelectedProject();
  const memberIds = new Set(state.members.map((member) => member.id));
  const addableUsers = state.users.filter((user) => !memberIds.has(user.id));

  els.teamView.innerHTML = `
    <div class="two-column">
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>Project Team</h2>
            <p>${project ? escapeHtml(project.name) : "No project selected"}</p>
          </div>
        </div>
        ${
          project
            ? `
                ${canManage ? renderAddMemberForm(addableUsers) : ""}
                <div class="list-stack">
                  ${
                    state.members.length
                      ? state.members.map((member) => renderMemberRow(member, project, canManage)).join("")
                      : `<p class="empty-state">No members yet.</p>`
                  }
                </div>
              `
            : `<p class="empty-state">No project selected.</p>`
        }
      </section>

      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>Users</h2>
            <p>${state.user.role === "admin" ? `${state.users.length} registered accounts` : "Visible to admins"}</p>
          </div>
        </div>
        ${
          state.user.role === "admin"
            ? `<div class="list-stack">${state.users.map(renderUserRow).join("")}</div>`
            : `<p class="empty-state">Ask an admin to update account roles.</p>`
        }
      </section>
    </div>
  `;
}

function renderAddMemberForm(users) {
  return `
    <form id="addMemberForm" class="toolbar">
      <label class="field-inline">
        <span>User</span>
        <select name="user_id" ${users.length ? "" : "disabled"}>
          ${users.length
            ? users.map((user) => `<option value="${user.id}">${escapeHtml(user.name)} (${escapeHtml(user.email)})</option>`).join("")
            : `<option value="">No users available</option>`}
        </select>
      </label>
      <label class="field-inline">
        <span>Project role</span>
        <select name="role">
          <option value="member">Member</option>
          <option value="admin">Admin</option>
        </select>
      </label>
      <button class="secondary-button" type="submit" ${users.length ? "" : "disabled"}>Add member</button>
    </form>
  `;
}

function renderMemberRow(member, project, canManage) {
  const isOwner = member.id === project.owner_id;
  return `
    <div class="member-row">
      <div>
        <strong>${escapeHtml(member.name)}</strong>
        <span class="compact-meta">
          <span>${escapeHtml(member.email)}</span>
          ${isOwner ? "<span>Owner</span>" : ""}
        </span>
      </div>
      <div class="row-actions">
        ${
          canManage && !isOwner
            ? `<select data-member-role="${member.id}">
                <option value="member" ${member.project_role === "member" ? "selected" : ""}>Member</option>
                <option value="admin" ${member.project_role === "admin" ? "selected" : ""}>Admin</option>
              </select>`
            : `<span class="role-pill ${member.project_role}">${escapeHtml(member.project_role)}</span>`
        }
        ${
          canManage && !isOwner
            ? `<button class="mini-button" type="button" data-remove-member="${member.id}">Remove</button>`
            : ""
        }
      </div>
    </div>
  `;
}

function renderUserRow(user) {
  return `
    <div class="user-row">
      <div>
        <strong>${escapeHtml(user.name)}</strong>
        <span class="compact-meta">${escapeHtml(user.email)}</span>
      </div>
      <div class="row-actions">
        <select data-user-role="${user.id}">
          <option value="member" ${user.role === "member" ? "selected" : ""}>Member</option>
          <option value="admin" ${user.role === "admin" ? "selected" : ""}>Admin</option>
        </select>
      </div>
    </div>
  `;
}

function formJson(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function runAction(action) {
  try {
    await action();
  } catch (error) {
    showToast(error.message, true);
  }
}

document.addEventListener("click", (event) => {
  const authModeButton = event.target.closest("[data-auth-mode]");
  if (authModeButton) {
    state.authMode = authModeButton.dataset.authMode;
    renderAuth();
    return;
  }

  const navButton = event.target.closest("[data-view]");
  if (navButton) {
    state.view = navButton.dataset.view;
    render();
    return;
  }

  const projectButton = event.target.closest("[data-select-project]");
  if (projectButton) {
    runAction(async () => {
      state.selectedProjectId = Number(projectButton.dataset.selectProject);
      if (state.view === "tasks") {
        state.taskFilters.project_id = String(state.selectedProjectId);
      }
      await Promise.all([loadMembers(), loadTasks()]);
      render();
    });
    return;
  }

  const deleteProjectButton = event.target.closest("[data-delete-project]");
  if (deleteProjectButton) {
    runAction(async () => {
      if (!window.confirm("Delete this project and its tasks?")) return;
      await api(`/api/projects/${deleteProjectButton.dataset.deleteProject}`, { method: "DELETE" });
      showToast("Project deleted.");
      await refreshData();
      render();
    });
    return;
  }

  const removeMemberButton = event.target.closest("[data-remove-member]");
  if (removeMemberButton) {
    runAction(async () => {
      await api(`/api/projects/${state.selectedProjectId}/members/${removeMemberButton.dataset.removeMember}`, {
        method: "DELETE",
      });
      showToast("Member removed.");
      await refreshData();
      render();
    });
    return;
  }

  const deleteTaskButton = event.target.closest("[data-delete-task]");
  if (deleteTaskButton) {
    runAction(async () => {
      await api(`/api/tasks/${deleteTaskButton.dataset.deleteTask}`, { method: "DELETE" });
      showToast("Task deleted.");
      await refreshData();
      render();
    });
    return;
  }

  if (event.target.closest("#logoutButton")) {
    logout();
  }
});

document.addEventListener("submit", (event) => {
  event.preventDefault();

  if (event.target.id === "authForm") {
    runAction(async () => {
      els.authMessage.textContent = "";
      const body = formJson(event.target);
      const endpoint = state.authMode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const payload = await api(endpoint, {
        method: "POST",
        body: JSON.stringify(body),
      });
      state.token = payload.token;
      state.user = payload.user;
      localStorage.setItem("ttm_token", state.token);
      event.target.reset();
      await refreshData();
      showApp();
      showToast(state.authMode === "login" ? "Welcome back." : "Account created.");
    });
    return;
  }

  if (event.target.id === "createProjectForm") {
    runAction(async () => {
      const payload = await api("/api/projects", {
        method: "POST",
        body: JSON.stringify(formJson(event.target)),
      });
      state.selectedProjectId = payload.project.id;
      event.target.reset();
      showToast("Project created.");
      await refreshData();
      render();
    });
    return;
  }

  if (event.target.id === "updateProjectForm") {
    runAction(async () => {
      await api(`/api/projects/${state.selectedProjectId}`, {
        method: "PATCH",
        body: JSON.stringify(formJson(event.target)),
      });
      showToast("Project saved.");
      await refreshData();
      render();
    });
    return;
  }

  if (event.target.id === "addMemberForm") {
    runAction(async () => {
      await api(`/api/projects/${state.selectedProjectId}/members`, {
        method: "POST",
        body: JSON.stringify(formJson(event.target)),
      });
      showToast("Member added.");
      await refreshData();
      render();
    });
    return;
  }

  if (event.target.id === "createTaskForm") {
    runAction(async () => {
      const body = {
        ...formJson(event.target),
        project_id: state.selectedProjectId,
      };
      await api("/api/tasks", {
        method: "POST",
        body: JSON.stringify(body),
      });
      event.target.reset();
      showToast("Task created.");
      await refreshData();
      render();
    });
  }
});

document.addEventListener("change", (event) => {
  if (event.target.id === "taskProjectFilter") {
    runAction(async () => {
      state.taskFilters.project_id = event.target.value;
      await loadTasks();
      render();
    });
    return;
  }

  if (event.target.id === "taskStatusFilter") {
    runAction(async () => {
      state.taskFilters.status = event.target.value;
      await loadTasks();
      render();
    });
    return;
  }

  if (event.target.id === "taskMineFilter") {
    runAction(async () => {
      state.taskFilters.mine = event.target.checked;
      await loadTasks();
      render();
    });
    return;
  }

  const statusSelect = event.target.closest("[data-task-status]");
  if (statusSelect) {
    runAction(async () => {
      await api(`/api/tasks/${statusSelect.dataset.taskStatus}`, {
        method: "PATCH",
        body: JSON.stringify({ status: statusSelect.value }),
      });
      showToast("Task updated.");
      await refreshData();
      render();
    });
    return;
  }

  const memberRoleSelect = event.target.closest("[data-member-role]");
  if (memberRoleSelect) {
    runAction(async () => {
      await api(`/api/projects/${state.selectedProjectId}/members`, {
        method: "POST",
        body: JSON.stringify({
          user_id: memberRoleSelect.dataset.memberRole,
          role: memberRoleSelect.value,
        }),
      });
      showToast("Project role updated.");
      await refreshData();
      render();
    });
    return;
  }

  const userRoleSelect = event.target.closest("[data-user-role]");
  if (userRoleSelect) {
    runAction(async () => {
      await api(`/api/users/${userRoleSelect.dataset.userRole}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role: userRoleSelect.value }),
      });
      showToast("Account role updated.");
      await refreshData();
      render();
    });
  }
});

boot();
