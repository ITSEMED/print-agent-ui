// renderer.js
console.log("[Renderer] Script loaded.");
console.log("[Renderer] Checking window.electronAPI:", window.electronAPI);

// DOM Elements
const agentStatusEl = document.getElementById("agent-status");
const agentUrlEl = document.getElementById("agent-url");
const logsContainer = document.getElementById("logs");
const testHealthBtn = document.getElementById("test-health-btn");
const listPrintersBtn = document.getElementById("list-printers-btn");
const availablePrintersListEl = document.getElementById(
  "available-printers-list"
);

// Printer Selection Elements
const stickerPrinterSelect = document.getElementById("sticker-printer-select");
const reportPrinterSelect = document.getElementById("report-printer-select");
const stickerSelectionStatusEl = document.getElementById(
  "sticker-selection-status"
);
const reportSelectionStatusEl = document.getElementById(
  "report-selection-status"
);

const openTempDirBtn = document.getElementById("open-temp-dir-btn");
let tempJobFolderPath = null;
let currentPrinters = [];

console.log(
  "[Renderer] DOM Elements for printer selection: stickerPrinterSelect:",
  stickerPrinterSelect,
  "reportPrinterSelect:",
  reportPrinterSelect
);

function addLog(logEntry) {
  /* ... โค้ดเดิมจากคำตอบก่อน ... */
  console.log("[Renderer] addLog called with:", JSON.stringify(logEntry));
  if (!logEntry || typeof logEntry.message === "undefined") {
    console.error(
      "[Renderer] addLog: Invalid logEntry object received.",
      logEntry
    );
    return;
  }
  const p = document.createElement("p");
  p.textContent = logEntry.message;
  p.className = logEntry.level || "info";
  if (logsContainer) {
    logsContainer.appendChild(p);
    if (
      logsContainer.scrollHeight - logsContainer.scrollTop <=
      logsContainer.clientHeight + 50
    ) {
      logsContainer.scrollTop = logsContainer.scrollHeight;
    }
  } else {
    console.error("[Renderer] addLog: logsContainer is null!");
  }
}
// Function to interpret printer status
// Note: These status codes can be OS-dependent. This is a common interpretation.
// Bit 128 (0x00000080) usually means offline for Windows.
// Status 0 often means idle/online if no other problematic flags are set.
// Function to interpret printer status
function getPrinterDisplayInfo(printer) {
  // printer object from PowerShell now has: name, status (PS code), isOnline, statusText, Default
  // printer object from Electron fallback has: name, displayName, description, status (Electron code), isDefault, isOnline (undefined), statusText (derived)

  if (printer.isOnline === true) {
    return {
      text: printer.statusText || "Online",
      class: "online",
      symbol: "🟢",
    };
  } else if (printer.isOnline === false) {
    return {
      text: printer.statusText || "Offline/Issue",
      class: "offline",
      symbol: "⚪",
    };
  } else {
    // isOnline is undefined (e.g., from Electron fallback or unknown PS status)
    // We can try to interpret printer.status if it exists (from Electron fallback)
    if (printer.status !== undefined && printer.status !== null) {
      // Basic interpretation for Electron's status code if PS failed
      if (
        printer.status === 0 ||
        (printer.status > 0 && !(printer.status & 128) && !(printer.status & 2))
      ) {
        // Crude check for not offline and not error
        return {
          text: `Online (Status ${printer.status})`,
          class: "online",
          symbol: "🟢",
        };
      } else if (printer.status & 128) {
        // Offline bit for Electron status
        return {
          text: `Offline (Status ${printer.status})`,
          class: "offline",
          symbol: "⚪",
        };
      } else {
        return {
          text: `Issue (Status ${printer.status})`,
          class: "offline",
          symbol: "⚠️",
        };
      }
    }
    return {
      text: printer.statusText || "Unknown",
      class: "unknown",
      symbol: "❓",
    };
  }
}
// --- Printer Selection Functions ---
function populatePrinterDropdowns(printers) {
  console.log(
    "[Renderer] Populating printer dropdowns with printers:",
    JSON.stringify(
      printers.map((p) => ({
        name: p.name,
        isOnline: p.isOnline,
        statusText: p.statusText,
      }))
    )
  );
  const populate = (selectElement) => {
    if (!selectElement) return;
    const previouslySelected = selectElement.value;
    selectElement.innerHTML = '<option value="">-- System Default --</option>';
    if (Array.isArray(printers)) {
      printers.forEach((printer) => {
        const option = document.createElement("option");
        option.value = printer.name;
        const displayInfo = getPrinterDisplayInfo(printer);
        // บอกสถานะท้ายชื่อด้วย ไม่งั้นมี Copy 1..N เยอะๆ จะดูจากจุดสีอย่างเดียวไม่ออก
        // "Online" เฉยๆ ไม่ต้องเขียน ดูจากจุดเขียวก็พอ
        const statusNote = String(displayInfo.text || "")
          .replace(/^Online\s*-\s*/, "")
          .replace(/^Online\s*\((.*)\)$/, "$1")
          .replace(/^Online$/, "");
        option.textContent = `${displayInfo.symbol} ${printer.name}${
          statusNote ? ` — ${statusNote}` : ""
        }`;
        option.title = `Status: ${displayInfo.text} (Raw PS Status: ${
          printer.status !== undefined ? printer.status : "N/A"
        })`;
        if (printer.name === previouslySelected) option.selected = true;
        selectElement.appendChild(option);
      });
      if (printers.some((p) => p.name === previouslySelected)) {
        selectElement.value = previouslySelected;
      } else {
        selectElement.value = "";
        if (previouslySelected !== "") {
          const jobType = selectElement.id.startsWith("sticker")
            ? "sticker"
            : "reportDoc";
          if (window.electronAPI?.updateSelectedPrinter)
            window.electronAPI.updateSelectedPrinter(jobType, "");
        }
      }
    }
    const statusElId = selectElement.id.replace("-select", "-selection-status");
    const statusEl = document.getElementById(statusElId);
    if (statusEl) updateSelectionStatus(selectElement, statusEl);
  };
  populate(stickerPrinterSelect);
  populate(reportPrinterSelect);
}

async function fetchAndPopulatePrinters() {
  addLog({ level: "info", message: "Printers: Refreshing list..." });
  if (availablePrintersListEl)
    availablePrintersListEl.innerHTML =
      '<li><span class="material-icons-outlined" style="vertical-align:bottom; font-size:1.2em;">hourglass_empty</span> Loading printers...</li>';
  if (window.electronAPI?.getPrinters) {
    try {
      currentPrinters = await window.electronAPI.getPrinters();
      console.log(
        "[Renderer] Fetched printers object for UI processing:",
        JSON.stringify(
          currentPrinters.map((p) => ({
            name: p.name,
            isOnline: p.isOnline,
            statusText: p.statusText,
            isDefaultPS: p.Default,
            isDefaultElectron: p.isDefault,
          }))
        )
      );
      if (availablePrintersListEl) availablePrintersListEl.innerHTML = "";
      if (Array.isArray(currentPrinters) && currentPrinters.length > 0) {
        currentPrinters.forEach((printer) => {
          const li = document.createElement("li");
          const isActuallyDefault =
            printer.Default === true || printer.isDefault === true; // Check PS 'Default' or Electron 'isDefault'
          if (isActuallyDefault) li.classList.add("default-printer");

          const nameSpan = document.createElement("span");
          nameSpan.className = "printer-name";
          nameSpan.textContent = `${printer.displayName || printer.name}${
            isActuallyDefault ? " (Default)" : ""
          }`;
          nameSpan.title = `Raw PS Status: ${
            printer.status !== undefined ? printer.status : "N/A"
          }`;

          const statusSpan = document.createElement("span");
          const displayInfo = getPrinterDisplayInfo(printer);
          statusSpan.className = `printer-status ${displayInfo.class}`;
          statusSpan.textContent = displayInfo.text;

          li.appendChild(nameSpan);
          li.appendChild(statusSpan);
          if (availablePrintersListEl) availablePrintersListEl.appendChild(li);
        });
        addLog({
          level: "success",
          message: `Printers: Found ${currentPrinters.length}. Select above.`,
        });
      } else {
        if (availablePrintersListEl)
          availablePrintersListEl.innerHTML =
            "<li>No system printers found.</li>";
        addLog({
          level: "warn",
          message: "Printers: No system printers found.",
        });
        currentPrinters = [];
      }
      populatePrinterDropdowns(currentPrinters);
    } catch (error) {
      console.error("[Renderer] Error in fetchAndPopulatePrinters:", error);
      if (availablePrintersListEl)
        availablePrintersListEl.innerHTML = "<li>Error fetching printers.</li>";
      addLog({ level: "error", message: `Printers Error: ${error.message}` });
      currentPrinters = [];
      populatePrinterDropdowns(currentPrinters);
    }
  } else {
    console.error(
      "[Renderer] CRITICAL: window.electronAPI.getPrinters is not available!"
    );
    addLog({
      level: "error",
      message: "Critical Error: Cannot fetch printer list (IPC not available).",
    });
    if (availablePrintersListEl)
      availablePrintersListEl.innerHTML =
        "<li>IPC Error: Cannot fetch printers.</li>";
    currentPrinters = [];
    populatePrinterDropdowns(currentPrinters);
  }
}

function updateSelectionStatus(selectElement, statusElement) {
  if (!selectElement || !statusElement) return;
  const selectedPrinterName = selectElement.value;
  let statusText = "";
  if (selectedPrinterName) {
    const selectedPrinterObject = currentPrinters.find(
      (p) => p.name === selectedPrinterName
    );
    const displayInfo = selectedPrinterObject
      ? getPrinterDisplayInfo(selectedPrinterObject)
      : { text: "N/A", symbol: "❓" };
    statusText = `Selected: ${displayInfo.symbol} ${selectedPrinterName} (${displayInfo.text})`;
  } else {
    statusText = `Using System Default`;
  }
  statusElement.textContent = statusText;
  console.log(
    `[Renderer] Selection status for ${selectElement.id} updated to: ${statusText}`
  );
}

// Event listeners for dropdown changes
if (stickerPrinterSelect) {
  stickerPrinterSelect.addEventListener("change", (event) => {
    const selectedPrinter = event.target.value;
    console.log(
      `[Renderer] Sticker printer selection changed to: ${
        selectedPrinter || "System Default"
      }`
    );
    addLog({
      level: "info",
      message: `Config: Sticker printer set to -> ${
        selectedPrinter || "System Default"
      } (session)`,
    });
    if (
      window.electronAPI &&
      typeof window.electronAPI.updateSelectedPrinter === "function"
    ) {
      window.electronAPI.updateSelectedPrinter("sticker", selectedPrinter);
    }
    updateSelectionStatus(stickerPrinterSelect, stickerSelectionStatusEl);
  });
}

if (reportPrinterSelect) {
  reportPrinterSelect.addEventListener("change", (event) => {
    const selectedPrinter = event.target.value;
    console.log(
      `[Renderer] Report printer selection changed to: ${
        selectedPrinter || "System Default"
      }`
    );
    addLog({
      level: "info",
      message: `Config: Report printer set to -> ${
        selectedPrinter || "System Default"
      } (session)`,
    });
    if (
      window.electronAPI &&
      typeof window.electronAPI.updateSelectedPrinter === "function"
    ) {
      window.electronAPI.updateSelectedPrinter("reportDoc", selectedPrinter);
    }
    updateSelectionStatus(reportPrinterSelect, reportSelectionStatusEl);
  });
}

// --- IPC Listeners (onLogMessage, onServerError, onAppPaths, onUIFullyReady - โค้ดเดิม) ---
if (
  window.electronAPI &&
  typeof window.electronAPI.onLogMessage === "function"
) {
  console.log("[Renderer] Setting up onLogMessage listener via electronAPI.");
  window.electronAPI.onLogMessage((log) => {
    console.log(
      "[Renderer] IPC onLogMessage: Received from main:",
      JSON.stringify(log)
    );
    if (
      typeof log === "object" &&
      log !== null &&
      typeof log.message !== "undefined"
    ) {
      addLog(log);
      if (log.message.includes("Agent ready (Port")) {
        console.log(
          '[Renderer] IPC onLogMessage: Condition "Agent ready" met. Updating status elements.'
        );
        if (agentStatusEl) {
          agentStatusEl.textContent = "Running";
          agentStatusEl.className = "running";
        }
        if (agentUrlEl) {
          const portMatch = log.message.match(/Port (\d+)/);
          agentUrlEl.textContent =
            portMatch && portMatch[1]
              ? `http://127.0.0.1:${portMatch[1]}`
              : "Listening (port unknown)";
        }
      } else if (log.message.includes("UI ready. Agent init...")) {
        if (agentStatusEl && agentStatusEl.textContent === "Initializing...") {
          // Only update if still initializing
          // agentStatusEl.textContent = "Initializing..."; // Keep it initializing until server is confirmed ready
          // agentStatusEl.className = "initializing";
        }
      }
    } else {
      addLog({
        level: "warn",
        message: `Malformed log received: ${JSON.stringify(log)}`,
      });
    }
  });
} else {
  console.error(
    "[Renderer] CRITICAL: window.electronAPI.onLogMessage is not available!"
  );
  addLog({
    level: "error",
    message: "Critical Error: Cannot listen for log messages.",
  });
}

if (
  window.electronAPI &&
  typeof window.electronAPI.onServerError === "function"
) {
  console.log("[Renderer] Setting up onServerError listener via electronAPI.");
  window.electronAPI.onServerError((errorMessage) => {
    console.error(
      "[Renderer] IPC onServerError: Received server error:",
      errorMessage
    );
    addLog({ level: "error", message: `AGENT SERVER ERROR: ${errorMessage}` });
    if (agentStatusEl) {
      agentStatusEl.textContent = "Server Error";
      agentStatusEl.className = "error";
    }
    if (agentUrlEl) {
      agentUrlEl.textContent = "N/A - Server Failed";
    }
  });
} else {
  console.error(
    "[Renderer] CRITICAL: window.electronAPI.onServerError is not available!"
  );
}

if (window.electronAPI && typeof window.electronAPI.onAppPaths === "function") {
  console.log("[Renderer] Setting up onAppPaths listener via electronAPI.");
  window.electronAPI.onAppPaths((paths) => {
    console.log(
      "[Renderer] IPC onAppPaths: Received paths:",
      JSON.stringify(paths)
    );
    if (paths && paths.tempDir) {
      tempJobFolderPath = paths.tempDir;
      addLog({ level: "info", message: `Temp folder: ${tempJobFolderPath}` });
      if (openTempDirBtn) openTempDirBtn.disabled = false;
    }
  });
} else {
  console.error(
    "[Renderer] CRITICAL: window.electronAPI.onAppPaths is not available!"
  );
}

if (
  window.electronAPI &&
  typeof window.electronAPI.onUIFullyReady === "function"
) {
  console.log("[Renderer] Setting up onUIFullyReady listener.");
  window.electronAPI.onUIFullyReady(() => {
    console.log(
      "[Renderer] IPC onUIFullyReady: Received signal from main process."
    );
    addLog({
      level: "info",
      message: "System: UI fully ready. Fetching initial data...",
    });
    fetchAndPopulatePrinters();
  });
} else {
  console.error(
    "[Renderer] CRITICAL: window.electronAPI.onUIFullyReady is not available!"
  );
  addLog({
    level: "error",
    message: "Critical Error: Cannot listen for UI ready signal.",
  });
  // Fallback if ui-fully-ready is somehow missed, though less ideal
  // setTimeout(fetchAndPopulatePrinters, 1000);
}

// --- UI Event Handlers ---
if (testHealthBtn) {
  testHealthBtn.addEventListener("click", async () => {
    const urlText = agentUrlEl ? agentUrlEl.textContent.trim() : "";
    addLog({ level: "info", message: "Test Health: Button clicked." });
    if (
      !urlText ||
      urlText === "N/A" ||
      urlText.includes("port unknown") ||
      urlText.includes("Server Failed")
    ) {
      addLog({
        level: "error",
        message: `Test Health Error: Agent URL not available.`,
      });
      return;
    }
    const healthCheckUrl = `${urlText}/health`;
    addLog({
      level: "info",
      message: `Test Health: Pinging ${healthCheckUrl}...`,
    });
    try {
      const response = await fetch(healthCheckUrl);
      const data = await response.text();
      if (response.ok) {
        addLog({ level: "success", message: `Test Health: OK - ${data}` });
      } else {
        addLog({
          level: "error",
          message: `Test Health: Failed (${response.status}) - ${data}`,
        });
      }
    } catch (error) {
      addLog({
        level: "error",
        message: `Test Health: Network Error - ${error.message}`,
      });
    }
  });
} else {
  console.warn("[Renderer] testHealthBtn DOM element not found.");
}

if (listPrintersBtn) {
  listPrintersBtn.addEventListener("click", fetchAndPopulatePrinters);
} else {
  console.warn("[Renderer] listPrintersBtn DOM element not found.");
}

const printBlankPeBtn = document.getElementById("print-blank-pe-btn");
if (printBlankPeBtn) {
  printBlankPeBtn.addEventListener("click", async () => {
    printBlankPeBtn.disabled = true;
    addLog({ level: "info", message: "Blank PE Form: กำลังสร้าง PDF..." });
    try {
      const result = await window.electronAPI.saveBlankPE();
      if (result?.success) {
        addLog({ level: "success", message: "Blank PE Form: บันทึก PDF เรียบร้อย" });
      } else {
        addLog({ level: "info", message: "Blank PE Form: ยกเลิก" });
      }
    } catch (error) {
      addLog({ level: "error", message: `Blank PE Form: Error - ${error.message}` });
    } finally {
      printBlankPeBtn.disabled = false;
    }
  });
} else {
  console.warn("[Renderer] printBlankPeBtn DOM element not found.");
}

if (openTempDirBtn) {
  openTempDirBtn.addEventListener("click", () => {
    addLog({ level: "info", message: "Temp Folder: Button clicked." });
    if (tempJobFolderPath) {
      addLog({
        level: "info",
        message: `Temp Folder: Opening ${tempJobFolderPath}`,
      });
      if (
        window.electronAPI &&
        typeof window.electronAPI.openTempFolder === "function"
      ) {
        window.electronAPI.openTempFolder(tempJobFolderPath);
      } else {
        addLog({
          level: "error",
          message: "Critical Error: Cannot open temp folder.",
        });
      }
    } else {
      addLog({ level: "warn", message: "Temp Folder: Path not set." });
    }
  });
} else {
  console.warn("[Renderer] openTempDirBtn DOM element not found.");
}

// --- App Version ---
if (window.electronAPI?.getAppVersion) {
  window.electronAPI.getAppVersion().then((version) => {
    const el = document.getElementById("app-version");
    if (el) el.textContent = `v${version}`;
  });
}

// --- Check Update Button ---
const checkUpdateBtn = document.getElementById("check-update-btn");
if (checkUpdateBtn) {
  checkUpdateBtn.addEventListener("click", () => {
    window.electronAPI.checkForUpdates();
    addLog({ level: "info", message: "Auto-update: กำลังตรวจสอบอัปเดต..." });
  });
}

// --- Auto Updater Status ---
const updateStatusBar = document.getElementById("update-status-bar");
if (window.electronAPI?.onUpdateStatus) {
  window.electronAPI.onUpdateStatus(({ status, version, percent }) => {
    if (!updateStatusBar) return;
    updateStatusBar.innerHTML = "";
    updateStatusBar.style.display = "none";

    if (status === "checking") {
      updateStatusBar.style.display = "flex";
      updateStatusBar.innerHTML = `<span>กำลังตรวจสอบอัปเดต...</span>`;
    } else if (status === "available") {
      updateStatusBar.style.display = "flex";
      updateStatusBar.innerHTML = `<span>พบเวอร์ชันใหม่ ${version}</span>
        <button id="update-download-btn" style="margin-left:8px;padding:2px 10px;font-size:0.85em;cursor:pointer;background:#f39c12;color:#fff;border:none;border-radius:3px;">Download</button>`;
      document.getElementById("update-download-btn")?.addEventListener("click", (e) => {
        e.target.disabled = true;
        e.target.textContent = "กำลังเริ่ม...";
        updateStatusBar.querySelector("span").textContent = "เริ่มดาวน์โหลด กรุณารอสักครู่...";
        window.electronAPI.downloadUpdate();
      });
    } else if (status === "progress") {
      updateStatusBar.style.display = "flex";
      updateStatusBar.innerHTML = `<span>กำลังดาวน์โหลด... ${percent}%</span>`;
    } else if (status === "downloaded") {
      updateStatusBar.style.display = "flex";
      updateStatusBar.innerHTML = `<span>เวอร์ชัน ${version} พร้อมติดตั้ง</span>
        <button id="update-install-btn" style="margin-left:8px;padding:2px 10px;font-size:0.85em;cursor:pointer;background:#27ae60;color:#fff;border:none;border-radius:3px;">ติดตั้งเดี๋ยวนี้</button>`;
      document.getElementById("update-install-btn")?.addEventListener("click", () => {
        window.electronAPI.installUpdate();
      });
    } else if (status === "up-to-date") {
      updateStatusBar.style.display = "flex";
      updateStatusBar.innerHTML = `<span style="color:#27ae60;">เวอร์ชันล่าสุดแล้ว</span>`;
      setTimeout(() => { updateStatusBar.style.display = "none"; updateStatusBar.innerHTML = ""; }, 3000);
    } else if (status === "error") {
      updateStatusBar.style.display = "flex";
      updateStatusBar.innerHTML = `<span style="color:#e74c3c;">ตรวจสอบอัปเดตไม่สำเร็จ</span>`;
      setTimeout(() => { updateStatusBar.style.display = "none"; updateStatusBar.innerHTML = ""; }, 3000);
    }
  });
}

// --- Initial Load ---
document.addEventListener("DOMContentLoaded", () => {
  console.log("[Renderer] DOMContentLoaded event fired.");
  addLog({
    level: "info",
    message: "UI initialized. Waiting for ready signal...",
  });
  // fetchAndPopulatePrinters() is now called via 'onUIFullyReady'
  // Initialize selection status displays with default message
  if (stickerSelectionStatusEl)
    updateSelectionStatus(stickerPrinterSelect, stickerSelectionStatusEl);
  if (reportSelectionStatusEl)
    updateSelectionStatus(reportPrinterSelect, reportSelectionStatusEl);
});

console.log(
  "[Renderer] Initial script execution complete. Event listeners are set up."
);
