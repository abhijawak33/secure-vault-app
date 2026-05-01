// ==================== API CONFIGURATION ====================
// Auto-detect API URL based on environment
const API = (() => {
    // Check if running on Azure
    if (window.location.hostname !== 'localhost' && 
        window.location.hostname !== '127.0.0.1' &&
        !window.location.hostname.includes('file://')) {
        // Running on Azure - use relative path
        return '';
    }
    // Running locally
    return 'http://localhost:5000';
})();

console.log(`API URL: ${API || 'Same origin (Azure)'}`);

// ==================== DEVICE ID ====================
let deviceId = localStorage.getItem("deviceId");
if (!deviceId) {
    deviceId = crypto.randomUUID();
    localStorage.setItem("deviceId", deviceId);
}

// ==================== DEVICE FRIENDLY NAME ====================
function getDeviceFriendlyName() {
    const ua = navigator.userAgent;
    
    // Operating System Detection
    if (ua.includes("Windows")) return "Windows Laptop/PC";
    if (ua.includes("Mac OS X")) return "MacBook/iMac";
    if (ua.includes("Linux")) {
        if (ua.includes("Android")) {
            // Android device specific detection
            if (ua.includes("RMX")) return "Realme Device";
            if (ua.includes("SM-")) return "Samsung Galaxy";
            if (ua.includes("Pixel")) return "Google Pixel";
            if (ua.includes("OnePlus")) return "OnePlus Device";
            if (ua.includes("MI")) return "Xiaomi Device";
            return "Android Phone/Tablet";
        }
        return "Linux PC";
    }
    if (ua.includes("iPhone")) return "iPhone";
    if (ua.includes("iPad")) return "iPad";
    if (ua.includes("iPod")) return "iPod";
    
    // Browser detection as fallback
    if (ua.includes("Firefox")) return "Firefox Browser";
    if (ua.includes("Chrome")) return "Chrome Browser";
    if (ua.includes("Safari")) return "Safari Browser";
    if (ua.includes("Edge")) return "Edge Browser";
    
    return "Unknown Device";
}

// Store device friendly name
function storeDeviceFriendlyName() {
    const deviceMap = JSON.parse(localStorage.getItem("deviceFriendlyMap") || "{}");
    if (!deviceMap[deviceId]) {
        deviceMap[deviceId] = getDeviceFriendlyName();
        localStorage.setItem("deviceFriendlyMap", JSON.stringify(deviceMap));
    }
}

// ==================== GLOBAL STATE ====================
let currentSelectedFileId = localStorage.getItem("fileId") || null;
let tempAccess = false;

// ==================== HELPER FUNCTION ====================
function escapeHtml(str) {
    if (!str) return "";
    return str.replace(/[&<>]/g, function (m) {
        if (m === "&") return "&amp;";
        if (m === "<") return "&lt;";
        if (m === ">") return "&gt;";
        return m;
    });
}

// ==================== CRYPTO FUNCTIONS ====================
async function encryptFile(file) {
    const data = await file.arrayBuffer();
    const key = await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        true,
        ["encrypt"]
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        data
    );
    const rawKey = await crypto.subtle.exportKey("raw", key);
    const keyBase64 = btoa(String.fromCharCode(...new Uint8Array(rawKey)));
    const ivBase64 = btoa(String.fromCharCode(...iv));
    return { encrypted, key: keyBase64, iv: ivBase64 };
}

function base64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

async function decryptFile(encryptedBlob, keyBase64, ivBase64) {
    const keyBuffer = base64ToArrayBuffer(keyBase64);
    const ivBuffer = base64ToArrayBuffer(ivBase64);
    const key = await crypto.subtle.importKey(
        "raw",
        keyBuffer,
        { name: "AES-GCM" },
        false,
        ["decrypt"]
    );
    const decrypted = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: ivBuffer },
        key,
        await encryptedBlob.arrayBuffer()
    );
    return new Blob([decrypted]);
}

// ==================== API HELPER ====================
async function fetchAPI(endpoint, options = {}) {
    const url = API ? `${API}${endpoint}` : endpoint;
    const response = await fetch(url, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            ...options.headers
        }
    });
    return response;
}

// ==================== AUTH FUNCTIONS ====================
async function register() {
    const email = document.getElementById("rEmail").value.trim();
    const password = document.getElementById("rPass").value;
    const question = document.getElementById("question").value.trim();
    const answer = document.getElementById("answer").value.trim();

    if (!email || !password || !question || !answer) {
        alert("❌ Please fill all fields");
        return;
    }

    if (password.length < 6) {
        alert("❌ Password must be at least 6 characters");
        return;
    }

    storeDeviceFriendlyName();

    try {
        const res = await fetchAPI("/register", {
            method: "POST",
            body: JSON.stringify({
                email,
                password,
                question,
                answer,
                deviceId,
                deviceName: getDeviceFriendlyName()
            })
        });

        const data = await res.json();

        if (data.success) {
            alert("✅ Registered successfully!\n\n👑 You are the MASTER DEVICE.\nPlease login to continue.");
            // Clear form
            document.getElementById("rEmail").value = "";
            document.getElementById("rPass").value = "";
            document.getElementById("question").value = "";
            document.getElementById("answer").value = "";
        } else {
            alert("❌ Registration failed: " + (data.message || "Unknown error"));
        }
    } catch (error) {
        console.error("Registration error:", error);
        alert("❌ Cannot connect to server. Make sure the server is running.");
    }
}

async function login() {
    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("pass").value;

    if (!email || !password) {
        alert("❌ Enter email and password");
        return;
    }

    storeDeviceFriendlyName();

    try {
        const res = await fetchAPI("/login", {
            method: "POST",
            body: JSON.stringify({
                email,
                password,
                deviceId,
                deviceName: getDeviceFriendlyName()
            })
        });

        const data = await res.json();

        if (!data.success) {
            alert("❌ Login failed: " + (data.message || "Invalid credentials"));
            return;
        }

        localStorage.setItem("email", email);

        const deviceInfo = {
            isMaster: data.isMaster,
            isApproved: data.isApproved,
            isNewDevice: data.isNewDevice
        };
        localStorage.setItem("deviceInfo", JSON.stringify(deviceInfo));

        if (data.isNewDevice) {
            if (!data.isApproved) {
                alert("⚠️ New device detected!\n\nPlease wait for the MASTER DEVICE to approve this device.\n✓ You can still upload files\n🔐 Need security verification to download");
            }
        } else if (data.isMaster) {
            alert("👑 Welcome back, Master Device!\nYou can approve other devices from the Devices tab.");
        } else if (data.isApproved) {
            alert("✅ Welcome back! Your device is trusted.");
        }

        showDashboard();
    } catch (error) {
        console.error("Login error:", error);
        alert("❌ Cannot connect to server. Make sure the server is running.");
    }
}

// ==================== UI NAVIGATION ====================
function showDashboard() {
    const authContainer = document.getElementById("authContainer");
    const dashboardApp = document.getElementById("dashboardApp");
    
    if (authContainer) authContainer.style.display = "none";
    if (dashboardApp) dashboardApp.style.display = "block";
    
    showSection("upload");
}

function showAuth() {
    const authContainer = document.getElementById("authContainer");
    const dashboardApp = document.getElementById("dashboardApp");
    
    if (authContainer) authContainer.style.display = "flex";
    if (dashboardApp) dashboardApp.style.display = "none";
    
    tempAccess = false;
    localStorage.removeItem("tempAccess");
}

function showSection(section) {
    const uploadDiv = document.getElementById("uploadSection");
    const filesDiv = document.getElementById("filesSection");
    const devicesDiv = document.getElementById("devicesSection");

    if (uploadDiv) uploadDiv.style.display = "none";
    if (filesDiv) filesDiv.style.display = "none";
    if (devicesDiv) devicesDiv.style.display = "none";

    if (section === "upload" && uploadDiv) uploadDiv.style.display = "block";
    if (section === "files") {
        if (filesDiv) filesDiv.style.display = "block";
        loadFilesList();
    }
    if (section === "devices") {
        if (devicesDiv) devicesDiv.style.display = "block";
        loadDevicesList();
    }
}

function logout() {
    localStorage.removeItem("email");
    localStorage.removeItem("fileId");
    localStorage.removeItem("tempAccess");
    localStorage.removeItem("deviceInfo");
    currentSelectedFileId = null;
    tempAccess = false;
    showAuth();
}

// ==================== FILE OPERATIONS ====================
async function uploadFile() {
    const fileInput = document.getElementById("fileInput");
    if (!fileInput || !fileInput.files.length) {
        alert("❌ Select a file to upload");
        return;
    }

    const file = fileInput.files[0];
    const originalName = file.name;
    
    // Show loading indicator
    const uploadBtn = document.getElementById("uploadActionBtn");
    const originalText = uploadBtn.textContent;
    uploadBtn.textContent = "⏳ Encrypting...";
    uploadBtn.disabled = true;

    try {
        const enc = await encryptFile(file);
        const encryptedBlob = new Blob([enc.encrypted]);
        const fd = new FormData();
        fd.append("file", encryptedBlob, originalName);
        fd.append("key", enc.key);
        fd.append("iv", enc.iv);

        const url = API ? `${API}/upload` : '/upload';
        const res = await fetch(url, { method: "POST", body: fd });
        const result = await res.json();

        alert(`✅ Uploaded: ${originalName}`);
        fileInput.value = "";

        // Refresh file list if visible
        if (document.getElementById("filesSection") && 
            document.getElementById("filesSection").style.display === "block") {
            loadFilesList();
        }
    } catch (err) {
        console.error("Upload error:", err);
        alert("❌ Upload failed: " + err.message);
    } finally {
        uploadBtn.textContent = originalText;
        uploadBtn.disabled = false;
    }
}

async function loadFilesList() {
    const container = document.getElementById("fileListContainer");
    if (!container) return;

    try {
        const res = await fetchAPI("/files", { method: "POST" });
        const files = await res.json();

        if (!files.length) {
            container.innerHTML = '<div class="empty-state">✨ No files uploaded yet</div>';
            return;
        }

        let html = "";
        files.forEach((file) => {
            const isSelected = currentSelectedFileId === file.id;
            const icon = getFileIcon(file.name);
            html += `
                <div class="file-row" data-selected="${isSelected}" style="${isSelected ? 'border-left: 4px solid #3b82f6; background: #2a3a5a;' : ''}">
                    <div class="file-info">
                        <div class="file-icon">${icon}</div>
                        <div>
                            <div class="file-name">${escapeHtml(file.name)}</div>
                            <div class="file-meta">ID: ${file.id ? file.id.substring(0, 8) : 'Unknown'}...</div>
                        </div>
                    </div>
                    <div class="file-actions">
                        <button onclick="window.selectFile('${file.id}')">${isSelected ? "✓ Selected" : "Select"}</button>
                    </div>
                </div>
            `;
        });
        container.innerHTML = html;
    } catch (err) {
        console.error("Load files error:", err);
        container.innerHTML = '<div class="empty-state">❌ Error loading files. Make sure server is running.</div>';
    }
}

function getFileIcon(filename) {
    if (!filename) return "📄";
    const ext = filename.split(".").pop().toLowerCase();
    if (["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "ico"].includes(ext)) return "🖼️";
    if (["mp4", "mkv", "mov", "avi", "webm", "flv", "wmv"].includes(ext)) return "🎬";
    if (["pdf"].includes(ext)) return "📑";
    if (["doc", "docx"].includes(ext)) return "📝";
    if (["xls", "xlsx", "csv"].includes(ext)) return "📊";
    if (["ppt", "pptx"].includes(ext)) return "📽️";
    if (["zip", "rar", "7z", "tar", "gz", "bz2"].includes(ext)) return "🗜️";
    if (["mp3", "wav", "ogg", "flac", "m4a", "aac"].includes(ext)) return "🎵";
    if (["txt", "md", "rtf"].includes(ext)) return "📃";
    if (["html", "htm", "css", "js", "json", "xml"].includes(ext)) return "🌐";
    return "📄";
}

window.selectFile = function (id) {
    currentSelectedFileId = id;
    localStorage.setItem("fileId", id);
    loadFilesList();
    alert(`📌 File selected: ${id.substring(0, 8)}...`);
};

// ==================== SECURITY QUESTION ====================
async function getQuestion() {
    const email = localStorage.getItem("email");
    if (!email) {
        alert("❌ Please login first");
        return;
    }

    try {
        const res = await fetchAPI("/get-question", {
            method: "POST",
            body: JSON.stringify({ email })
        });
        const data = await res.json();
        const display = document.getElementById("questionDisplay");
        if (display) {
            if (data.question) {
                display.innerHTML = `❓ Question: ${escapeHtml(data.question)}`;
                display.style.color = "#9ab3f5";
            } else {
                display.innerHTML = "❌ No security question found for this account";
                display.style.color = "#ef4444";
            }
        }
    } catch (error) {
        console.error("Error getting question:", error);
        alert("❌ Failed to get security question. Make sure server is running.");
    }
}

async function verifyAnswer() {
    const answerInput = document.getElementById("secAnswerInput");
    if (!answerInput) return;
    
    const answer = answerInput.value.trim();
    if (!answer) {
        alert("❌ Please enter your security answer");
        return;
    }

    const email = localStorage.getItem("email");
    if (!email) {
        alert("❌ Please login first");
        return;
    }

    try {
        const res = await fetchAPI("/verify-answer", {
            method: "POST",
            body: JSON.stringify({ email, answer })
        });

        const text = await res.text();
        const display = document.getElementById("questionDisplay");

        if (text === "Verified") {
            tempAccess = true;
            localStorage.setItem("tempAccess", "true");
            if (display) {
                display.innerHTML += ' <span style="color: #4ade80;">✓ Verified Successfully!</span>';
            }
            alert("✅ Security verified! You can now download files.");
            answerInput.value = "";
        } else {
            tempAccess = false;
            localStorage.removeItem("tempAccess");
            if (display) {
                display.innerHTML += ' <span style="color: #ef4444;">✗ Wrong answer</span>';
            }
            alert("❌ Wrong answer. Please try again.");
        }
    } catch (error) {
        console.error("Error verifying answer:", error);
        alert("❌ Failed to verify answer. Make sure server is running.");
    }
}

async function realDownload() {
    const fileId = localStorage.getItem("fileId");
    if (!fileId) {
        alert("❌ No file selected. Go to 'My Files' and select a file first.");
        return;
    }

    const hasAccess = localStorage.getItem("tempAccess") === "true" || tempAccess;
    if (!hasAccess) {
        alert("⚠️ Please verify your security answer first!\n\n1. Click 'Show Q' to see your security question\n2. Enter your answer\n3. Click 'Verify Answer'\n4. Then download");
        return;
    }

    const downloadBtn = document.getElementById("downloadRealBtn");
    const originalText = downloadBtn ? downloadBtn.textContent : "Download";
    if (downloadBtn) {
        downloadBtn.textContent = "⏳ Downloading...";
        downloadBtn.disabled = true;
    }

    try {
        // Get encryption key and IV
        const keyRes = await fetchAPI("/get-key", {
            method: "POST",
            body: JSON.stringify({ fileId })
        });

        if (!keyRes.ok) {
            throw new Error("Failed to get encryption key");
        }

        const { key, iv } = await keyRes.json();

        // Download encrypted file
        const fileUrl = API ? `${API}/download/${fileId}` : `/download/${fileId}`;
        const fileRes = await fetch(fileUrl);
        
        if (!fileRes.ok) {
            throw new Error("Failed to download file");
        }

        const encryptedBlob = await fileRes.blob();

        // Decrypt
        const decryptedBlob = await decryptFile(encryptedBlob, key, iv);

        // Get original filename
        const filesRes = await fetchAPI("/files", { method: "POST" });
        const files = await filesRes.json();
        const targetFile = files.find(f => f.id === fileId);
        const originalName = targetFile ? targetFile.name : "decrypted_file";

        // Download
        const url = URL.createObjectURL(decryptedBlob);
        const a = document.createElement("a");
        a.href = url;
        a.download = originalName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        alert(`✅ Downloaded: ${originalName}`);
    } catch (err) {
        console.error("Download error:", err);
        alert("❌ Download failed: " + err.message);
    } finally {
        if (downloadBtn) {
            downloadBtn.textContent = originalText;
            downloadBtn.disabled = false;
        }
    }
}

// ==================== DEVICE MANAGEMENT ====================
async function loadDevicesList() {
    const container = document.getElementById("deviceListContainer");
    if (!container) return;

    const email = localStorage.getItem("email");
    if (!email) return;

    try {
        const res = await fetchAPI("/devices", {
            method: "POST",
            body: JSON.stringify({ email })
        });

        const devices = await res.json();

        if (!devices.length) {
            container.innerHTML = '<div class="empty-state">📱 No devices registered</div>';
            return;
        }

        const deviceNames = JSON.parse(localStorage.getItem("deviceFriendlyMap") || "{}");
        const currentDeviceId = localStorage.getItem("deviceId");
        const currentDevice = devices.find(d => d.id === currentDeviceId);
        const canApprove = currentDevice?.canApprove || false;

        let html = "";
        devices.forEach(dev => {
            const isCurrentDevice = (dev.id === currentDeviceId);
            const friendlyName = deviceNames[dev.id] || dev.friendly_name || dev.id.substring(0, 10);

            const statusBadge = dev.approved
                ? '<span class="badge badge-trusted">✅ Trusted</span>'
                : '<span class="badge badge-pending">⏳ Pending Approval</span>';

            const masterBadge = dev.is_master ? '<span class="badge" style="background:#7c3aed;">👑 Master Device</span>' : '';
            const currentBadge = isCurrentDevice ? '<span class="badge" style="background:#2563eb;">📍 Current Device</span>' : '';

            html += `
                <div class="device-card">
                    <div class="device-info">
                        <div class="device-name">🖥️ ${escapeHtml(friendlyName)}</div>
                        <div style="display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.3rem;">
                            <div class="badge" style="background:#1e293b;">ID: ${dev.id ? dev.id.substring(0, 8) : 'Unknown'}...</div>
                            ${statusBadge}
                            ${masterBadge}
                            ${currentBadge}
                        </div>
                        ${dev.approved_by ? `<div class="badge" style="background:#1e293b; margin-top: 0.3rem;">✅ Approved by Master Device</div>` : ''}
                    </div>
                    <div>
                        ${!dev.approved && canApprove && !dev.is_master ? 
                            `<button class="btn-outline" style="width:auto; margin:0;" onclick="window.approveDevice('${dev.id}')">✅ Approve Device</button>` : 
                            (!dev.approved && !canApprove && !dev.is_master ? 
                                '<span class="badge" style="background:#991b1b;">🔒 Waiting for Master Approval</span>' : '')}
                    </div>
                </div>
            `;
        });

        if (!canApprove && devices.some(d => !d.approved && d.id !== currentDeviceId)) {
            html += `
                <div class="info-note" style="background:#1e1b2e; border-left: 3px solid #f59e0b; margin-top: 1rem;">
                    ⚠️ <strong>Device Approval Restricted</strong><br>
                    Only the <strong>Master Device</strong> (used during account registration) can approve new devices.
                    Please login from your original device to approve pending devices.
                </div>
            `;
        } else if (canApprove) {
            const pendingCount = devices.filter(d => !d.approved && !d.is_master).length;
            if (pendingCount > 0) {
                html += `
                    <div class="info-note" style="background:#064e3b; border-left: 3px solid #10b981; margin-top: 1rem;">
                        👑 <strong>Master Device Privileges Active</strong><br>
                        You have ${pendingCount} device${pendingCount > 1 ? 's' : ''} pending approval. Click "Approve Device" to grant access.
                    </div>
                `;
            }
        }

        container.innerHTML = html;
    } catch (error) {
        console.error("Error loading devices:", error);
        container.innerHTML = '<div class="empty-state">❌ Error loading devices. Make sure server is running.</div>';
    }
}

window.approveDevice = async function (deviceIdToApprove) {
    const email = localStorage.getItem("email");
    const approvingDeviceId = localStorage.getItem("deviceId");

    try {
        const res = await fetchAPI("/approve-device", {
            method: "POST",
            body: JSON.stringify({
                email,
                deviceId: deviceIdToApprove,
                approvingDeviceId: approvingDeviceId
            })
        });

        const data = await res.json();

        if (!data.success) {
            alert("❌ " + (data.message || "Cannot approve device. Only Master Device can approve."));
            return false;
        }

        alert("✅ Device approved successfully!");
        loadDevicesList();
        return true;
    } catch (error) {
        console.error("Error approving device:", error);
        alert("❌ Error approving device: " + error.message);
        return false;
    }
};

// ==================== EVENT LISTENERS ====================
function bindEvents() {
    // Auth buttons
    const registerBtn = document.getElementById("registerBtn");
    const loginBtn = document.getElementById("loginBtn");
    
    if (registerBtn) registerBtn.addEventListener("click", register);
    if (loginBtn) loginBtn.addEventListener("click", login);

    // Dashboard navigation
    const navUpload = document.getElementById("navUploadBtn");
    const navFiles = document.getElementById("navFilesBtn");
    const navDevices = document.getElementById("navDevicesBtn");
    const logoutBtn = document.getElementById("logoutBtn");
    
    if (navUpload) navUpload.addEventListener("click", () => showSection("upload"));
    if (navFiles) navFiles.addEventListener("click", () => showSection("files"));
    if (navDevices) navDevices.addEventListener("click", () => showSection("devices"));
    if (logoutBtn) logoutBtn.addEventListener("click", logout);

    // File operations
    const uploadAction = document.getElementById("uploadActionBtn");
    const refreshFiles = document.getElementById("refreshFilesBtn");
    const refreshDevices = document.getElementById("refreshDevicesBtn");
    
    if (uploadAction) uploadAction.addEventListener("click", uploadFile);
    if (refreshFiles) refreshFiles.addEventListener("click", loadFilesList);
    if (refreshDevices) refreshDevices.addEventListener("click", loadDevicesList);

    // Security operations
    const showQuestionBtn = document.getElementById("showQuestionBtn");
    const verifyAnswerBtn = document.getElementById("verifyAnswerBtn");
    const downloadBtn = document.getElementById("downloadRealBtn");
    
    if (showQuestionBtn) showQuestionBtn.addEventListener("click", getQuestion);
    if (verifyAnswerBtn) verifyAnswerBtn.addEventListener("click", verifyAnswer);
    if (downloadBtn) downloadBtn.addEventListener("click", realDownload);
}

// ==================== INITIALIZATION ====================
function init() {
    bindEvents();
    
    const savedEmail = localStorage.getItem("email");
    if (savedEmail && savedEmail !== "null" && savedEmail !== "undefined") {
        showDashboard();
    } else {
        showAuth();
    }
}

// Wait for DOM to be fully loaded
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
} else {
    init();
}