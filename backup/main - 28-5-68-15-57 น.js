// main.js of Electron Print Agent
const { app, BrowserWindow, ipcMain, Tray, Menu, shell } = require("electron");
const { exec } = require("child_process");
const path = require("path");
const fs = require("fs");
const express = require("express");
const { print } = require("pdf-to-printer");
const axios = require("axios");
const cors = require("cors");

const agentApp = express();
const agentPort = 9876; // Port for the agent's internal HTTP server
let mainWindow = null; // Initialize mainWindow to null
let tray = null;
app.isQuitting = false; // Flag to indicate if the app is actually quitting

// In-memory store for selected printers for the current session
let sessionSelectedPrinters = {
  sticker: "", // Empty string means system default or first available
  reportDoc: "", // Empty string means system default or first available
};
console.log("[Main] Initial sessionSelectedPrinters:", sessionSelectedPrinters);

let agentServerInstance = null; // To store the server instance

// --- Logging Function (sends to renderer and main console) ---
function logToRenderer(level, originalMessage) {
  const timestamp = new Date().toLocaleTimeString();
  let conciseMessageText = originalMessage; // Default to original message

  // Apply conciseness rules (ensure these are robust for all your messages)
  if (
    originalMessage.includes(
      "Print Agent Server listening at http://127.0.0.1:"
    )
  ) {
    const portMatch = originalMessage.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    const port =
      portMatch && portMatch[1] ? portMatch[1] : agentPort.toString();
    conciseMessageText = `Agent ready (Port ${port})`;
  } else if (originalMessage.includes("UI loaded. Agent initializing...")) {
    conciseMessageText = `UI ready. Agent init...`;
  } else if (originalMessage.includes("IPC: Fetching available printers...")) {
    conciseMessageText = `IPC: Fetching printers...`;
  } else if (originalMessage.includes("IPC: Found printers - ")) {
    conciseMessageText = originalMessage.split("IPC: Found printers - ")[1];
  } else if (
    originalMessage.includes("IPC: No printers found or list is empty.")
  ) {
    conciseMessageText = `IPC: No printers found.`;
  } else if (originalMessage.includes("Received print request.")) {
    const typeMatch = originalMessage.match(/Type: ([^,]+)/);
    const sourceType = originalMessage.includes("URL:")
      ? "URL"
      : originalMessage.includes("Base64: true")
      ? "Base64"
      : "Src?";
    conciseMessageText = `Job: ${
      typeMatch && typeMatch[1] ? typeMatch[1].trim() : "N/A"
    } (${sourceType})`;
  } else if (originalMessage.includes("Downloading PDF from")) {
    const urlPart = originalMessage.split("Downloading PDF from ")[1];
    conciseMessageText = `Download: ${
      urlPart ? urlPart.split("...")[0] : "source..."
    }`;
  } else if (originalMessage.includes("PDF downloaded and saved to")) {
    conciseMessageText = `Saved: ${path.basename(
      originalMessage.split("to ")[1]
    )}`;
  } else if (originalMessage.includes("Sending PDF to printer:")) {
    try {
      // Example: "Sending PDF to printer: C:\Users\...\dl-xxxx-Report-xxxx.pdf with options: {"printer":"Printer Name"}"
      const fileMatch = originalMessage.match(/printer: (.*?) with options:/);
      let file = "unknown_file.pdf";
      if (fileMatch && fileMatch[1]) {
        file = path.basename(fileMatch[1].trim());
      } else {
        // Fallback if "printer: " part is missing (e.g. when using system default)
        const sendingMatch = originalMessage.match(
          /Sending PDF to printer: (.*?) with options:/
        );
        if (sendingMatch && sendingMatch[1]) {
          file = path.basename(sendingMatch[1].trim());
        }
      }
      const optsMatch = originalMessage.match(/options: (\{.*\})/);
      const opts =
        optsMatch && optsMatch[1]
          ? JSON.parse(optsMatch[1])
          : { printer: "Default" };
      conciseMessageText = `Printing ${file} to ${
        opts.printer || "System Default"
      }`;
    } catch (e) {
      console.warn(
        '[logToRenderer] Error parsing "Sending PDF" log:',
        e,
        "Original:",
        originalMessage
      );
      conciseMessageText = `Printing job... (check main console for details)`;
    }
  } else if (originalMessage.includes("Print command sent successfully for")) {
    const fileMatch = originalMessage.match(/for (.*?) to/);
    conciseMessageText = `Sent: ${
      fileMatch && fileMatch[1] ? path.basename(fileMatch[1].trim()) : "job"
    }`;
  } else if (
    originalMessage.includes("Temporary PDF file") &&
    originalMessage.includes("deleted.")
  ) {
    conciseMessageText = `Cleaned: ${path.basename(
      originalMessage.split("file ")[1].split(" ")[0]
    )}`;
  } else if (originalMessage.includes("Error printing PDF:")) {
    conciseMessageText = `Print Fail: ${
      originalMessage.split("Error printing PDF: ")[1]
    }`;
  } else if (originalMessage.includes("Updated selected printer for jobType")) {
    const jobTypeMatch = originalMessage.match(/'(\w+)' to: '([^']*)'/);
    if (jobTypeMatch && jobTypeMatch[1]) {
      conciseMessageText = `Config: ${jobTypeMatch[1]} -> ${
        jobTypeMatch[2] || "Default"
      }`;
    } else {
      conciseMessageText = `Config: Printer selection updated.`;
    }
  } else if (originalMessage.includes("Health check OK.")) {
    conciseMessageText = `Health: OK`;
  }
  // Add more rules as needed for other messages

  const fullLogForMainConsole = `[Main Log - ${level.toUpperCase()}]: ${timestamp} - ${originalMessage}`;
  const logDataForRenderer = {
    level,
    message: `[${timestamp}] ${conciseMessageText}`,
  };

  console.log(fullLogForMainConsole);

  if (
    mainWindow &&
    mainWindow.webContents &&
    !mainWindow.isDestroyed() &&
    !mainWindow.webContents.isCrashed()
  ) {
    mainWindow.webContents.send("log-message", logDataForRenderer);
  } else if (
    level !== "info" ||
    !(
      conciseMessageText.includes("UI window hidden") ||
      conciseMessageText.includes("All UI windows closed")
    )
  ) {
    // Avoid warning spam when UI is intentionally hidden or closed (and app is in tray)
    console.warn(
      `[Main Warn] mainWindow or webContents not available for log: ${conciseMessageText}`
    );
  }
}
// --- Function to check printers using PowerShell (Windows specific) ---
function checkPrintersViaPowerShell() {
  return new Promise((resolve, reject) => {
    // Select-Object Name, PrinterStatus, Default, WorkOffline, QueuedJobCount
    // PrinterStatus codes: 1=Other, 2=Unknown, 3=Idle, 4=Printing, 5=Warmup, 6=Stopped printing, 7=Offline
    const command =
      "Get-Printer | Select-Object Name, PrinterStatus, Default | ConvertTo-Json -Compress";

    exec(
      `powershell.exe -Command "${command}"`,
      { maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          logToRenderer("error", `PowerShell exec error: ${error.message}`);
          console.error(`PowerShell exec error: ${error.message}`);
          console.error(`PowerShell stderr: ${stderr}`);
          // Try falling back to Electron's method if PowerShell fails
          if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents
              .getPrintersAsync()
              .then((electronPrinters) => {
                logToRenderer(
                  "warn",
                  "PowerShell failed, falling back to Electron API for printers."
                );
                resolve(
                  electronPrinters.map((p) => ({
                    name: p.name,
                    displayName: p.displayName || p.name,
                    description: p.description || "",
                    status: p.status, // This will be undefined or a number
                    isDefault: p.isDefault, // This might be undefined too
                    isOnline: undefined, // Indicate that status is from Electron API
                  }))
                );
              })
              .catch((fallbackError) => {
                logToRenderer(
                  "error",
                  `Electron API fallback for printers also failed: ${fallbackError.message}`
                );
                reject(fallbackError);
              });
          } else {
            reject(error);
          }
          return;
        }
        if (stderr) {
          logToRenderer("warn", `PowerShell stderr: ${stderr}`);
          // Continue if stdout might still be valid
        }

        try {
          const rawJson = stdout.trim();
          let psPrinters = JSON.parse(rawJson);

          // If Get-Printer returns a single object, JSON.parse might not make it an array
          if (
            !Array.isArray(psPrinters) &&
            typeof psPrinters === "object" &&
            psPrinters !== null
          ) {
            psPrinters = [psPrinters];
          }

          if (!Array.isArray(psPrinters)) {
            logToRenderer(
              "error",
              `PowerShell output was not a valid JSON array: ${rawJson}`
            );
            return reject(
              new Error("PowerShell output was not a valid JSON array.")
            );
          }

          const printers = psPrinters.map((printer) => {
            // PrinterStatus from PowerShell: 3 = Idle (Online), 7 = Offline
            // Other values: 1=Other, 2=Unknown, 4=Printing, 5=Warmup, 6=Stopped printing
            let isOnline;
            let statusText = "Unknown";
            switch (printer.PrinterStatus) {
              case 3: // Idle
                isOnline = true;
                statusText = "Online";
                break;
              case 4: // Printing
              case 5: // Warmup
                isOnline = true;
                statusText = "Busy";
                break;
              case 7: // Offline
                isOnline = false;
                statusText = "Offline";
                break;
              case 1: // Other
              case 2: // Unknown
              case 6: // Stopped printing
                isOnline = false; // Treat as effectively not ready
                statusText = "Issue/Unknown";
                break;
              default:
                isOnline = undefined; // Cannot determine definitively
                statusText = `Unknown (${printer.PrinterStatus})`;
            }

            return {
              name: printer.Name.trim(),
              displayName: printer.Name.trim(), // PowerShell gives Name
              description: "", // PowerShell command doesn't fetch this by default
              status: printer.PrinterStatus, // Keep raw PS status
              isDefault: printer.Default || false, // PowerShell 'Default' is boolean
              isOnline: isOnline,
              statusText: statusText, // Add the interpreted text status
            };
          });
          resolve(printers);
        } catch (parseError) {
          logToRenderer(
            "error",
            `Error parsing PowerShell output: ${
              parseError.message
            }. Output: ${stdout.substring(0, 500)}`
          );
          console.error(
            `Error parsing PowerShell output: ${parseError.message}. stdout was:`,
            stdout
          );
          // Fallback attempt on parse error as well
          if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents
              .getPrintersAsync()
              .then((electronPrinters) => {
                logToRenderer(
                  "warn",
                  "PowerShell parsing failed, falling back to Electron API for printers."
                );
                resolve(
                  electronPrinters.map((p) => ({
                    name: p.name,
                    displayName: p.displayName || p.name,
                    description: p.description || "",
                    status: p.status,
                    isDefault: p.isDefault,
                    isOnline: undefined,
                  }))
                );
              })
              .catch((fallbackError) => {
                logToRenderer(
                  "error",
                  `Electron API fallback (after PS parse error) for printers also failed: ${fallbackError.message}`
                );
                reject(fallbackError);
              });
          } else {
            reject(parseError);
          }
        }
      }
    );
  });
}
// --- Express App for Agent HTTP Server ---
function startPrintAgentServer() {
  if (agentServerInstance && agentServerInstance.listening) {
    console.log("[Main Process] Agent server is already running.");
    // Ensure UI gets status if it's ready
    if (
      mainWindow &&
      mainWindow.webContents &&
      !mainWindow.webContents.isDestroyed() &&
      !mainWindow.webContents.isLoading()
    ) {
      logToRenderer(
        "info",
        `Print Agent Server listening at http://127.0.0.1:${agentPort}`
      );
    }
    return Promise.resolve(agentServerInstance);
  }

  console.log("[Main Process] Attempting to start Agent server...");
  return new Promise((resolve, reject) => {
    agentApp.use(cors()); // Configure CORS appropriately for your environment
    agentApp.use(express.json({ limit: "50mb" }));

    agentApp.post("/print-pdf", async (req, res) => {
      const { pdfUrl, pdfBase64, jobType } = req.body;
      const requestLog = `URL: ${
        pdfUrl ? pdfUrl.substring(pdfUrl.lastIndexOf("/") + 1) : "N/A"
      }, Base64: ${!!pdfBase64}, Type: ${jobType || "N/A"}`;
      logToRenderer("info", `Received print request. ${requestLog}`);

      if (!pdfUrl && !pdfBase64) {
        logToRenderer("error", "Request missing PDF source (URL/Base64).");
        return res.status(400).send("Missing pdfUrl or pdfBase64");
      }

      let printerToUse = null;
      if (
        jobType &&
        sessionSelectedPrinters[jobType] &&
        sessionSelectedPrinters[jobType] !== ""
      ) {
        printerToUse = sessionSelectedPrinters[jobType];
        logToRenderer(
          "info",
          `Job type '${jobType}' -> Using session selected printer: '${printerToUse}'.`
        );
      } else {
        logToRenderer(
          "info",
          `Job type '${
            jobType || "N/A"
          }' -> No specific printer selected for session. Using system default.`
        );
      }

      let tempPdfPath;
      const tempDir = path.join(app.getPath("temp"), "print-agent-jobs");
      if (!fs.existsSync(tempDir)) {
        try {
          fs.mkdirSync(tempDir, { recursive: true });
        } catch (mkdirErr) {
          logToRenderer(
            "error",
            `Failed to create temp directory ${tempDir}: ${mkdirErr.message}`
          );
          return res
            .status(500)
            .send(`Internal error: Cannot create temp directory.`);
        }
      }

      try {
        if (pdfBase64) {
          tempPdfPath = path.join(tempDir, `job-${Date.now()}-base64.pdf`);
          const pdfBuffer = Buffer.from(pdfBase64, "base64");
          fs.writeFileSync(tempPdfPath, pdfBuffer);
          logToRenderer("info", `PDF from Base64 saved to ${tempPdfPath}`);
        } else if (pdfUrl) {
          const filenameFromUrl =
            decodeURIComponent(pdfUrl.substring(pdfUrl.lastIndexOf("/") + 1)) ||
            `unknownfile-${Date.now()}.pdf`;
          tempPdfPath = path.join(
            tempDir,
            `dl-${Date.now()}-${filenameFromUrl.replace(
              /[^a-zA-Z0-9_.-]/g,
              "_"
            )}`
          ); // Sanitize filename
          logToRenderer("info", `Downloading PDF from ${pdfUrl}...`);
          //logToRenderer("info", `Downloading PDF`);
          const response = await axios({
            url: pdfUrl,
            method: "GET",
            responseType: "arraybuffer",
            timeout: 30000,
          });
          fs.writeFileSync(tempPdfPath, response.data);
          logToRenderer("info", `PDF downloaded and saved to ${tempPdfPath}`);
        }

        const options = {};
        if (printerToUse) {
          options.printer = printerToUse;
        }

        logToRenderer(
          "info",
          `Sending PDF to printer: ${tempPdfPath} with options: ${JSON.stringify(
            options
          )}`
        );
        await print(tempPdfPath, options);
        logToRenderer(
          "success",
          `Print command sent successfully for ${path.basename(
            tempPdfPath
          )} to ${options.printer || "Default"}.`
        );
        res
          .status(200)
          .send(
            `Job '${jobType || "Task"}' sent to printer '${
              options.printer || "Default"
            }'.`
          );
      } catch (error) {
        const baseFileName = tempPdfPath
          ? path.basename(tempPdfPath)
          : "unknown_file";
        const errorMsg =
          error.message.includes("ไม่ใช่พรินเตอร์ที่ถูกต้อง") ||
          error.message.toLowerCase().includes("invalid printer name")
            ? `${error.message}. Check selected printer: '${
                printerToUse || "System Default"
              }'`
            : error.message;
        logToRenderer(
          "error",
          `Error printing PDF '${baseFileName}': ${errorMsg}`
        );
        res.status(500).send(`Error printing: ${errorMsg}`);
      } finally {
        if (tempPdfPath && fs.existsSync(tempPdfPath)) {
          try {
            fs.unlinkSync(tempPdfPath);
            logToRenderer(
              "info",
              `Temporary PDF file ${path.basename(tempPdfPath)} deleted.`
            );
          } catch (unlinkError) {
            logToRenderer(
              "error",
              `Failed to delete temp file ${path.basename(tempPdfPath)}: ${
                unlinkError.message
              }`
            );
          }
        }
      }
    });

    agentApp.get("/health", (req, res) => {
      logToRenderer("info", "Health check OK.");
      res.status(200).send("Print Agent is running healthy.");
    });

    agentServerInstance = agentApp
      .listen(agentPort, "0.0.0.0", () => {
        console.log(
          `[Main Process DEBUG] Server is definitely listening on port ${agentPort}.`
        );
        // Log "Agent ready" from here. If UI is not ready yet, logToRenderer will handle it.
        // If UI is ready, it will receive it.
        logToRenderer(
          "info",
          `Print Agent Server listening at http://127.0.0.1:${agentPort}`
        );
        resolve(agentServerInstance);
      })
      .on("error", (err) => {
        agentServerInstance = null;
        const errorMsg = `Agent Server Error: ${err.message}. Port ${agentPort} might be in use.`;
        logToRenderer("error", errorMsg);
        if (mainWindow && mainWindow.webContents && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("server-error", errorMsg);
        }
        reject(err);
      });
  });
}

// --- Electron Window and App Lifecycle ---
function createWindow() {
  // If window already exists, just show and focus it
  if (mainWindow && !mainWindow.isDestroyed()) {
    console.log(
      "[Main Process] createWindow called, mainWindow exists. Showing and focusing."
    );
    mainWindow.show();
    mainWindow.focus();
    // If server is running and UI is re-shown, ensure it gets the status
    if (
      agentServerInstance &&
      agentServerInstance.listening &&
      mainWindow.webContents &&
      !mainWindow.webContents.isLoading()
    ) {
      logToRenderer(
        "info",
        `Print Agent Server listening at http://127.0.0.1:${agentPort}`
      );
    }
    return;
  }

  console.log("[Main Process] Creating new application window.");
  mainWindow = new BrowserWindow({
    width: 900,
    height: 750,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: true, // Enable DevTools for easier debugging
    },
    icon: path.join(__dirname, "assets", "icon.ico"), // Ensure you have this icon in an 'assets' folder
  });

  mainWindow.loadFile("index.html");
  // mainWindow.webContents.openDevTools(); // Uncomment to open DevTools on start

  mainWindow.webContents.on("did-finish-load", async () => {
    console.log(
      '[Main Process DEBUG] Event "did-finish-load" fired for mainWindow.'
    );
    logToRenderer("info", "UI loaded. Agent initializing...");
    mainWindow.webContents.send("app-paths", {
      tempDir: path.join(app.getPath("temp"), "print-agent-jobs"),
    });

    // Start the agent server if it hasn't been started yet (e.g. on first window load)
    // Or, if it's already running, ensure the UI gets the "Agent ready" message.
    if (!agentServerInstance || !agentServerInstance.listening) {
      console.log(
        "[Main Process] UI finished loading. Attempting to start agent server now."
      );
      try {
        await startPrintAgentServer();
        // The logToRenderer for "Agent ready" is called within startPrintAgentServer upon successful listen
        console.log(
          "[Main Process] Agent server started successfully after UI loaded."
        );
      } catch (error) {
        console.error(
          "[Main Process] CRITICAL: Failed to start agent server after UI loaded:",
          error
        );
      }
    } else {
      // Server is already running, make sure the newly loaded UI gets the status
      console.log(
        "[Main Process] UI finished loading, server was already running. Resending status."
      );
      logToRenderer(
        "info",
        `Print Agent Server listening at http://127.0.0.1:${agentPort}`
      );
    }
    // << ส่งสัญญาณว่า UI และ Main Process พร้อมสำหรับขั้นตอนต่อไป (เช่น การดึง printers) >>
    console.log('[Main Process DEBUG] Sending "ui-fully-ready" to renderer.');
    mainWindow.webContents.send("ui-fully-ready");
  });

  mainWindow.on("close", (event) => {
    if (!app.isQuitting) {
      event.preventDefault(); // Prevent the window from closing
      mainWindow.hide(); // Hide it instead
      logToRenderer("info", "UI window hidden. Agent continues in tray.");
      console.log("[Main Process] Window hidden instead of closed.");
    } else {
      console.log("[Main Process] Window closing because app is quitting.");
      // Allow window to close if app.isQuitting is true
    }
  });

  mainWindow.on("closed", () => {
    console.log("[Main Process] mainWindow has been closed and destroyed.");
    mainWindow = null; // Dereference the window object
  });
}

function createTray() {
  const iconName = process.platform === "win32" ? "icon.ico" : "icon.png";
  const iconPath = path.join(__dirname, "assets", iconName);

  if (fs.existsSync(iconPath)) {
    if (tray) {
      console.log("[Main Process] Tray icon already exists.");
      return;
    }
    tray = new Tray(iconPath);
    const contextMenu = Menu.buildFromTemplate([
      {
        label: "Show/Hide Agent",
        click: () => {
          if (!mainWindow || mainWindow.isDestroyed()) {
            createWindow();
          } else {
            mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show();
          }
        },
      },
      { type: "separator" },
      {
        label: "Quit Agent",
        click: () => {
          app.isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setToolTip("Print Agent Status");
    tray.setContextMenu(contextMenu);
    tray.on("click", () => {
      // Left click on tray
      if (!mainWindow || mainWindow.isDestroyed()) {
        createWindow();
      } else {
        mainWindow.isVisible() ? mainWindow.focus() : mainWindow.show();
      }
    });
    // Log for tray creation can be sent if UI is ready, or will be picked up by UI later
    logToRenderer("info", "Tray icon created.");
  } else {
    logToRenderer(
      "warn",
      `Tray icon not found at ${iconPath}. Tray not created.`
    );
    console.warn(
      `Tray icon not found at ${iconPath}. Tray will not be created.`
    );
  }
}

// --- App Event Listeners ---
app.on("before-quit", () => {
  console.log('[Main Process] App "before-quit" event.');
  logToRenderer("info", "Agent is quitting...");
  app.isQuitting = true;
  if (agentServerInstance) {
    console.log("[Main Process] Closing agent server before quit.");
    agentServerInstance.close((err) => {
      if (err) console.error("[Main Process] Error closing agent server:", err);
      else console.log("[Main Process] Agent server closed.");
    });
  }
});

app.on("window-all-closed", () => {
  if (app.isQuitting) {
    logToRenderer("info", "All windows closed and app is quitting.");
    app.quit();
  } else {
    logToRenderer(
      "info",
      "All UI windows closed. Agent continues in tray (if tray enabled)."
    );
    console.log(
      "[Main Process] All windows closed, but app is not quitting (tray mode)."
    );
  }
});

app.whenReady().then(async () => {
  console.log("[Main Process] App is ready.");

  // Create the main window. The agent server will be started from within the
  // 'did-finish-load' event of this window to ensure UI is ready for logs.
  createWindow();
  createTray();

  app.on("activate", () => {
    console.log("[Main Process] App activated.");
    if (
      BrowserWindow.getAllWindows().length === 0 ||
      (mainWindow && mainWindow.isDestroyed())
    ) {
      createWindow();
    } else if (mainWindow && !mainWindow.isVisible()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

// --- IPC Handlers ---
// --- IPC Handlers ---
ipcMain.handle("get-printers", async () => {
  logToRenderer("info", "IPC: Fetching available printers (PowerShell)...");
  try {
    // For Windows, use PowerShell. For other OS, you'd need different commands or rely on Electron's default.
    if (process.platform === "win32") {
      const printers = await checkPrintersViaPowerShell();
      // Log the result for main process debugging
      const printerDetailsForLog = printers.map((p) => ({
        name: p.name,
        status: p.status,
        isOnline: p.isOnline,
        isDefaultPS: p.Default,
      }));
      console.log(
        "[Main IPC get-printers] Printers from PowerShell:",
        JSON.stringify(printerDetailsForLog)
      );
      logToRenderer(
        "info",
        `IPC: Found printers (PowerShell) - ${
          printers.map((p) => p.name).join("; ") || "None"
        }`
      );
      return printers; // This array now has name, status (PS code), isOnline, statusText, Default (PS)
    } else {
      logToRenderer(
        "warn",
        "IPC: PowerShell method is for Windows only. Falling back to Electron API."
      );
      if (
        !mainWindow ||
        mainWindow.isDestroyed() ||
        !mainWindow.webContents ||
        mainWindow.webContents.isDestroyed()
      ) {
        logToRenderer(
          "warn",
          `IPC Warn: Main window not available for Electron API fallback.`
        );
        return [];
      }
      const electronPrinters = await mainWindow.webContents.getPrintersAsync();
      logToRenderer(
        "info",
        `IPC: Found printers (Electron API) - ${
          electronPrinters.map((p) => p.name).join("; ") || "None"
        }`
      );
      return electronPrinters.map((p) => ({
        // Adapt Electron's output to a somewhat similar structure
        name: p.name,
        displayName: p.displayName || p.name,
        description: p.description || "",
        status: p.status, // This was the one that was undefined for you
        isDefault: p.isDefault,
        isOnline: undefined, // We don't have a reliable interpretation from Electron's status code directly here
        statusText: `Electron Status: ${
          p.status === undefined ? "N/A" : p.status
        }`,
      }));
    }
  } catch (error) {
    logToRenderer("error", `IPC Error: Getting printers - ${error.message}`);
    console.error("Error in get-printers IPC handler:", error);
    return []; // Ensure an array is always returned on error
  }
});

ipcMain.on("open-temp-folder", (event, tempDirPath) => {
  logToRenderer("info", `IPC: Request to open temp folder: ${tempDirPath}`);
  if (
    tempDirPath &&
    typeof tempDirPath === "string" &&
    fs.existsSync(tempDirPath)
  ) {
    shell.openPath(tempDirPath).catch((err) => {
      logToRenderer(
        "error",
        `IPC Error: Failed to open temp folder ${tempDirPath}: ${err.message}`
      );
    });
  } else {
    logToRenderer(
      "warn",
      `IPC Warn: Temp folder path invalid or does not exist: ${tempDirPath}`
    );
  }
});

ipcMain.on("update-selected-printer", (event, { jobType, printerName }) => {
  if (sessionSelectedPrinters.hasOwnProperty(jobType)) {
    sessionSelectedPrinters[jobType] = printerName;
    logToRenderer(
      "info",
      `Updated selected printer for jobType '${jobType}' to: '${
        printerName || "System Default"
      }' (session only).`
    );
    console.log(
      "[Main] Updated sessionSelectedPrinters:",
      sessionSelectedPrinters
    );
  } else {
    logToRenderer(
      "warn",
      `IPC Warn: Received update for unknown jobType '${jobType}'.`
    );
  }
});
