// preload.js
const { contextBridge, ipcRenderer } = require("electron");
console.log("[Preload] Script loaded.");

contextBridge.exposeInMainWorld("electronAPI", {
  // Existing
  getPrinters: () => ipcRenderer.invoke("get-printers"),
  openTempFolder: (path) => ipcRenderer.send("open-temp-folder", path),
  onLogMessage: (callback) =>
    ipcRenderer.on("log-message", (_event, value) => callback(value)),
  onServerError: (callback) =>
    ipcRenderer.on("server-error", (_event, value) => callback(value)),
  onAppPaths: (callback) =>
    ipcRenderer.on("app-paths", (_event, value) => callback(value)),
  removeListener: (channel, callback) =>
    ipcRenderer.removeListener(channel, callback),

  // New/Modified for session-only printer selection
  // Main process will store these selections in its memory for the current session
  updateSelectedPrinter: (jobType, printerName) =>
    ipcRenderer.send("update-selected-printer", { jobType, printerName }),
  onUIFullyReady: (callback) =>
    ipcRenderer.on("ui-fully-ready", (_event) => callback()),

  // Auto-updater
  onUpdateStatus: (callback) =>
    ipcRenderer.on("update-status", (_event, value) => callback(value)),
  downloadUpdate: () => ipcRenderer.send("update-download"),
  installUpdate: () => ipcRenderer.send("update-install"),
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
  saveBlankPE: () => ipcRenderer.invoke("save-blank-pe"),
  checkForUpdates: () => ipcRenderer.send("check-for-updates"),
});
console.log("[Preload] electronAPI exposed to main world.");
