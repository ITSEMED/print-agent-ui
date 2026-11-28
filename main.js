// main.js of Electron Print Agent
const { app, BrowserWindow, ipcMain, Tray, Menu, shell } = require("electron");
const { exec } = require("child_process");
const path = require("path");
const fs = require("fs");
const express = require("express");
const { print } = require("pdf-to-printer");
const axios = require("axios");
const cors = require("cors");
const { autoUpdater } = require("electron-updater");

const agentApp = express();
agentApp.use(express.json({ limit: "50mb" }));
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

// --- จับเวลางานพิมพ์ (หาว่าช้าตรงไหน) ---
// "ได้ไฟล์" = ดาวน์โหลด (on-cloud) หรือสร้าง PDF ในเครื่อง (on-premise)
// "print" = เวลาที่ print() ใช้ (เปิด SumatraPDF + ส่งเข้าคิว Windows) — print() เสร็จแล้วกระดาษยังไม่ออก
//   แปลว่ารอที่ตัวเครื่องพิมพ์ (วอร์มเครื่อง/ตื่นจาก sleep/ส่งผ่านเครือข่าย)
const jobLabel = (jobType) =>
  jobType === "reportDoc" ? "PE" : jobType === "sticker" ? "Sticker" : jobType;

function logJobTiming(jobType, t0, tFile, tPrinted, sizeBytes, fileStep) {
  const sizeKB = sizeBytes ? ` (${Math.round(sizeBytes / 1024)} KB)` : "";
  logToRenderer(
    "info",
    `⏱ ${jobLabel(jobType)}: ${fileStep} ${tFile - t0}ms${sizeKB}, print ${
      tPrinted - tFile
    }ms, รวม ${tPrinted - t0}ms`
  );
}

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
// --- สถานะเครื่องพิมพ์ ---
// Get-Printer.PrinterStatus เป็น bit flag (PRINTER_STATUS_*) ไม่ใช่รหัส 1-7 ของ WMI
// เช่น 0 = Normal, 128 = Offline, 131072 = TonerLow
const PRINTER_STATUS_FLAGS = [
  [0x1, "Paused", "error"],
  [0x2, "Error", "error"],
  [0x8, "Paper Jam", "error"],
  [0x10, "Paper Out", "error"],
  [0x40, "Paper Problem", "error"],
  [0x80, "Offline", "offline"],
  [0x400, "Printing", "busy"],
  [0x1000, "Not Available", "offline"],
  [0x10000, "Warming Up", "busy"],
  [0x20000, "Toner Low", "warn"],
  [0x40000, "No Toner", "error"],
  [0x100000, "User Intervention", "error"],
  [0x400000, "Door Open", "error"],
  [0x800000, "Server Unknown", "offline"],
  [0x1000000, "Power Save", "warn"],
];

function decodePrinterStatus(status) {
  const flags = PRINTER_STATUS_FLAGS.filter(([bit]) => (status & bit) !== 0);
  const bad = flags.filter(([, , kind]) => kind === "error" || kind === "offline");
  if (bad.length > 0) {
    return { isOnline: false, statusText: bad.map(([, name]) => name).join(", ") };
  }
  const notes = flags.map(([, name]) => name);
  return {
    isOnline: true,
    statusText: notes.length ? `Online (${notes.join(", ")})` : "Online",
  };
}

// เครื่องพิมพ์ USB: Windows ยังรายงาน Normal แม้ถอดสายแล้ว และสร้าง "(Copy N)" ใหม่ทุกครั้ง
// ที่เสียบเครื่องคนละตัว เลยต้องดูจาก PnP device ว่าพอร์ต (USB001, USB002, ...) ไหนเสียบอยู่จริง
// InstanceId ของ device ลงท้ายด้วยชื่อพอร์ต เช่น USBPRINT\BIRCHBP-744_PLUS\6&B825D1D&0&USB002
function buildUsbPortPresence(devices) {
  const presence = new Map(); // "USB002" -> true/false
  for (const d of devices || []) {
    const match = d && typeof d.InstanceId === "string" && d.InstanceId.match(/&(USB\d+)$/i);
    if (!match) continue;
    const port = match[1].toUpperCase();
    presence.set(port, presence.get(port) === true || d.Present === true);
  }
  return presence;
}

// --- Function to check printers using PowerShell (Windows specific) ---
function checkPrintersViaPowerShell() {
  return new Promise((resolve, reject) => {
    // ห้ามใช้ " ในคำสั่ง เพราะถูกครอบด้วย "..." ตอนส่งให้ powershell.exe
    const command =
      "$p = @(Get-Printer | Select-Object Name, PrinterStatus, Default, PortName); " +
      "$d = @(Get-PnpDevice -Class Printer -ErrorAction SilentlyContinue | Select-Object InstanceId, Present); " +
      "@{ printers = $p; devices = $d } | ConvertTo-Json -Compress -Depth 3";

    exec(
      `chcp 65001 > nul && powershell.exe -NoProfile -Command "${command}"`,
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
          const parsed = JSON.parse(rawJson);
          // ConvertTo-Json แปลง array ที่มีตัวเดียวเป็น object เดี่ยว
          const asArray = (v) => (Array.isArray(v) ? v : v ? [v] : []);
          const psPrinters = asArray(parsed?.printers).filter(Boolean);
          const pnpDevices = asArray(parsed?.devices).filter(Boolean);
          const usbPortPresence = buildUsbPortPresence(pnpDevices);

          if (!parsed || typeof parsed !== "object") {
            logToRenderer(
              "error",
              `PowerShell output was not a valid JSON array: ${rawJson}`
            );
            return reject(
              new Error("PowerShell output was not a valid JSON array.")
            );
          }

          const printers = psPrinters.map((printer) => {
            let { isOnline, statusText } = decodePrinterStatus(
              Number(printer.PrinterStatus) || 0
            );

            const port = String(printer.PortName || "").trim().toUpperCase();
            if (/^USB\d+$/.test(port) && usbPortPresence.size > 0) {
              if (usbPortPresence.get(port) !== true) {
                isOnline = false;
                statusText = `ไม่ได้เสียบ (${port})`;
              } else if (isOnline) {
                statusText = statusText.replace(/^Online/, `Online - เสียบอยู่ ${port}`);
              }
            }

            return {
              name: printer.Name.trim(),
              displayName: printer.Name.trim(), // PowerShell gives Name
              description: "", // PowerShell command doesn't fetch this by default
              status: printer.PrinterStatus, // Keep raw PS status
              portName: printer.PortName || "",
              isDefault: printer.Default || false,
              isOnline: isOnline,
              statusText: statusText,
            };
          });

          // ตัวที่ใช้ได้ขึ้นก่อน จะได้ไม่ต้องไล่หาใน Copy 1..N
          const rank = (p) => (p.isOnline === true ? 0 : p.isOnline === false ? 2 : 1);
          printers.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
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
    // Chrome Private Network Access: หน้าเว็บ public (https://...) ต้องได้ header นี้กลับไป
    // ตอน preflight ถึงจะยอมยิง request เข้า 127.0.0.1 ได้ ไม่งั้นโดนบล็อกด้วย
    // "Permission was denied to access the 'loopback' address space"
    agentApp.use((req, res, next) => {
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      next();
    });
    agentApp.use(cors()); // Configure CORS appropriately for your environment
    agentApp.use(express.json({ limit: "50mb" }));

    agentApp.post("/print-pdf", async (req, res) => {
      const t0 = Date.now();
      try {
        const { pdfUrl, jobType } = req.body;
        logToRenderer(
          "info",
          `Received print request. Type: ${jobType}, URL: ${pdfUrl}`
        );

        // สร้างชื่อไฟล์ที่จะบันทึก
        const timestamp = new Date().getTime();
        const fileName = `${jobType}-${timestamp}.pdf`;
        const tempDir = path.join(app.getPath("temp"), "print-agent-jobs");
        if (!fs.existsSync(tempDir)) {
          fs.mkdirSync(tempDir, { recursive: true });
        }
        const tempFilePath = path.join(tempDir, fileName);

        // ดาวน์โหลดและบันทึก PDF
        const response = await axios.get(pdfUrl, {
          responseType: "arraybuffer",
          timeout: 30000,
        });

        // บันทึกไฟล์
        await fs.promises.writeFile(tempFilePath, response.data);
        const tFile = Date.now();
        logToRenderer("info", `PDF saved to: ${tempFilePath}`);

        let printOptions = {
          printer: sessionSelectedPrinters[jobType] || "",
        };

        if (jobType === "reportDoc") {
          // สำหรับ PE Form - ใช้การตั้งค่าเดิม
          printOptions = {
            ...printOptions,
            silent: true,
          };
        } else if (jobType === "sticker") {
          // ตั้งค่าสำหรับ TSC TTP-244 Pro แบบ ismedallion
          printOptions = {
            ...printOptions,
            paperSize: {
              width: "80mm",
              height: "30mm",
              name: "ismedallion",
            },
            orientation: "landscape",
            // ไม่ต้องใช้ raw commands เพราะใช้การตั้งค่าจาก driver โดยตรง
            silent: true,
            scale: "noscale", // ป้องกันการปรับขนาดอัตโนมัติ
            fit: false, // ป้องกันการ fit อัตโนมัติ
          };
        }

        // สั่งพิมพ์
        logToRenderer(
          "info",
          `Printing ${fileName} with options: ${JSON.stringify(printOptions)}`
        );
        await print(tempFilePath, printOptions);
        logJobTiming(jobType, t0, tFile, Date.now(), response.data?.byteLength, "ดาวน์โหลด");

        // ลบไฟล์หลังจากพิมพ์เสร็จ
        try {
          await fs.promises.unlink(tempFilePath);
          logToRenderer("info", `Deleted temp file: ${fileName}`);
        } catch (deleteError) {
          logToRenderer(
            "warn",
            `Failed to delete temp file: ${fileName} - ${deleteError.message}`
          );
        }

        res.send("Print job sent successfully");
      } catch (error) {
        logToRenderer("error", `Print error (หลัง ${Date.now() - t0}ms): ${error.message}`);
        console.error("Print error details:", error);
        res.status(500).send(error.message);
      }
    });

    // New endpoint: accept raw data, generate PDF locally, then print
    agentApp.post("/print-pdf-data", async (req, res) => {
      const t0 = Date.now();
      try {
        const { jobType, payload } = req.body;
          
        if (!jobType || !payload) {
          console.log('Missing jobType or payload');
          logToRenderer("error", "Missing jobType or payload");
          return res.status(400).json({ message: "Missing jobType or payload" });
        }

        logToRenderer(
          "info",
          `Received print-data request. Type: ${jobType}`
        );


        // Dynamically import ESM PDF services
        let pdfBuffer = null;
        if (jobType === "reportDoc") {
          const { generatePEFormBuffer } = await import(
            `file://${path.join(__dirname, "./pdf/peform.service.js").replace(/\\/g, '/')}`
          );
          const { hn, apiData } = payload || {};
          if (!hn) {
            return res.status(400).json({ message: "Missing hn in payload" });
          }
          
          // DateReg เป็น Int ปี พ.ศ. (เช่น 2568) หรือ null — ห้ามแปลงด้วย new Date()
          // เพราะ new Date(2568) = 1970 (นับเป็นมิลลิวินาที) แล้ว +543 กลายเป็นปี 2513
          // ส่งต่อค่าที่ได้รับมาตามเดิมเลย
          pdfBuffer = await generatePEFormBuffer(hn, false, null, apiData || null);
          if (!pdfBuffer) {
            return res.status(400).json({ message: "PE buffer is empty" });
          }
        } else if (jobType === "sticker") {
          const { generateCheckupStickersBuffer } = await import(
            `file://${path.join(__dirname, "./pdf/sticker.service.js").replace(/\\/g, '/')}`
          );
          const {
            employeeIds,
            checkupItemIds,
            includeQRCode = true,
            stationData = null,
            apiData = null,
            includeNoteSticker = true,
          } = payload || {};

          if (!Array.isArray(employeeIds) || employeeIds.length === 0) {
            return res.status(400).json({ message: "Missing employeeIds" });
          }
          if (!Array.isArray(checkupItemIds) || checkupItemIds.length === 0) {
            return res.status(400).json({ message: "Missing checkupItemIds" });
          }
          pdfBuffer = await generateCheckupStickersBuffer(
            employeeIds,
            checkupItemIds,
            includeQRCode,
            stationData,
            apiData,
            includeNoteSticker
          );
        } else {
          return res.status(400).json({ message: `Unsupported jobType: ${jobType}` });
        }

        // Save to temp file
        const timestamp = new Date().getTime();
        const fileName = `${jobType}-${timestamp}.pdf`;
        const tempDir = path.join(app.getPath("temp"), "print-agent-jobs");
        if (!fs.existsSync(tempDir)) {
          fs.mkdirSync(tempDir, { recursive: true });
        }
        const tempFilePath = path.join(tempDir, fileName);
        await fs.promises.writeFile(tempFilePath, pdfBuffer);
        const tFile = Date.now();
        logToRenderer("info", `PDF saved to: ${tempFilePath}`);

        // Print options
        let printOptions = {
          printer: sessionSelectedPrinters[jobType] || "",
        };

        if (jobType === "reportDoc") {
          printOptions = {
            ...printOptions,
            silent: true,
          };
        } else if (jobType === "sticker") {
          printOptions = {
            ...printOptions,
            paperSize: {
              width: "80mm",
              height: "30mm",
              name: "ismedallion",
            },
            orientation: "landscape",
            silent: true,
            scale: "noscale",
            fit: false,
          };
        }

        // Print
        logToRenderer(
          "info",
          `Printing ${fileName} with options: ${JSON.stringify(printOptions)}`
        );
        await print(tempFilePath, printOptions);
        logJobTiming(jobType, t0, tFile, Date.now(), pdfBuffer?.length, "สร้าง PDF");

        // Cleanup
        try {
          await fs.promises.unlink(tempFilePath);
          logToRenderer("info", `Deleted temp file: ${fileName}`);
        } catch (deleteError) {
          logToRenderer(
            "warn",
            `Failed to delete temp file: ${fileName} - ${deleteError.message}`
          );
        }

        res.send("Print job (data) sent successfully");
      } catch (error) {
        logToRenderer("error", `Print-data error (หลัง ${Date.now() - t0}ms): ${error.message}`);
        console.error("Print-data error details:\n", error);
        res.status(500).send(error.message);
      }
    });

    agentApp.post("/print-blank-pe", async (req, res) => {
      try {
        logToRenderer("info", "Received blank PE form print request");
        const { generateBlankPEFormBuffer } = await import(
          `file://${path.join(__dirname, "./pdf/peform.service.js").replace(/\\/g, '/')}`
        );
        const pdfBuffer = await generateBlankPEFormBuffer();
        const timestamp = new Date().getTime();
        const fileName = `blank-pe-${timestamp}.pdf`;
        const tempDir = path.join(app.getPath("temp"), "print-agent-jobs");
        if (!fs.existsSync(tempDir)) {
          fs.mkdirSync(tempDir, { recursive: true });
        }
        const tempFilePath = path.join(tempDir, fileName);
        await fs.promises.writeFile(tempFilePath, pdfBuffer);
        logToRenderer("info", `Blank PE PDF saved to: ${tempFilePath}`);
        const printOptions = {
          printer: sessionSelectedPrinters["reportDoc"] || "",
          silent: true,
        };
        logToRenderer("info", `Printing blank PE with options: ${JSON.stringify(printOptions)}`);
        await print(tempFilePath, printOptions);
        try {
          await fs.promises.unlink(tempFilePath);
          logToRenderer("info", `Deleted temp file: ${fileName}`);
        } catch (deleteError) {
          logToRenderer("warn", `Failed to delete temp file: ${fileName} - ${deleteError.message}`);
        }
        res.send("Blank PE form print job sent successfully");
      } catch (error) {
        logToRenderer("error", `Blank PE print error: ${error.message}`);
        console.error("Blank PE print error details:\n", error);
        res.status(500).send(error.message);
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
      devTools: !app.isPackaged, // Enable/Disable DevTools for easier debugging
    },
    icon: path.join(__dirname, "assets", "icon.ico"), // Ensure you have this icon in an 'assets' folder
  });

  // ================== เพิ่มส่วนนี้เข้าไป ==================
  // ลบ Menu Bar ออกไปเลยเมื่อเป็น Production Build (.exe)
  // แต่จะยังคงแสดงไว้ในโหมด Development เพื่อให้ Debug ง่าย
  if (app.isPackaged) {
    mainWindow.removeMenu();
    // หรือใช้ mainWindow.setMenu(null); ก็ได้ผลเหมือนกัน
  }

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

// --- Auto Updater ---
const GITHUB_UPDATE_TOKEN = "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";

function setupAutoUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.setFeedURL({
    provider: "github",
    owner: "ITSEMED",
    repo: "print-agent-ui",
    private: true,
    token: GITHUB_UPDATE_TOKEN,
  });

  autoUpdater.on("checking-for-update", () => {
    if (mainWindow) mainWindow.webContents.send("update-status", { status: "checking" });
  });

  autoUpdater.on("update-available", (info) => {
    logToRenderer("info", `Auto-update: พบเวอร์ชันใหม่ ${info.version}`);
    if (mainWindow) mainWindow.webContents.send("update-status", { status: "available", version: info.version });
  });

  autoUpdater.on("update-not-available", () => {
    logToRenderer("info", "Auto-update: เวอร์ชันล่าสุดแล้ว");
    if (mainWindow) mainWindow.webContents.send("update-status", { status: "up-to-date" });
  });

  autoUpdater.on("download-progress", (progress) => {
    const percent = Math.round(progress.percent);
    if (mainWindow) mainWindow.webContents.send("update-status", { status: "progress", percent });
  });

  autoUpdater.on("update-downloaded", (info) => {
    logToRenderer("success", `Auto-update: ดาวน์โหลดเวอร์ชัน ${info.version} เสร็จแล้ว พร้อมติดตั้ง`);
    if (mainWindow) mainWindow.webContents.send("update-status", { status: "downloaded", version: info.version });
  });

  autoUpdater.on("error", (err) => {
    logToRenderer("warn", `Auto-update: ตรวจสอบอัปเดตไม่สำเร็จ (${err.message})`);
    if (mainWindow) mainWindow.webContents.send("update-status", { status: "error" });
  });
}

// IPC: user กด Download
ipcMain.on("update-download", () => {
  autoUpdater.downloadUpdate().catch(() => {});
});

// IPC: user กด Install
ipcMain.on("update-install", () => {
  autoUpdater.quitAndInstall();
});

ipcMain.handle("get-app-version", () => app.getVersion());

ipcMain.handle("save-blank-pe", async () => {
  const { generateBlankPEFormBuffer } = await import(
    `file://${path.join(__dirname, "./pdf/peform.service.js").replace(/\\/g, "/")}`
  );
  const pdfBuffer = await generateBlankPEFormBuffer();
  const { dialog } = require("electron");
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "บันทึก Blank PE Form",
    defaultPath: "Blank-PE-Form.pdf",
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (!filePath) return { success: false };
  await fs.promises.writeFile(filePath, pdfBuffer);
  shell.openPath(filePath);
  return { success: true };
});

ipcMain.on("check-for-updates", () => {
  if (!app.isPackaged) {
    if (mainWindow) mainWindow.webContents.send("update-status", { status: "error" });
    logToRenderer("warn", "Auto-update: ใช้ได้เฉพาะ production build เท่านั้น");
    return;
  }
  autoUpdater.checkForUpdates().catch(() => {});
});

app.whenReady().then(async () => {
  console.log("[Main Process] App is ready.");

  // Create the main window. The agent server will be started from within the
  // 'did-finish-load' event of this window to ensure UI is ready for logs.
  createWindow();
  createTray();
  setupAutoUpdater();

  // ตรวจสอบอัปเดตหลัง window โหลดเสร็จ 3 วินาที (production เท่านั้น)
  if (app.isPackaged) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 3000);
  }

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

agentApp.get("/health", (req, res) => {
  try {
    // เช็คสถานะพื้นฐาน
    const status = {
      status: "ok",
      timestamp: new Date().toISOString(),
      printerStatus: {
        sticker: sessionSelectedPrinters.sticker || "default",
        reportDoc: sessionSelectedPrinters.reportDoc || "default",
      },
    };

    logToRenderer("info", "Health check OK.");
    res.status(200).json(status);
  } catch (error) {
    logToRenderer("error", `Health check failed: ${error.message}`);
    res.status(500).json({
      status: "error",
      message: error.message,
    });
  }
});
