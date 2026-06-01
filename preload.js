const { contextBridge, ipcRenderer } = require('electron');

// 通过 contextBridge 暴露安全的 API 给渲染进程
contextBridge.exposeInMainWorld('pomodoroAPI', {
  // 通知
  sendNotification: (title, body) => ipcRenderer.invoke('send-notification', { title, body }),

  // 托盘
  updateTray: (timerState) => ipcRenderer.invoke('update-tray', timerState),

  // 监听托盘事件
  onTrayToggle: (callback) => {
    ipcRenderer.on('tray-toggle', callback);
    return () => ipcRenderer.removeListener('tray-toggle', callback);
  },
  onTrayReset: (callback) => {
    ipcRenderer.on('tray-reset', callback);
    return () => ipcRenderer.removeListener('tray-reset', callback);
  },

  // 设置
  loadSettings: () => ipcRenderer.invoke('load-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),

  // 统计
  loadStats: () => ipcRenderer.invoke('load-stats'),
  saveStats: (stats) => ipcRenderer.invoke('save-stats', stats),
  recordPomodoro: () => ipcRenderer.invoke('record-pomodoro'),
  getTodayPomodoros: () => ipcRenderer.invoke('get-today-pomodoros'),
  getWeekPomodoros: () => ipcRenderer.invoke('get-week-pomodoros'),
});
