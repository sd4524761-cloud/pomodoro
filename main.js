/**
 * main.js — Electron 主进程
 * ===========================
 * 这是整个 Electron 应用的「大脑」，负责：
 * 1. 创建和管理应用窗口 (BrowserWindow)
 * 2. 管理系统托盘 (Tray)，实现关闭到托盘的功能
 * 3. 处理来自渲染进程的 IPC 请求（通知、数据读写、统计）
 * 4. 管理应用生命周期（启动、退出、激活）
 *
 * Electron 架构简介：
 * - 主进程 (Main Process)：有完整的 Node.js 能力，能访问文件系统、创建窗口
 * - 渲染进程 (Renderer Process)：运行 HTML/CSS/JS 的沙盒环境，默认不能访问 Node.js
 * - 两者通过 IPC (Inter-Process Communication) 通信，preload.js 作为桥梁
 */

// ============================================================================
// 模块导入
// ============================================================================

// Electron 核心模块
// app          — 应用生命周期管理（启动、退出、激活等事件）
// BrowserWindow — 创建和管理窗口
// Tray         — 系统托盘图标和菜单
// Menu         — 构建原生菜单（此处用于托盘右键菜单）
// Notification — 系统桌面通知
// ipcMain      — 主进程端 IPC 通信，监听来自渲染进程的请求
// nativeImage  — 创建/加载原生图片（用于托盘图标）
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, nativeImage } = require('electron');

// Node.js 内置模块
// path — 安全地拼接文件路径，跨平台兼容
// fs   — 文件系统读写（用于持久化设置和统计数据）
const path = require('path');
const fs = require('fs');

// ============================================================================
// 数据持久化 — 通用 JSON 读写 & 路径定义
// ============================================================================

// data/ 目录下存放两个 JSON 文件：
//   settings.json — 用户自定义设置（时长、自动开始等）
//   stats.json    — 统计数据（每天完成了几个番茄）
const DATA_DIR = path.join(__dirname, 'data');

// 确保 data 目录存在
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

/**
 * 通用 JSON 文件读取
 * 读取并解析 JSON 文件，文件不存在或解析失败时返回 fallback
 *
 * @param {string} filename - 文件名（不含路径）
 * @param {*} fallback - 读取失败时的默认返回值
 * @returns {*} 解析后的 JSON 对象或 fallback
 */
function readJSON(filename, fallback) {
  try {
    const filePath = path.join(DATA_DIR, filename);
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) {
    console.error(`Failed to read ${filename}:`, e);
  }
  return fallback;
}

/**
 * 通用 JSON 文件写入
 * 将数据序列化为 JSON 并写入文件
 *
 * @param {string} filename - 文件名（不含路径）
 * @param {*} data - 要写入的数据
 */
function writeJSON(filename, data) {
  try {
    const filePath = path.join(DATA_DIR, filename);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error(`Failed to write ${filename}:`, e);
  }
}

// ============================================================================
// 默认设置
// ============================================================================

// 当 settings.json 不存在或损坏时，使用这些默认值
// 所有时间单位均为「分钟」
const defaultSettings = {
  focusDuration: 25,        // 专注时长：25 分钟（传统番茄钟标准）
  shortBreakDuration: 5,    // 短休时长：5 分钟
  longBreakDuration: 15,    // 长休时长：15 分钟
  longBreakInterval: 4,     // 每完成 4 个番茄后，进入长休息（而非短休）
  autoStartBreaks: true,    // 专注结束后是否自动开始休息
  autoStartFocus: false,    // 休息结束后是否自动开始专注（默认关闭，让用户手动开始）
};

// ============================================================================
// 设置读写（基于通用 readJSON/writeJSON）
// ============================================================================

function loadSettings() {
  const saved = readJSON('settings.json', null);
  return saved ? { ...defaultSettings, ...saved } : { ...defaultSettings };
}

function saveSettings(settings) {
  writeJSON('settings.json', settings);
}

// ============================================================================
// 统计数据读写
// ============================================================================

function loadStats() {
  return readJSON('stats.json', {});
}

function saveStats(stats) {
  writeJSON('stats.json', stats);
}

// ============================================================================
// 工具函数 & 常量
// ============================================================================

// 图标路径（多处使用，统一管理）
const ICON_PATH = path.join(__dirname, 'assets', 'icon.svg');

// 获取今天的日期字符串 (YYYY-MM-DD)
const getTodayKey = () => new Date().toISOString().split('T')[0];

// ============================================================================
// 全局状态变量
// ============================================================================

// mainWindow — 主窗口实例，null 表示尚未创建
// tray       — 系统托盘实例，null 表示尚未创建
// isQuitting — 标记用户是否正在退出应用
//               true:  用户点击了「退出」或按了 Cmd+Q → 真正退出
//               false: 用户点了关闭按钮 → 最小化到托盘（不退出）
let mainWindow = null;
let tray = null;
let isQuitting = false;

// ============================================================================
// 托盘图标创建
// ============================================================================

/**
 * 创建系统托盘图标
 *
 * 托盘图标很小（Windows 上通常是 16×16），需要从 SVG 源文件缩放得到。
 * 工作流程：
 * 1. 从 assets/icon.svg 加载图片
 * 2. 如果 SVG 加载失败（某些平台不支持），用内嵌的 SVG 数据 URL 兜底
 * 3. 缩放到 16×16 像素
 *
 * nativeImage.createFromPath() — 从文件路径创建 NativeImage
 * icon.isEmpty()               — 检查图片是否为空（加载失败）
 * nativeImage.createFromDataURL() — 从 data: URL 创建 NativeImage
 * icon.resize({ width, height })  — 缩放图片
 *
 * @returns {NativeImage} 16×16 的托盘图标
 */
function createTrayIcon() {
  const icon = nativeImage.createFromPath(ICON_PATH);

  // 如果 SVG 加载失败，使用内置的 SVG data URL 作为后备
  if (icon.isEmpty()) {
    const svgContent = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">'
      + '<circle cx="8" cy="9" r="7" fill="#e74c3c"/>'
      + '<rect x="7" y="1" width="2" height="4" fill="#2ecc71" rx="1"/>'
      + '</svg>';
    const dataUrl = 'data:image/svg+xml;base64,' + Buffer.from(svgContent).toString('base64');
    return nativeImage.createFromDataURL(dataUrl).resize({ width: 16, height: 16 });
  }

  return icon.resize({ width: 16, height: 16 });
}

// ============================================================================
// 主窗口创建
// ============================================================================

/**
 * 创建主应用窗口
 *
 * BrowserWindow 配置说明：
 * - width/height      — 窗口初始尺寸 420×600
 * - minWidth/minHeight — 最小尺寸限制，防止用户缩得太小导致 UI 变形
 * - title             — 窗口标题栏文字
 * - icon              — 窗口图标（显示在任务栏和标题栏）
 * - webPreferences    — 安全与性能配置
 *   - preload           — 预加载脚本路径（渲染进程加载前执行）
 *   - contextIsolation  — 启用上下文隔离（Electron 安全最佳实践）
 *   - nodeIntegration   — 禁用 Node.js 集成（防止渲染进程直接访问系统）
 * - show: false       — 先不显示窗口，等 ready-to-show 事件再显示（避免白屏闪烁）
 * - autoHideMenuBar   — 自动隐藏菜单栏（Windows/Linux 上默认可见）
 * - backgroundColor   — 窗口加载前的背景色（与 UI 暗色主题一致，减少闪烁感）
 */
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 420,
    height: 600,
    minWidth: 380,
    minHeight: 560,
    title: '番茄钟',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),  // 预加载脚本：暴露安全的 IPC API
      contextIsolation: true,   // 启用上下文隔离（安全）
      nodeIntegration: false,   // 禁用 Node 集成（安全）
    },
    show: false,                // 等页面加载完再显示
    frame: true,                // 保留原生窗口边框
    autoHideMenuBar: true,      // 隐藏菜单栏
    backgroundColor: '#1a1a2e', // 暗蓝色背景，与 CSS 主题一致
  });

  // 加载渲染进程的 HTML 页面
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // ready-to-show 事件：页面渲染完成，可以显示了
  // 用 once 而非 on：这个事件只需要处理一次
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // ===== 关键设计：关闭 ≠ 退出 =====
  // 当用户点击窗口关闭按钮时：
  // - 如果正在退出流程中 (isQuitting = true) → 正常关闭
  // - 如果只是关闭窗口               → 阻止关闭，改为隐藏窗口（最小化到托盘）
  //
  // event.preventDefault() 阻止默认的关闭行为
  // mainWindow.hide()      隐藏窗口（但进程仍在运行，托盘图标仍在）
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();  // 阻止窗口真正关闭
      mainWindow.hide();       // 隐藏窗口（最小化到托盘）
    }
  });
}

// ============================================================================
// 系统托盘创建
// ============================================================================

/**
 * 创建系统托盘
 *
 * 系统托盘提供：
 * 1. 一个番茄图标，始终显示在任务栏右侧
 * 2. 悬浮提示文字（tooltip）
 * 3. 右键菜单（显示窗口、开始/暂停、重置、退出）
 * 4. 双击切换窗口显示/隐藏
 */
function createTray() {
  const icon = createTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip('番茄钟 - 准备开始');

  // 初始化托盘右键菜单
  updateTrayMenu();

  // 双击托盘图标 → 切换窗口显示/隐藏
  // mainWindow.isVisible() — 检查窗口是否可见（注意：最小化也算不可见）
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show();
    }
  });
}

// ============================================================================
// 托盘菜单更新
// ============================================================================

/**
 * 根据当前计时器状态动态更新托盘右键菜单
 *
 * 菜单结构：
 * ┌─────────────────────────┐
 * │ 番茄钟 - 专注           │  ← 不可点击（显示当前模式）
 * │ 剩余: 23:15             │  ← 不可点击（显示剩余时间）
 * ├─────────────────────────┤
 * │ 显示窗口                │  ← 点击弹出主窗口
 * │ 暂停 / 开始             │  ← 根据运行状态动态切换文字
 * │ 重置                    │  ← 重置计时器
 * ├─────────────────────────┤
 * │ 退出                    │  ← 完全退出应用
 * └─────────────────────────┘
 *
 * Menu.buildFromTemplate() 从一个对象数组构建原生菜单
 * 每个菜单项可以设置：
 *   label    — 显示文字
 *   enabled  — 是否可点击（false 表示灰色不可选）
 *   type     — 'separator' 表示分割线
 *   click    — 点击回调函数
 *
 * @param {Object} timerState - 当前计时器状态
 * @param {boolean} timerState.isRunning - 是否正在运行
 * @param {boolean} timerState.isPaused  - 是否已暂停
 * @param {string} timerState.remainingText - 剩余时间文本 (如 "23:15")
 * @param {string} timerState.mode - 当前模式文本 (如 "专注")
 */
function updateTrayMenu(timerState = {}) {
  // 如果托盘还没创建，直接返回（防御性编程）
  if (!tray) return;

  // 解构提取状态字段，提供默认值
  const { isRunning, isPaused, remainingText, mode } = timerState;

  // 构建菜单模板
  const contextMenu = Menu.buildFromTemplate([
    // --- 状态显示区（不可操作） ---
    {
      label: `番茄钟 - ${mode || '准备开始'}`,
      enabled: false,  // 灰色显示，不可点击 — 仅作为信息展示
    },
    {
      label: remainingText ? `剩余: ${remainingText}` : '未开始',
      enabled: false,
    },

    // --- 分割线 ---
    { type: 'separator' },

    // --- 操作区 ---
    {
      label: '显示窗口',
      click: () => {
        if (mainWindow) {
          mainWindow.show();   // 显示窗口（如果已最小化到托盘）
          mainWindow.focus();  // 聚焦窗口，使其置顶
        }
      },
    },
    {
      // 动态文字：正在运行且未暂停 → 显示「暂停」；否则显示「开始」
      label: isRunning && !isPaused ? '暂停' : '开始',
      click: () => {
        if (mainWindow) {
          // 通过 IPC 向渲染进程发送 'tray-toggle' 事件
          // 渲染进程收到后会切换计时器状态
          mainWindow.webContents.send('tray-toggle');
        }
      },
    },
    {
      label: '重置',
      click: () => {
        if (mainWindow) {
          // 通过 IPC 向渲染进程发送 'tray-reset' 事件
          mainWindow.webContents.send('tray-reset');
        }
      },
    },

    // --- 分割线 ---
    { type: 'separator' },

    // --- 退出 ---
    {
      label: '退出',
      click: () => {
        // 设置退出标志 → 此时关闭窗口不会再被拦截
        // app.quit() 触发 before-quit → window-all-closed → 应用真正退出
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  // 将构建好的菜单设置到托盘
  tray.setContextMenu(contextMenu);
}

// ============================================================================
// IPC 通信处理器
// ============================================================================

// IPC (Inter-Process Communication) 是 Electron 中主进程和渲染进程之间的通信机制。
//
// 工作流程：
// 1. 渲染进程通过 preload.js 暴露的 API 调用 ipcRenderer.invoke('channel', data)
// 2. 主进程通过 ipcMain.handle('channel', handler) 监听并处理请求
// 3. handler 的返回值会被自动序列化并传回渲染进程
//
// 注意：ipcMain.handle 的 handler 可以返回 Promise，支持异步操作

// --------------------------------------------------------------------------
// 发送桌面通知
// --------------------------------------------------------------------------
// 当计时器归零时，渲染进程会请求发送通知
// Notification.isSupported() — 检查当前系统是否支持通知（Windows 8+ / macOS / Linux 都支持）
ipcMain.handle('send-notification', async (event, { title, body }) => {
  if (Notification.isSupported()) {
    const notification = new Notification({
      title,
      body,
      icon: ICON_PATH,  // 通知图标
    });
    notification.show();  // 弹出系统通知
    return true;          // 返回成功
  }
  return false;           // 返回失败
});

// --------------------------------------------------------------------------
// 更新托盘状态
// --------------------------------------------------------------------------
// 缓存上次托盘状态，避免每秒重建原生菜单
let lastTrayState = null;

// 渲染进程每秒调用此接口，更新托盘 tooltip 和右键菜单中的时间显示
ipcMain.handle('update-tray', async (event, timerState) => {
  if (!tray) return;

  // 仅在模式或运行状态变化时重建菜单（避免每秒重建原生菜单的开销）
  const stateKey = `${timerState.mode}|${timerState.isRunning}|${timerState.isPaused}`;
  if (stateKey !== lastTrayState) {
    lastTrayState = stateKey;
    updateTrayMenu(timerState);
  }

  // 每次更新轻量级的 tooltip 文字
  tray.setToolTip(timerState.remainingText
    ? `番茄钟 - ${timerState.mode}: ${timerState.remainingText}`
    : '番茄钟 - 准备开始');
});

// --------------------------------------------------------------------------
// 设置管理
// --------------------------------------------------------------------------

// 加载设置 — 从磁盘读取 settings.json
ipcMain.handle('load-settings', async () => {
  return loadSettings();
});

// 保存设置 — 将设置写入 settings.json
ipcMain.handle('save-settings', async (event, settings) => {
  saveSettings(settings);
  return true;
});

// --------------------------------------------------------------------------
// 统计管理
// --------------------------------------------------------------------------

// 加载全部统计数据
ipcMain.handle('load-stats', async () => {
  return loadStats();
});

// 保存全部统计数据
ipcMain.handle('save-stats', async (event, stats) => {
  saveStats(stats);
  return true;
});

// 记录一个番茄完成
// 工作流程：
// 1. 加载现有统计数据
// 2. 获取今天的日期字符串（YYYY-MM-DD 格式）
// 3. 将今天的番茄数 +1（如果今天还没有记录，从 0 开始）
// 4. 保存回磁盘
// 5. 返回更新后的完整统计数据
ipcMain.handle('record-pomodoro', async () => {
  const stats = loadStats();
  const today = getTodayKey();
  stats[today] = (stats[today] || 0) + 1;
  saveStats(stats);
  return stats;
});

// 获取今天的番茄完成数
ipcMain.handle('get-today-pomodoros', async () => {
  const stats = loadStats();
  return stats[getTodayKey()] || 0;
});

// 获取最近 7 天的番茄完成总数
ipcMain.handle('get-week-pomodoros', async () => {
  const stats = loadStats();
  const now = new Date();
  let count = 0;
  // 循环 7 天：今天、昨天、前天……一直到 6 天前
  for (let i = 0; i < 7; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);  // 向前推 i 天
    const key = d.toISOString().split('T')[0];
    count += stats[key] || 0;    // 累加该天的番茄数
  }
  return count;
});

// ============================================================================
// 应用生命周期
// ============================================================================

// app.whenReady() — Electron 初始化完成，可以开始创建窗口
// 返回一个 Promise，resolve 后执行回调
// 这是应用的「入口点」，所有初始化逻辑从这里开始
app.whenReady().then(() => {
  createWindow();  // 创建主窗口
  createTray();    // 创建系统托盘
});

// window-all-closed — 所有窗口都关闭时触发
// 在 macOS 上，通常应用在关闭所有窗口后仍保持活跃（菜单栏可见）
// 但我们的应用有托盘，所以这里什么都不做 — 保持进程运行
// 这个空回调覆盖了默认的「关闭所有窗口 = 退出应用」行为
app.on('window-all-closed', () => {
  // 不退出应用，让用户可以通过托盘继续控制
});

// before-quit — 应用即将退出时触发
// 设置 isQuitting 标志，确保后续的窗口 close 事件不会拦截退出
app.on('before-quit', () => {
  isQuitting = true;
});

// activate — macOS 特有事件：用户点击 Dock 图标时触发
// 如果窗口被隐藏到托盘了，点击 Dock 图标应该重新显示
// 在 Windows/Linux 上也可以作为备用（比如某些桌面环境）
app.on('activate', () => {
  if (mainWindow) {
    mainWindow.show();
  }
});
