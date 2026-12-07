/* =========================================
   DAYFLOW - DAILY DIARY & PLANNER
   Personal | Work | Professional
========================================= */

const $ = (id) => document.getElementById(id);

let today = getTodayDate();

let currentPage = "dashboard";
let currentMode = localStorage.getItem("dayflow_mode") || "personal";
let calendarDate = new Date();
let selectedCalendarDate = today;
let notificationTimer = null;
let reminderCheckInProgress = false;
let lastMotivation = localStorage.getItem("dayflow_last_quote") || "";


/* =========================================
   DATE HELPERS
========================================= */

function getTodayDate() {
    const d = new Date();
    const offset = d.getTimezoneOffset();
    return new Date(d.getTime() - offset * 60000)
        .toISOString()
        .split("T")[0];
}

function getLocalDateTime(date) {
    return {
        date: [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, "0"),
            String(date.getDate()).padStart(2, "0")
        ].join("-"),
        time: `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
    };
}

function getTomorrowDate() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const offset = d.getTimezoneOffset();
    return new Date(d.getTime() - offset * 60000)
        .toISOString()
        .split("T")[0];
}

function formatDate(date) {
    if (!date) return "";
    return new Date(date + "T00:00:00").toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric"
    });
}

function formatDiaryDateTime(entry) {
    const date = formatDate(entry.date);
    if (!entry.createdAt) return date;

    const savedAt = new Date(entry.createdAt);
    if (Number.isNaN(savedAt.getTime())) return date;

    return `${date} • ${savedAt.toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit"
    })}`;
}

function formatTime(time) {
    if (!time) return "No time";
    const [hour, minute] = time.split(":");
    const d = new Date();
    d.setHours(Number(hour), Number(minute));
    return d.toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit"
    });
}

function getCurrentTime() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function updateReminderTimeField() {
    const reminderEnabled = $("task-reminder")?.checked;
    const timeGroup = $("task-reminder-time-group");
    const timeInput = $("task-reminder-time");

    if (timeGroup) timeGroup.hidden = !reminderEnabled;
    if (timeInput && reminderEnabled && !timeInput.value) {
        timeInput.value = getCurrentTime();
    } else if (timeInput && !reminderEnabled) {
        timeInput.value = "";
    }
}

function updateTaskCurrentDateTime() {
    const element = $("task-current-datetime");
    if (!element) return;

    element.textContent = `Date and time will be recorded automatically: ${new Date().toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit"
    })}`;
}

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}


/* =========================================
   DATA STRUCTURE AND MIGRATION
========================================= */

function createEmptyData() {
    return {
        tasks: [],
        diaries: [],
        planningDates: [],
        notifiedTasks: [],
        longestStreak: 0
    };
}

function normalizeData(source) {
    const result = createEmptyData();

    if (!source || typeof source !== "object") return result;

    result.tasks = Array.isArray(source.tasks) ? source.tasks : [];
    result.diaries = Array.isArray(source.diaries) ? source.diaries : [];
    result.planningDates = Array.isArray(source.planningDates)
        ? source.planningDates
        : [];
    result.notifiedTasks = Array.isArray(source.notifiedTasks)
        ? source.notifiedTasks
        : [];
    result.longestStreak = Number(source.longestStreak) || 0;

    result.tasks = result.tasks.map(task => ({
        ...task,
        id: task.id || createId(),
        completed: Boolean(task.completed),
        reminder: Boolean(task.reminder),
        priority: task.priority || "Medium",
        description: task.description || "",
        date: task.date || today,
        time: task.time || ""
    }));

    result.diaries = result.diaries.map(entry => ({
        ...entry,
        id: entry.id || createId(),
        title: entry.title || "My Diary",
        topic: entry.topic || (entry.source === "quick" ? "Daily Reflection" : ""),
        content: entry.content || "",
        date: entry.date || today
    }));

    return result;
}

function createId() {
    return Date.now().toString(36) +
        Math.random().toString(36).slice(2, 9);
}

function normalizeModes(savedModes) {
    return {
        personal: normalizeData(savedModes && savedModes.personal),
        work: normalizeData(savedModes && savedModes.work),
        professional: normalizeData(savedModes && savedModes.professional)
    };
}

let allModeData = normalizeModes();
let data = allModeData[currentMode] || allModeData.personal;
let appInitialized = false;

function saveData() {
    allModeData[currentMode] = data;
    try {
        localStorage.setItem("dayflow_mode", currentMode);
        localStorage.setItem("dayflow_modes", JSON.stringify(allModeData));
    } catch (error) {
        console.error("Could not save Dayflow data in this browser.", error);
        showToast("Could not save your data in this browser.");
    }
}


/* ========================================
   AUTOMATIC PENDING TASK CARRY FORWARD
======================================== */

function carryForwardPendingTasks() {
    const currentDate = getTodayDate();
    let changed = false;

    Object.values(allModeData).forEach(modeData => {
        if (!modeData || !Array.isArray(modeData.tasks)) return;

        modeData.tasks.forEach(task => {
            // Only move unfinished tasks whose scheduled date has passed.
            if (!task.completed && task.date && task.date < currentDate) {

                // Preserve the first date on which this task was scheduled.
                if (!task.pendingSince) {
                    task.pendingSince = task.date;
                }

                task.date = currentDate;
                changed = true;
            }
        });
    });

    if (changed) {
        data = allModeData[currentMode] || allModeData.personal;
        saveData();
    }

    return changed;
}


// Run at midnight while the page is open.
let midnightTimer = null;

function scheduleMidnightCheck() {
    if (midnightTimer !== null) {
        clearTimeout(midnightTimer);
    }

    const now = new Date();
    const nextMidnight = new Date(now);
    nextMidnight.setHours(24, 0, 100, 0);

    midnightTimer = setTimeout(() => {
        const previousDate = today;
        today = getTodayDate();

        const movedTasks = carryForwardPendingTasks();

        if (previousDate !== today || movedTasks) {
            updateCurrentDate();
            renderAll();

            if (movedTasks) {
                showToast("Pending tasks moved to today!");
            }
        }

        scheduleMidnightCheck();

    }, Math.max(1000, nextMidnight.getTime() - now.getTime()));
}


// Catch up after the browser was closed, suspended, or the tab was inactive.
function checkPendingTasks() {
    const previousDate = today;
    today = getTodayDate();

    const movedTasks = carryForwardPendingTasks();
    const dateChanged = previousDate !== today;

    if (dateChanged || movedTasks) {
        updateCurrentDate();
        renderAll();

        if (movedTasks) {
            showToast("Previous pending tasks added to today!");
        }
    }

    scheduleMidnightCheck();
}


/* =========================================
   MODE SWITCHING
========================================= */

function switchMode(mode) {
    if (!["personal", "work", "professional"].includes(mode)) {
        return;
    }

    saveData();

    currentMode = mode;
    data = allModeData[currentMode];

    localStorage.setItem("dayflow_mode", currentMode);

    if ($("modeSelect")) {
        $("modeSelect").value = currentMode;
    }

    updateModeAppearance();
    clearDiaryForm();
    clearTaskForm();
    renderAll();

    showToast(
        currentMode.charAt(0).toUpperCase() +
        currentMode.slice(1) + " Mode activated"
    );
}

function updateModeAppearance() {
    const titles = {
        personal: {
            heading: "Your Personal Space",
            subtitle: "Your day, your progress, your journey."
        },
        work: {
            heading: "Your Work Space",
            subtitle: "Organize your work and stay productive."
        },
        professional: {
            heading: "Professional Growth",
            subtitle: "Build your skills, career and future."
        }
    };

    const mode = titles[currentMode];

    const subtitle = document.querySelector(".topbar-subtitle");
    const welcomeSmall = document.querySelector(".welcome-small");
    const welcomeHeading = document.querySelector(".welcome-banner h1");
    const welcomeDescription = document.querySelector(".welcome-banner div > p:nth-of-type(2)");
    const diaryHeading = document.querySelector("#diary-page .page-intro h1");

    if (subtitle) subtitle.textContent = mode.subtitle;

    if (welcomeSmall) {
        welcomeSmall.textContent = mode.heading.toUpperCase();
    }

    if (welcomeHeading) {
        welcomeHeading.textContent =
            currentMode === "personal" ? "Make today count. ✨" :
            currentMode === "work" ? "Let's get work done. 💼" :
            "Invest in your future. 🎯";
    }

    if (welcomeDescription) {
        welcomeDescription.textContent =
            currentMode === "personal"
                ? "Plan better, stay consistent and keep growing."
                : currentMode === "work"
                ? "Organize your responsibilities and meet your deadlines."
                : "Learn, improve your skills and move your career forward.";
    }

    if (diaryHeading) {
        diaryHeading.textContent =
            currentMode === "personal" ? "My Personal Diary 📖" :
            currentMode === "work" ? "Work Journal 💼" :
            "Professional Journal 🎯";
    }
}


/* =========================================
   MOTIVATIONAL QUOTES
   10 x 10 x 10 x 10 x 10
   = 100,000 combinations
========================================= */

const motivationParts = [
    [
        "Small steps", "Your dedication", "Every effort",
        "Consistent action", "A positive mindset",
        "Your hard work", "Daily progress",
        "Your courage", "A strong mindset",
        "Every new beginning"
    ],
    [
        "today", "every morning", "with patience",
        "over time", "with discipline",
        "one day at a time", "through challenges",
        "with determination", "even in silence",
        "when nobody is watching"
    ],
    [
        "creates progress", "builds confidence",
        "makes you stronger", "opens new doors",
        "brings you closer", "shapes your future",
        "develops your character", "builds momentum",
        "makes a difference", "creates opportunities"
    ],
    [
        "towards your dreams", "towards success",
        "towards your goals", "for a better future",
        "in your journey", "in your career",
        "in your personal growth", "for your happiness",
        "in everything you do", "for your next chapter"
    ],
    [
        "Keep moving forward.", "Never give up.",
        "Trust your journey.", "Believe in yourself.",
        "Stay focused.", "Keep showing up.",
        "Make yourself proud.", "Your time will come.",
        "You are capable.", "Start again, stronger."
    ]
];

function getRandomMotivation() {
    let quote = "";

    do {
        quote = motivationParts.map(part =>
            part[Math.floor(Math.random() * part.length)]
        ).join(" ");
    } while (quote === lastMotivation);

    lastMotivation = quote;
    localStorage.setItem("dayflow_last_quote", quote);

    return quote;
}

function showRandomMotivation() {
    const element = $("daily-motivation");
    if (element) {
        element.textContent = getRandomMotivation();
    }
}


/* =========================================
   THEME
========================================= */

function applyTheme(theme) {
    document.body.classList.toggle("dark-mode", theme === "dark");

    if ($("theme-icon")) {
        $("theme-icon").textContent = theme === "dark" ? "☀" : "☾";
    }

    if ($("theme-label")) {
        $("theme-label").textContent =
            theme === "dark" ? "Light Mode" : "Dark Mode";
    }

    localStorage.setItem("dayflow_theme", theme);
}

function toggleTheme() {
    const isDark = document.body.classList.contains("dark-mode");
    applyTheme(isDark ? "light" : "dark");
}


/* =========================================
   PAGE NAVIGATION
========================================= */

function navigateTo(page) {
    const validPages = [
        "dashboard", "diary", "planner", "calendar", "reminders"
    ];

    if (!validPages.includes(page)) return;

    currentPage = page;

    document.querySelectorAll(".page").forEach(section => {
        section.classList.remove("active");
    });

    const target = $(page + "-page");
    if (target) target.classList.add("active");

    document.querySelectorAll(".nav-item").forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.page === page
        );
    });

    const headings = {
        dashboard: "Dashboard",
        diary: "My Diary",
        planner: "Daily Planner",
        calendar: "Calendar",
        reminders: "Reminders"
    };

    if ($("page-heading")) {
        $("page-heading").textContent = headings[page];
    }

    renderAll();
}

function setupNavigation() {
    document.querySelectorAll(".nav-item").forEach(button => {
        button.addEventListener("click", () => {
            navigateTo(button.dataset.page);
        });
    });

    document.querySelectorAll("[data-goto]").forEach(button => {
        button.addEventListener("click", () => {
            navigateTo(button.dataset.goto);
        });
    });
}


/* =========================================
   TASK MANAGEMENT
========================================= */

function clearTaskForm() {
    if ($("task-title")) $("task-title").value = "";
    if ($("task-priority")) $("task-priority").value = "Medium";
    if ($("task-description")) $("task-description").value = "";
    if ($("task-reminder")) $("task-reminder").checked = false;
    if ($("task-reminder-time")) $("task-reminder-time").value = "";
    updateReminderTimeField();

    if ($("add-task")) {
        $("add-task").textContent = "+ Add Task";
        $("add-task").dataset.editId = "";
    }
}

function addTask() {
    const title = $("task-title").value.trim();
    const reminder = $("task-reminder").checked;
    const reminderTime = reminder ? $("task-reminder-time").value : "";

    if (!title) {
        showToast("Please enter a task name.");
        $("task-title").focus();
        return;
    }

    const editId = $("add-task").dataset.editId;
    const existing = editId ? data.tasks.find(t => t.id === editId) : null;
    const previousReminderTime = existing
        ? existing.reminderTime || (existing.reminder ? existing.time : "")
        : "";

    if (reminder && !reminderTime) {
        showToast("Please choose a reminder time.");
        $("task-reminder-time").focus();
        return;
    }

    if (reminder && reminderTime < getCurrentTime() &&
        (!existing || reminderTime !== previousReminderTime)) {
        showToast("Please choose a reminder time that has not passed.");
        $("task-reminder-time").focus();
        return;
    }

    const taskData = {
        title,
        priority: $("task-priority").value,
        description: $("task-description").value.trim(),
        reminder,
        reminderTime,
        completed: false
    };

    if (editId) {
        if (existing) {
            Object.assign(existing, taskData, {
                completed: existing.completed
            });
        }

        showToast("Task updated successfully!");
    } else {
        const createdAt = new Date();
        const { date, time } = getLocalDateTime(createdAt);

        data.tasks.push({
            ...taskData,
            date,
            time,
            id: createId(),
            createdAt: createdAt.toISOString()
        });

        recordPlanning(date);
        showToast("Task added successfully!");
    }

    saveData();
    clearTaskForm();
    renderAll();
}

function editTask(id) {
    const task = data.tasks.find(t => t.id === id);
    if (!task) return;

    $("task-title").value = task.title;
    $("task-priority").value = task.priority;
    $("task-description").value = task.description || "";
    $("task-reminder").checked = task.reminder;
    $("task-reminder-time").value =
        task.reminderTime || (task.reminder ? task.time : "");
    updateReminderTimeField();

    $("add-task").textContent = "Update Task";
    $("add-task").dataset.editId = id;

    navigateTo("planner");
    $("task-title").focus();
}

function deleteTask(id) {
    if (!confirm("Are you sure you want to delete this task?")) return;

    data.tasks = data.tasks.filter(task => task.id !== id);
    saveData();
    renderAll();
    showToast("Task deleted.");
}

function toggleTask(id) {
    const task = data.tasks.find(t => t.id === id);
    if (!task) return;

    task.completed = !task.completed;

    saveData();
    renderAll();

    showToast(task.completed ? "Task completed! 🎉" : "Task marked pending.");
}

function getTaskHTML(task) {
    const priority = (task.priority || "Medium").toLowerCase();

    return `
        <div class="task-item ${task.completed ? "completed" : ""}">
            <div class="task-checkbox">
                <input
                    type="checkbox"
                    ${task.completed ? "checked" : ""}
                    data-action="toggle-task"
                    data-id="${escapeHTML(task.id)}"
                    aria-label="Complete task"
                >
            </div>

            <div class="task-info">
                <h4>${escapeHTML(task.title)}</h4>
                <p>
                    ${formatDate(task.date)}
                    ${task.time ? " • " + formatTime(task.time) : ""}
                </p>

                ${task.reminder && (task.reminderTime || task.time)
                    ? `<p>Reminder: ${formatTime(task.reminderTime || task.time)}</p>`
                    : ""}

                ${task.pendingSince && task.pendingSince !== task.date
                    ? `<p class="task-origin-date">Pending since: ${formatDate(task.pendingSince)}</p>`
                    : ""}

                ${task.description
                    ? `<p>${escapeHTML(task.description)}</p>`
                    : ""}
            </div>

            <span class="priority-badge ${priority}">
                ${escapeHTML(task.priority)}
            </span>

            <div class="task-actions">
                <button data-action="edit-task" data-id="${escapeHTML(task.id)}" title="Edit">✎</button>
                <button data-action="delete-task" data-id="${escapeHTML(task.id)}" title="Delete">×</button>
            </div>
        </div>
    `;
}
function renderTaskList(elementId, tasks, emptyMessage) {
    const element = $(elementId);
    if (!element) return;

    if (!tasks.length) {
        element.innerHTML = `<div class="empty-state">${emptyMessage}</div>`;
        return;
    }

    element.innerHTML = tasks.map(getTaskHTML).join("");
}

function renderPlanner() {
    const filter = $("task-filter")?.value || "all";

    let tasks = [...data.tasks];

    if (filter === "today") {
        tasks = tasks.filter(t => t.date === today);
    } else if (filter === "tomorrow") {
        tasks = tasks.filter(t => t.date === getTomorrowDate());
    } else if (filter === "upcoming") {
        tasks = tasks.filter(t => t.date > today && !t.completed);
    } else if (filter === "completed") {
        tasks = tasks.filter(t => t.completed);
    }

    tasks.sort((a, b) =>
        (a.date + a.time).localeCompare(b.date + b.time)
    );

    renderTaskList(
        "planner-task-list",
        tasks,
        "No tasks found. Add a new task to get started."
    );

    const tomorrowTasks = data.tasks
        .filter(task => task.date === getTomorrowDate())
        .sort((a, b) => (a.time || "").localeCompare(b.time || ""));
    renderTaskList(
        "planner-tomorrow-task-list",
        tomorrowTasks,
        "No tasks planned for tomorrow."
    );
}

function renderDashboardTasks() {
    const todayTasks = data.tasks
        .filter(t => t.date === today)
        .sort((a, b) => (a.time || "").localeCompare(b.time || ""));

    const tomorrowTasks = data.tasks
        .filter(t => t.date === getTomorrowDate())
        .sort((a, b) => (a.time || "").localeCompare(b.time || ""));

    const upcomingTasks = data.tasks
        .filter(t => t.date > getTomorrowDate() && !t.completed)
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
        .slice(0, 5);

    renderTaskList(
        "today-task-list",
        todayTasks,
        "No tasks for today yet."
    );

    renderTaskList(
        "tomorrow-task-list",
        tomorrowTasks,
        "No tasks planned for tomorrow."
    );

    renderTaskList(
        "upcoming-task-list",
        upcomingTasks,
        "No upcoming tasks."
    );
}


/* =========================================
   STREAK SYSTEM
========================================= */

function recordPlanning(date) {
    if (!data.planningDates.includes(date)) {
        data.planningDates.push(date);
    }

    data.planningDates.sort();
    calculateStreak();
}

function calculateStreak() {
    const dates = [...new Set(data.planningDates)].sort();

    if (!dates.length) {
        data.longestStreak = 0;
        return 0;
    }

    let longest = 1;
    let current = 1;

    for (let i = 1; i < dates.length; i++) {
        const previous = new Date(dates[i - 1] + "T00:00:00");
        const next = new Date(dates[i] + "T00:00:00");

        const difference = Math.round(
            (next - previous) / 86400000
        );

        if (difference === 1) {
            current++;
            longest = Math.max(longest, current);
        } else {
            current = 1;
        }
    }

    data.longestStreak = Math.max(
        Number(data.longestStreak) || 0,
        longest
    );

    let streak = 0;
    const dateSet = new Set(dates);
    let checkDate = new Date(today + "T00:00:00");

    const yesterday = new Date(checkDate);
    yesterday.setDate(yesterday.getDate() - 1);

    const yesterdayString = getDateString(yesterday);

    if (!dateSet.has(today) && !dateSet.has(yesterdayString)) {
        return 0;
    }

    if (!dateSet.has(today)) {
        checkDate = yesterday;
    }

    while (dateSet.has(getDateString(checkDate))) {
        streak++;
        checkDate.setDate(checkDate.getDate() - 1);
    }

    return streak;
}

function getDateString(date) {
    const offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 60000)
        .toISOString()
        .split("T")[0];
}

function renderStreak() {
    const streak = calculateStreak();

    if ($("current-streak")) {
        $("current-streak").textContent = streak;
    }

    if ($("longest-streak")) {
        $("longest-streak").textContent = data.longestStreak;
    }

    const container = $("streak-days");
    if (!container) return;

    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const todayDate = new Date(today + "T00:00:00");
    const weekStart = new Date(todayDate);

    weekStart.setDate(todayDate.getDate() - todayDate.getDay());

    container.innerHTML = days.map((day, index) => {
        const d = new Date(weekStart);
        d.setDate(weekStart.getDate() + index);

        const dateString = getDateString(d);
        const active = data.planningDates.includes(dateString);

        return `
            <div class="streak-day ${active ? "active" : ""}">
                <span>${day}</span>
                <strong>${d.getDate()}</strong>
            </div>
        `;
    }).join("");
}


/* =========================================
   DIARY
========================================= */

function clearDiaryForm() {
    if ($("diary-date")) $("diary-date").value = today;
    if ($("diary-title")) $("diary-title").value = "";
    if ($("diary-content")) $("diary-content").value = "";
    if ($("diary-edit-id")) $("diary-edit-id").value = "";
}

function saveDiary() {
    const date = $("diary-date").value;
    const title = $("diary-title").value.trim();
    const content = $("diary-content").value.trim();
    const editId = $("diary-edit-id").value;

    if (!date || !content) {
        showToast("Please enter a date and your thoughts.");
        return;
    }

    if (editId) {
        const entry = data.diaries.find(d => d.id === editId);

        if (entry) {
            entry.date = date;
            entry.title = title || "My Diary";
            entry.content = content;
        }

        showToast("Diary entry updated!");
    } else {
        data.diaries.push({
            id: createId(),
            date,
            title: title || "My Diary",
            content,
            createdAt: new Date().toISOString()
        });

        showToast("Diary entry saved!");
    }

    saveData();
    clearDiaryForm();
    renderAll();
}

function editDiary(id) {
    const entry = data.diaries.find(d => d.id === id);
    if (!entry) return;

    $("diary-date").value = entry.date;
    $("diary-title").value = entry.title;
    $("diary-content").value = entry.content;
    $("diary-edit-id").value = entry.id;

    navigateTo("diary");
    $("diary-title").focus();
}

function deleteDiary(id) {
    if (!confirm("Delete this diary entry?")) return;

    data.diaries = data.diaries.filter(d => d.id !== id);
    saveData();
    renderAll();

    showToast("Diary entry deleted.");
}

function renderDiary() {
    const container = $("diary-history");
    if (!container) return;

    const entries = [...data.diaries].sort((a, b) =>
        b.date.localeCompare(a.date)
    );

    if (!entries.length) {
        container.innerHTML =
            '<div class="empty-state">Your diary entries will appear here.</div>';
        return;
    }

    container.innerHTML = entries.map(entry => `
        <div class="diary-card">
            <div class="diary-card-header">
                <div>
                    <h3>${escapeHTML(entry.title)}</h3>
                    <p>${formatDiaryDateTime(entry)}</p>
                </div>

                <div class="diary-actions">
                    <button data-action="edit-diary" data-id="${escapeHTML(entry.id)}">✎</button>
                    <button data-action="delete-diary" data-id="${escapeHTML(entry.id)}">×</button>
                </div>
            </div>

            <p class="diary-content">${escapeHTML(entry.content).replace(/\n/g, "<br>")}</p>
        </div>
    `).join("");
}

function renderQuickDiaryNotes() {
    const container = $("quick-diary-history");
    const dateInput = $("quick-diary-history-date");
    const searchInput = $("quick-diary-search");
    if (!container || !dateInput || !searchInput) return;

    const selectedDate = dateInput.value;
    const searchTerm = searchInput.value.trim().toLocaleLowerCase();
    const notes = data.diaries
        .filter(entry =>
            (searchTerm.length > 0 || entry.date === selectedDate) &&
            (entry.source === "quick" || entry.title === "Daily Reflection") &&
            (!searchTerm ||
                `${entry.title} ${entry.topic || ""} ${entry.content}`.toLocaleLowerCase().includes(searchTerm))
        )
        .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

    if (!notes.length) {
        container.innerHTML = searchTerm
            ? '<div class="empty-state">No matching notes found.</div>'
            : '<div class="empty-state">No notes saved for this date.</div>';
        return;
    }

    container.innerHTML = notes.map(entry => `
        <div class="diary-card">
            <div class="diary-card-header">
                <div>
                    <h3>${escapeHTML(entry.topic || "Daily Reflection")}</h3>
                    <p>${formatDiaryDateTime(entry)}</p>
                </div>
            </div>
            <p class="diary-content">${escapeHTML(entry.content).replace(/\n/g, "<br>")}</p>
        </div>
    `).join("");
}

function saveQuickDiary() {
    const content = $("quick-diary").value.trim();
    const topic = $("quick-diary-topic")?.value.trim() || "Daily Reflection";

    if (!content) {
        showToast("Write something before saving.");
        return;
    }

    data.diaries.push({
        id: createId(),
        date: today,
        title: topic,
        topic,
        content,
        source: "quick",
        createdAt: new Date().toISOString()
    });

    saveData();

    $("quick-diary").value = "";
    if ($("quick-diary-topic")) {
        $("quick-diary-topic").value = "";
    }

    if ($("quick-diary-history-date")) {
        $("quick-diary-history-date").value = today;
    }

    renderAll();
    showToast("Quick note saved!");
}


/* =========================================
   CALENDAR
========================================= */

function renderCalendar() {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();

    const firstDay = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();

    $("calendar-month").textContent =
        calendarDate.toLocaleDateString("en-IN", {
            month: "long",
            year: "numeric"
        });
    const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
    const monthTaskCount = data.tasks.filter(t => t.date.startsWith(monthKey)).length;
    $("calendar-task-total").textContent =
        `${monthTaskCount} ${monthTaskCount === 1 ? "task" : "tasks"} this month`;

    const container = $("calendar-days");
    if (!container) return;

    let html = "";

    for (let i = 0; i < firstDay; i++) {
        html += '<div class="calendar-day empty"></div>';
    }

    for (let day = 1; day <= totalDays; day++) {
        const date = new Date(year, month, day);
        const dateString = getDateString(date);

        const taskCount = data.tasks.filter(t => t.date === dateString).length;
        const isToday = dateString === today;
        const isSelected = dateString === selectedCalendarDate;

        html += `
            <button
                class="calendar-day
                    ${isToday ? "today" : ""}
                    ${isSelected ? "selected" : ""}
                    ${taskCount > 0 ? "has-task" : ""}"
                data-action="select-calendar-date"
                data-date="${dateString}"
                aria-label="${formatDate(dateString)}: ${taskCount} task${taskCount === 1 ? "" : "s"}"
            >
                <span>${day}</span>
                ${taskCount > 0 ? `<span class="calendar-task-count">${taskCount}</span>` : ""}
            </button>
        `;
    }

    container.innerHTML = html;
    renderCalendarTasks();
}

function changeCalendarMonth(amount) {
    calendarDate.setMonth(calendarDate.getMonth() + amount);
    renderCalendar();
}

function renderCalendarTasks() {
    const tasks = data.tasks.filter(
        t => t.date === selectedCalendarDate
    );

    $("selected-date-heading").textContent =
        `Tasks for ${formatDate(selectedCalendarDate)} · ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`;

    renderTaskList(
        "calendar-task-list",
        tasks,
        "No tasks scheduled for this date."
    );
}
/* =========================================
   DASHBOARD STATISTICS
========================================= */

function renderStats() {
    const total = data.tasks.length;
    const completed = data.tasks.filter(t => t.completed).length;
    const pending = total - completed;

    $("total-tasks").textContent = total;
    $("completed-tasks").textContent = completed;
    $("pending-tasks").textContent = pending;
    $("total-diaries").textContent = data.diaries.length;
}


/* =========================================
   REMINDERS AND NOTIFICATIONS
========================================= */

async function enableNotifications() {
    if (!("Notification" in window)) {
        showToast("Your browser does not support notifications.");
        updateNotificationStatus();
        return;
    }

    try {
        const permission = await Notification.requestPermission();
        if (permission === "granted") {
            showToast("Notifications enabled. Your phone's DND settings still apply.");
            updateNotificationStatus();
            await checkReminders();
        } else {
            showToast("Notification permission was not granted.");
            updateNotificationStatus();
        }
    } catch (error) {
        console.error("Could not request notification permission.", error);
        showToast("Could not enable notifications. Check this site's browser settings.");
        updateNotificationStatus();
    }
}

function updateNotificationStatus() {
    const status = $("notification-status");
    if (!status) return;

    if (!("Notification" in window)) {
        status.textContent = "Notification permission: not supported";
        status.className = "notification-status error";
        return;
    }

    const labels = {
        granted: "Notifications allowed (device DND may suppress them)",
        denied: "Notification permission: blocked",
        default: "Notification permission: not enabled"
    };

    status.textContent = labels[Notification.permission] || labels.default;
    status.className =
        "notification-status " +
        (Notification.permission === "granted" ? "enabled" : "error");

    const topButton = $("notification-btn");
    if (topButton) {
        topButton.title =
            Notification.permission === "granted"
                ? "Notifications enabled"
                : "Enable notifications";
    }
}

function getReminderKey(mode, task) {
    return `${mode}-${task.id}-${task.date}-${task.reminderTime || task.time}`;
}

async function showReminderNotification(key, message) {
    const title = "Dayflow Reminder 🔔";
    const options = {
        body: message,
        tag: key,
        requireInteraction: true,
        renotify: true,
        silent: false,
        vibrate: [200, 100, 200],
        icon: "./dayflow-icon.svg",
        data: { url: "./" }
    };

    if ("serviceWorker" in navigator) {
        const registration = await navigator.serviceWorker.ready;
        if (typeof registration.showNotification === "function") {
            await registration.showNotification(title, options);
            return;
        }
    }

    new Notification(title, options);
}

async function checkReminders() {
    if (reminderCheckInProgress) return;
    reminderCheckInProgress = true;
    const now = new Date();

    try {
        for (const [mode, modeData] of Object.entries(allModeData)) {
            for (const task of modeData.tasks) {
                const time = task.reminderTime || task.time;
                if (!task.reminder || task.completed || !time || task.date !== today) continue;

                const [hour, minute] = time.split(":").map(Number);
                const reminderTime = new Date();
                reminderTime.setHours(hour, minute, 0, 0);
                if (now - reminderTime < 0) continue;

                const key = getReminderKey(mode, task);
                if (modeData.notifiedTasks.includes(key)) continue;

                const message = `${task.title} - It's time for your task!`;
                showToast(`Reminder: ${message}`);

                if ("Notification" in window && Notification.permission === "granted") {
                    try {
                        await showReminderNotification(key, message);
                    } catch (error) {
                        console.error("Could not display a Dayflow reminder notification.", error);
                        showToast("Reminder notification failed. Check browser and phone notification settings.");
                    }
                }

                modeData.notifiedTasks.push(key);
                saveData();
            }
        }
    } finally {
        reminderCheckInProgress = false;
    }
}

function renderReminders() {
    const tasks = data.tasks
        .filter(t => t.reminder && !t.completed)
        .sort((a, b) =>
            (a.date + (a.reminderTime || a.time))
                .localeCompare(b.date + (b.reminderTime || b.time))
        );

    renderTaskList(
        "reminder-list",
        tasks,
        "No reminders scheduled."
    );
}


/* =========================================
   EVENT DELEGATION
========================================= */


/* =========================================
   TASK AND DIARY EVENT HANDLING
========================================= */

document.addEventListener("click", function(event) {
    const button = event.target.closest("[data-action]");

    if (!button) return;

    const action = button.dataset.action;
    const id = button.dataset.id;

    if (action === "edit-task") {
        editTask(id);
    }

    if (action === "delete-task") {
        deleteTask(id);
    }

    if (action === "edit-diary") {
        editDiary(id);
    }

    if (action === "delete-diary") {
        deleteDiary(id);
    }

    if (action === "select-calendar-date") {
        selectedCalendarDate = button.dataset.date;
        renderCalendar();
    }
});


/* Checkbox handling */
document.addEventListener("change", function(event) {
    if (event.target.matches('[data-action="toggle-task"]')) {
        const id = event.target.dataset.id;
        toggleTask(id);
    }
});


/* =========================================
   TOAST MESSAGE
========================================= */

let toastTimeout;

function showToast(message) {
    const toast = $("toast");
    if (!toast) return;

    toast.textContent = message;
    toast.classList.add("show");

    clearTimeout(toastTimeout);

    toastTimeout = setTimeout(() => {
        toast.classList.remove("show");
    }, 2800);
}


/* =========================================
   DATE AND PAGE INITIALIZATION
========================================= */

function updateCurrentDate() {
    const element = $("current-date");
    if (!element) return;

    element.textContent = new Date().toLocaleDateString("en-IN", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric"
    });
}


/* =========================================
   RENDER ALL
========================================= */

function renderAll() {
    renderStats();
    renderStreak();
    renderDashboardTasks();
    renderDiary();
    renderPlanner();
    renderCalendar();
    renderReminders();

    updateTaskCurrentDateTime();

    const currentDateTime = $("quick-diary-current-datetime");
    if (currentDateTime) {
        currentDateTime.textContent = `This note will be saved for ${formatDate(today)} at ${new Date().toLocaleTimeString("en-IN", {
            hour: "numeric",
            minute: "2-digit"
        })}.`;
    }
    renderQuickDiaryNotes();
}


/* =========================================
   INITIAL EVENT LISTENERS
========================================= */

function setupEventListeners() {

    $("theme-toggle")?.addEventListener("click", toggleTheme);

    $("add-task")?.addEventListener("click", addTask);

    $("save-diary")?.addEventListener("click", saveDiary);

    $("save-quick-diary")?.addEventListener("click", saveQuickDiary);
    $("quick-diary-history-date")?.addEventListener("change", renderQuickDiaryNotes);
    $("quick-diary-search")?.addEventListener("input", renderQuickDiaryNotes);

    $("task-filter")?.addEventListener("change", renderPlanner);

    $("prev-month")?.addEventListener("click", () => {
        changeCalendarMonth(-1);
    });

    $("next-month")?.addEventListener("click", () => {
        changeCalendarMonth(1);
    });

    $("notification-btn")?.addEventListener("click", enableNotifications);

    $("enable-notifications")?.addEventListener("click", enableNotifications);

    $("modeSelect")?.addEventListener("change", event => {
        switchMode(event.target.value);
    });

    $("task-reminder")?.addEventListener("change", updateReminderTimeField);

}


function loadLocalData() {
    const storedMode = localStorage.getItem("dayflow_mode");
    const allowedModes = ["personal", "work", "professional"];
    currentMode = allowedModes.includes(storedMode) ? storedMode : "personal";

    const storedModes = localStorage.getItem("dayflow_modes")
        || localStorage.getItem("dayflow_demo_modes");
    allModeData = normalizeModes(storedModes ? JSON.parse(storedModes) : null);
    data = allModeData[currentMode];
}
/* =========================================
   START APPLICATION
========================================= */

function initializeDayflowApp() {
    if (appInitialized) return;
    appInitialized = true;
    today = getTodayDate();

    // Move overdue unfinished tasks before the first render.
    carryForwardPendingTasks();
    scheduleMidnightCheck();

    // Set mode selector.
    if ($("modeSelect")) {
        $("modeSelect").value = currentMode;
    }

    // Set default dates.
    if ($("diary-date")) $("diary-date").value = today;
    if ($("quick-diary-history-date")) $("quick-diary-history-date").value = today;
    clearTaskForm();

    // Set theme.
    const savedTheme = localStorage.getItem("dayflow_theme") || "light";
    applyTheme(savedTheme);

    // New motivation on every website opening.
    showRandomMotivation();

    // Update date.
    updateCurrentDate();

    // Apply selected workspace.
    updateModeAppearance();
    updateNotificationStatus();

    // Display application data.
    renderAll();

    // Start reminder checking.
    if (notificationTimer) {
        clearInterval(notificationTimer);
    }

    notificationTimer = setInterval(checkReminders, 10000);
    setInterval(updateTaskCurrentDateTime, 1000);

    // Save current mode data.
    saveData();

    console.log("Dayflow initialized successfully!");
}

function initializeDayflow() {
    setupNavigation();
    setupEventListeners();
    try {
        loadLocalData();
    } catch (error) {
        console.error("Could not load Dayflow data from this browser.", error);
        showToast("Could not load saved data. Starting with an empty workspace.");
        allModeData = normalizeModes();
        data = allModeData[currentMode];
    }
    initializeDayflowApp();
}

document.addEventListener("DOMContentLoaded", initializeDayflow);

document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        checkPendingTasks();
        checkReminders();
    }
});

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./service-worker.js")
            .catch(error => {
                console.error("Could not register the Dayflow service worker.", error);
            });
    });
}

window.addEventListener("focus", () => {
    checkPendingTasks();
    checkReminders();
});
