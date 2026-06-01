// ===== DOM 元素 =====
const el = {
  timeDisplay: document.getElementById('time-display'),
  modeLabel: document.getElementById('mode-label'),
  progressCircle: document.getElementById('progress-circle'),
  btnToggle: document.getElementById('btn-toggle'),
  btnToggleText: document.getElementById('btn-toggle-text'),
  iconPlay: document.getElementById('icon-play'),
  iconPause: document.getElementById('icon-pause'),
  btnReset: document.getElementById('btn-reset'),
  btnSkip: document.getElementById('btn-skip'),
  modeTabs: document.querySelectorAll('.mode-tab'),
  dots: document.querySelectorAll('.dot'),
  // 统计
  btnStats: document.getElementById('btn-stats'),
  statsPanel: document.getElementById('stats-panel'),
  statToday: document.getElementById('stat-today'),
  statWeek: document.getElementById('stat-week'),
  statSession: document.getElementById('stat-session'),
  // 设置
  btnSettings: document.getElementById('btn-settings'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  settingsOverlay: document.getElementById('settings-overlay'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
};

// ===== 常量 =====
const RING_RADIUS = 90;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS; // ≈ 565.49

// 初始化圆环
el.progressCircle.style.strokeDasharray = `${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`;
el.progressCircle.style.strokeDashoffset = '0';

// ===== 状态枚举与模式配置 =====
const STATUS = { IDLE: 'idle', RUNNING: 'running', PAUSED: 'paused' };
const MODE = { FOCUS: 'focus', SHORT_BREAK: 'shortBreak', LONG_BREAK: 'longBreak' };

// 模式查找表：将三个 switch 函数合并为一个数据源
const MODE_CONFIG = {
  [MODE.FOCUS]:       { label: '专注', tabIndex: 0, durationKey: 'focusDuration' },
  [MODE.SHORT_BREAK]: { label: '短休', tabIndex: 1, durationKey: 'shortBreakDuration' },
  [MODE.LONG_BREAK]:  { label: '长休', tabIndex: 2, durationKey: 'longBreakDuration' },
};

// 应用状态
let state = {
  status: STATUS.IDLE,
  mode: MODE.FOCUS,
  remainingSeconds: 25 * 60,
  totalSeconds: 25 * 60,
  pomodorosCompleted: 0,      // 完成的番茄总数
};

// 设置
let settings = {
  focusDuration: 25,
  shortBreakDuration: 5,
  longBreakDuration: 15,
  longBreakInterval: 4,
  autoStartBreaks: true,
  autoStartFocus: false,
};

// 计时器 ID
let timerInterval = null;

// ===== 工具函数 =====
function formatTime(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getModeDuration(mode) {
  const cfg = MODE_CONFIG[mode];
  return cfg ? settings[cfg.durationKey] : 25;
}

function getModeLabel(mode) {
  return (MODE_CONFIG[mode] || {}).label || '';
}

function getModeTabIndex(mode) {
  return (MODE_CONFIG[mode] || {}).tabIndex || 0;
}

// ===== 圆环进度 =====
function updateRing(progress) {
  // progress: 0 = 刚开始, 1 = 已完成
  const offset = RING_CIRCUMFERENCE * (1 - progress);
  el.progressCircle.style.strokeDashoffset = offset;

  // 休息模式切换颜色
  if (state.mode === MODE.SHORT_BREAK || state.mode === MODE.LONG_BREAK) {
    el.progressCircle.classList.add('break-mode');
  } else {
    el.progressCircle.classList.remove('break-mode');
  }
}

// ===== 更新计时器显示 =====
function updateDisplay() {
  el.timeDisplay.textContent = formatTime(state.remainingSeconds);
  el.modeLabel.textContent = getModeLabel(state.mode);

  const progress = state.totalSeconds > 0
    ? (state.totalSeconds - state.remainingSeconds) / state.totalSeconds
    : 0;
  updateRing(progress);
}

// ===== 更新按钮状态 =====
function updateButtons() {
  const isRunning = state.status === STATUS.RUNNING;
  const isPaused = state.status === STATUS.PAUSED;

  if (isRunning) {
    el.iconPlay.style.display = 'none';
    el.iconPause.style.display = 'block';
    el.btnToggleText.textContent = '暂停';
    el.btnToggle.classList.add('paused');
  } else {
    el.iconPlay.style.display = 'block';
    el.iconPause.style.display = 'none';
    el.btnToggleText.textContent = isPaused ? '继续' : '开始';
    el.btnToggle.classList.remove('paused');
  }
}

// ===== 更新模式标签 =====
function updateModeTabs() {
  const activeIndex = getModeTabIndex(state.mode);
  el.modeTabs.forEach((tab, i) => {
    tab.classList.toggle('active', i === activeIndex);
  });
}

// ===== 更新番茄指示点 =====
function updateDots() {
  const interval = settings.longBreakInterval;
  const completedInCycle = state.pomodorosCompleted % interval;

  el.dots.forEach((dot, i) => {
    dot.classList.remove('completed', 'current');
    if (i < completedInCycle) {
      dot.classList.add('completed');
    } else if (i === completedInCycle && state.mode === MODE.FOCUS) {
      dot.classList.add('current');
    }
  });
}

// ===== 更新托盘 =====
async function updateTray() {
  try {
    const isRunning = state.status === STATUS.RUNNING;
    const isPaused = state.status === STATUS.PAUSED;
    await window.pomodoroAPI.updateTray({
      isRunning,
      isPaused,
      remainingText: formatTime(state.remainingSeconds),
      mode: getModeLabel(state.mode),
    });
  } catch (e) {
    // 忽略托盘更新错误
  }
}

// ===== 统一刷新 UI（updateDisplay + updateButtons + updateModeTabs + updateDots + updateTray） =====
function refreshUI() {
  updateDisplay();
  updateButtons();
  updateModeTabs();
  updateDots();
  updateTray();
}

// ===== 模式切换 =====
function switchMode(newMode) {
  state.mode = newMode;
  state.totalSeconds = getModeDuration(newMode) * 60;
  state.remainingSeconds = state.totalSeconds;
  state.status = STATUS.IDLE;

  stopTimer();
  refreshUI();

  // 清除完成动画
  el.progressCircle.classList.remove('completed');
  el.timeDisplay.parentElement.classList.remove('pop');
}

// ===== 获取下一个模式（含副作用：计数 + 持久化） =====
function getNextMode() {
  if (state.mode === MODE.FOCUS) {
    state.pomodorosCompleted++;

    // 持久化记录番茄完成
    try { window.pomodoroAPI.recordPomodoro(); } catch (e) { /* 忽略 */ }

    if (state.pomodorosCompleted % settings.longBreakInterval === 0) {
      return MODE.LONG_BREAK;
    }
    return MODE.SHORT_BREAK;
  }
  return MODE.FOCUS;
}

// ===== 计时器完成 =====
async function onTimerComplete() {
  stopTimer();
  state.status = STATUS.IDLE;

  // 通知
  const isFocus = state.mode === MODE.FOCUS;
  const title = isFocus ? '🍅 专注完成！' : '☕ 休息结束！';
  const body = isFocus ? '太棒了！休息一下吧。' : '准备好开始新的番茄钟了吗？';

  try {
    await window.pomodoroAPI.sendNotification(title, body);
  } catch (e) {
    // 忽略通知错误
  }

  // 完成动画
  el.progressCircle.classList.add('completed');
  el.timeDisplay.parentElement.classList.add('pop');
  setTimeout(() => {
    el.progressCircle.classList.remove('completed');
    el.timeDisplay.parentElement.classList.remove('pop');
  }, 2000);

  // 自动切换
  const nextMode = getNextMode();
  const shouldAutoStart = (isFocus && settings.autoStartBreaks) || (!isFocus && settings.autoStartFocus);

  switchMode(nextMode);
  updateStats();

  if (shouldAutoStart) {
    startTimer();
  }
}

// ===== 计时器控制 =====
function startTimer() {
  if (state.status === STATUS.RUNNING) return;
  if (state.remainingSeconds <= 0) {
    state.remainingSeconds = state.totalSeconds;
  }

  state.status = STATUS.RUNNING;

  timerInterval = setInterval(() => {
    state.remainingSeconds--;

    if (state.remainingSeconds <= 0) {
      state.remainingSeconds = 0;
      onTimerComplete();
    }

    updateDisplay();
    updateTray();
  }, 1000);

  updateDisplay();
  updateButtons();
  updateTray();
}

function pauseTimer() {
  if (state.status !== STATUS.RUNNING) return;
  stopTimer();
  state.status = STATUS.PAUSED;
  updateButtons();
  updateTray();
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function resetTimer() {
  stopTimer();
  state.status = STATUS.IDLE;
  state.remainingSeconds = state.totalSeconds;
  refreshUI();
}

function toggleTimer() {
  if (state.status === STATUS.RUNNING) {
    pauseTimer();
  } else {
    startTimer();
  }
}

function skipTimer() {
  stopTimer();
  state.status = STATUS.IDLE;

  const nextMode = getNextMode();
  switchMode(nextMode);
  updateStats();
}

// ===== 统计 =====
async function updateStats() {
  try {
    const [today, week] = await Promise.all([
      window.pomodoroAPI.getTodayPomodoros(),
      window.pomodoroAPI.getWeekPomodoros(),
    ]);
    el.statToday.textContent = today;
    el.statWeek.textContent = week;
    el.statSession.textContent = state.pomodorosCompleted;
  } catch (e) {
    // 忽略
  }
}

// ===== 设置管理 =====

// 设置字段元数据：驱动 UI 读写和校验，消除 6 处重复的 getElementById
const SETTINGS_FIELDS = [
  { id: 'setting-focus',       key: 'focusDuration',       type: 'number',   min: 1,  max: 120 },
  { id: 'setting-short-break', key: 'shortBreakDuration',  type: 'number',   min: 1,  max: 60  },
  { id: 'setting-long-break',  key: 'longBreakDuration',   type: 'number',   min: 1,  max: 120 },
  { id: 'setting-interval',    key: 'longBreakInterval',   type: 'number',   min: 1,  max: 10  },
  { id: 'setting-auto-break',  key: 'autoStartBreaks',     type: 'checkbox' },
  { id: 'setting-auto-focus',  key: 'autoStartFocus',      type: 'checkbox' },
];

async function loadSettingsFromMain() {
  try {
    const saved = await window.pomodoroAPI.loadSettings();
    if (saved) {
      settings = { ...settings, ...saved };
    }
    applySettingsToUI();
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
}

function applySettingsToUI() {
  SETTINGS_FIELDS.forEach(({ id, key, type }) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (type === 'checkbox') el.checked = settings[key];
    else el.value = settings[key];
  });

  state.totalSeconds = getModeDuration(state.mode) * 60;
  if (state.status === STATUS.IDLE) {
    state.remainingSeconds = state.totalSeconds;
    updateDisplay();
  }
  updateDots();
}

function readSettingsFromUI() {
  SETTINGS_FIELDS.forEach(({ id, key, type, min, max }) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (type === 'checkbox') {
      settings[key] = el.checked;
    } else {
      const value = parseInt(el.value) || 0;
      settings[key] = Math.max(min || 1, Math.min(max || 120, value));
    }
  });
}

async function saveSettingsToMain() {
  readSettingsFromUI();
  try {
    await window.pomodoroAPI.saveSettings(settings);
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
  applySettingsToUI();
}

// ===== 事件处理 =====
el.btnToggle.addEventListener('click', toggleTimer);
el.btnReset.addEventListener('click', resetTimer);
el.btnSkip.addEventListener('click', skipTimer);

// 模式切换标签
el.modeTabs.forEach(tab => {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode;
    if (mode && mode !== state.mode) {
      switchMode(mode);
    }
  });
});

// 统计面板
el.btnStats.addEventListener('click', () => {
  updateStats();
  el.statsPanel.scrollIntoView({ behavior: 'smooth' });
});

// 设置面板
el.btnSettings.addEventListener('click', () => {
  applySettingsToUI();
  el.settingsOverlay.classList.add('active');
});

el.btnCloseSettings.addEventListener('click', () => {
  el.settingsOverlay.classList.remove('active');
});

el.settingsOverlay.addEventListener('click', (e) => {
  if (e.target === el.settingsOverlay) {
    el.settingsOverlay.classList.remove('active');
  }
});

el.btnSaveSettings.addEventListener('click', async () => {
  await saveSettingsToMain();
  el.settingsOverlay.classList.remove('active');
});

// 设置面板中的加减按钮（使用 SETTINGS_FIELDS 查找 ID）
const settingIdByKey = Object.fromEntries(SETTINGS_FIELDS.map(f => [f.key, f.id]));

document.querySelectorAll('.num-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const { action, setting } = btn.dataset;
    const input = document.getElementById(settingIdByKey[setting]);
    if (!input) return;

    let value = parseInt(input.value) || 0;
    value += action === 'increase' ? 1 : -1;
    value = Math.max(parseInt(input.min) || 1, Math.min(parseInt(input.max) || 120, value));
    input.value = value;
  });
});

// 键盘快捷键
document.addEventListener('keydown', (e) => {
  // 仅在无修饰键且焦点在 body 时响应（避免在输入框中误触发）
  if (e.target !== document.body || e.ctrlKey || e.metaKey) return;

  switch (e.code) {
    case 'Space': e.preventDefault(); toggleTimer(); break;
    case 'KeyR':  e.preventDefault(); resetTimer();  break;
    case 'KeyS':  e.preventDefault(); skipTimer();   break;
  }
});

// ===== 托盘事件监听 =====
try {
  window.pomodoroAPI.onTrayToggle(() => {
    toggleTimer();
  });
  window.pomodoroAPI.onTrayReset(() => {
    resetTimer();
  });
} catch (e) {
  // 忽略
}

// ===== 初始化 =====
async function init() {
  await loadSettingsFromMain();

  state.totalSeconds = settings.focusDuration * 60;
  state.remainingSeconds = state.totalSeconds;

  refreshUI();
  updateStats();
}

init();
