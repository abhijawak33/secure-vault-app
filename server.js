const express = require("express");
const cors = require("cors");
const multer = require("multer");
const bcrypt = require("bcrypt");
const { BlobServiceClient } = require("@azure/storage-blob");
const { SecretClient } = require("@azure/keyvault-secrets");
const { DefaultAzureCredential } = require("@azure/identity");
const mysql = require('mysql2/promise');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs').promises;

const app = express();
app.use(cors());
app.use(express.json());

// Configure multer for memory storage (for Azure)
const upload = multer({ storage: multer.memoryStorage() });

// ============ AZURE CONFIGURATION ============
// Get from environment variables
const storageConnectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
const keyVaultUrl = `https://${process.env.KEY_VAULT_NAME}.vault.azure.net`;
const sqlConfig = {
    host: process.env.SQL_SERVER_NAME,
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    database: process.env.SQL_DATABASE,
    ssl: { rejectUnauthorized: false }
};

// Azure Clients
let blobContainerClient;
let secretClient;
let sqlPool;

// Initialize Azure Services
async function initializeAzure() {
    try {
        // 1. Blob Storage
        const blobServiceClient = BlobServiceClient.fromConnectionString(storageConnectionString);
        blobContainerClient = blobServiceClient.getContainerClient("vault-files");
        await blobContainerClient.createIfNotExists();
        console.log("✅ Azure Blob Storage connected");

        // 2. Key Vault
        const credential = new DefaultAzureCredential();
        secretClient = new SecretClient(keyVaultUrl, credential);
        console.log("✅ Azure Key Vault connected");

        // 3. SQL Database
        sqlPool = await mysql.createPool(sqlConfig);
        
        // Create tables if not exists
        await sqlPool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT PRIMARY KEY AUTO_INCREMENT,
                email VARCHAR(255) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                question VARCHAR(255) NOT NULL,
                answer VARCHAR(255) NOT NULL,
                master_device_id VARCHAR(255) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        
        await sqlPool.query(`
            CREATE TABLE IF NOT EXISTS devices (
                id INT PRIMARY KEY AUTO_INCREMENT,
                device_id VARCHAR(255) NOT NULL,
                user_email VARCHAR(255) NOT NULL,
                friendly_name VARCHAR(255),
                approved BOOLEAN DEFAULT FALSE,
                is_master BOOLEAN DEFAULT FALSE,
                approved_by VARCHAR(255),
                approved_at TIMESTAMP,
                requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_email) REFERENCES users(email)
            )
        `);
        
        await sqlPool.query(`
            CREATE TABLE IF NOT EXISTS files (
                id VARCHAR(255) PRIMARY KEY,
                file_name VARCHAR(255) NOT NULL,
                blob_url VARCHAR(500) NOT NULL,
                key_vault_secret VARCHAR(255) NOT NULL,
                iv TEXT NOT NULL,
                uploaded_by VARCHAR(255),
                uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        
        console.log("✅ Azure SQL Database connected");
        return true;
    } catch (error) {
        console.error("Azure initialization error:", error);
        return false;
    }
}

// ============ API ENDPOINTS ============

// REGISTER
app.post("/register", async (req, res) => {
    const { email, password, question, answer, deviceId, deviceName } = req.body;
    
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        const hashedAnswer = await bcrypt.hash(answer.toLowerCase(), 10);
        
        // Insert user
        await sqlPool.query(
            `INSERT INTO users (email, password, question, answer, master_device_id) 
             VALUES (?, ?, ?, ?, ?)`,
            [email, hashedPassword, question, hashedAnswer, deviceId]
        );
        
        // Insert master device
        await sqlPool.query(
            `INSERT INTO devices (device_id, user_email, friendly_name, approved, is_master) 
             VALUES (?, ?, ?, ?, ?)`,
            [deviceId, email, deviceName, true, true]
        );
        
        res.json({ success: true, message: "Registered", isMaster: true });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: "Registration failed" });
    }
});

// LOGIN
app.post("/login", async (req, res) => {
    const { email, password, deviceId, deviceName } = req.body;
    
    try {
        const [users] = await sqlPool.query(
            "SELECT * FROM users WHERE email = ?",
            [email]
        );
        
        if (users.length === 0) {
            return res.json({ success: false, message: "User not found" });
        }
        
        const user = users[0];
        const valid = await bcrypt.compare(password, user.password);
        
        if (!valid) {
            return res.json({ success: false, message: "Wrong password" });
        }
        
        // Check if device exists
        const [devices] = await sqlPool.query(
            "SELECT * FROM devices WHERE device_id = ? AND user_email = ?",
            [deviceId, email]
        );
        
        let isNewDevice = false;
        let isApproved = false;
        
        if (devices.length === 0) {
            isNewDevice = true;
            isApproved = (user.master_device_id === deviceId);
            await sqlPool.query(
                `INSERT INTO devices (device_id, user_email, friendly_name, approved, is_master) 
                 VALUES (?, ?, ?, ?, ?)`,
                [deviceId, email, deviceName, isApproved, deviceId === user.master_device_id]
            );
        } else {
            isApproved = devices[0].approved;
        }
        
        res.json({
            success: true,
            isMaster: (deviceId === user.master_device_id),
            isApproved: isApproved,
            isNewDevice: isNewDevice
        });
        
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: "Login failed" });
    }
});

// UPLOAD TO AZURE BLOB STORAGE
app.post("/upload", upload.single("file"), async (req, res) => {
    try {
        const fileId = uuidv4();
        const originalName = req.file.originalname;
        const blobName = `${fileId}/${originalName}`;
        
        // Upload to Azure Blob Storage
        const blockBlobClient = blobContainerClient.getBlockBlobClient(blobName);
        await blockBlobClient.upload(req.file.buffer, req.file.buffer.length);
        
        // Store encryption keys in Azure Key Vault
        const secretName = `file-key-${fileId}`;
        const keyData = JSON.stringify({
            key: req.body.key,
            iv: req.body.iv
        });
        
        await secretClient.setSecret(secretName, keyData);
        
        // Store file metadata in SQL
        await sqlPool.query(
            `INSERT INTO files (id, file_name, blob_url, key_vault_secret, iv) 
             VALUES (?, ?, ?, ?, ?)`,
            [fileId, originalName, blockBlobClient.url, secretName, req.body.iv]
        );
        
        res.json({ fileId, name: originalName, message: "Uploaded to Azure" });
        
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Upload failed" });
    }
});

// GET FILE LIST
app.post("/files", async (req, res) => {
    try {
        const [files] = await sqlPool.query(
            "SELECT id, file_name as name, uploaded_at FROM files ORDER BY uploaded_at DESC"
        );
        res.json(files);
    } catch (error) {
        console.error(error);
        res.json([]);
    }
});

// DOWNLOAD FROM AZURE
app.get("/download/:id", async (req, res) => {
    try {
        const [files] = await sqlPool.query(
            "SELECT * FROM files WHERE id = ?",
            [req.params.id]
        );
        
        if (files.length === 0) {
            return res.status(404).send("File not found");
        }
        
        const file = files[0];
        const blobName = `${file.id}/${file.file_name}`;
        const blobClient = blobContainerClient.getBlockBlobClient(blobName);
        
        const downloadResponse = await blobClient.download();
        res.setHeader('Content-Type', 'application/octet-stream');
        downloadResponse.readableStreamBody.pipe(res);
        
    } catch (error) {
        console.error(error);
        res.status(500).send("Download failed");
    }
});

// GET DECRYPTION KEYS
app.post("/get-key", async (req, res) => {
    try {
        const [files] = await sqlPool.query(
            "SELECT key_vault_secret, iv FROM files WHERE id = ?",
            [req.body.fileId]
        );
        
        if (files.length === 0) {
            return res.status(404).json({ error: "File not found" });
        }
        
        const secretData = await secretClient.getSecret(files[0].key_vault_secret);
        const { key } = JSON.parse(secretData.value);
        
        res.json({ key, iv: files[0].iv });
        
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Failed to retrieve key" });
    }
});

// GET DEVICES
app.post("/devices", async (req, res) => {
    try {
        const [devices] = await sqlPool.query(
            "SELECT device_id as id, friendly_name, approved, is_master, approved_by FROM devices WHERE user_email = ?",
            [req.body.email]
        );
        
        const [user] = await sqlPool.query(
            "SELECT master_device_id FROM users WHERE email = ?",
            [req.body.email]
        );
        
        const devicesWithPermissions = devices.map(device => ({
            ...device,
            canApprove: device.device_id === user[0].master_device_id
        }));
        
        res.json(devicesWithPermissions);
    } catch (error) {
        console.error(error);
        res.json([]);
    }
});

// APPROVE DEVICE (only master)
app.post("/approve-device", async (req, res) => {
    const { email, deviceId, approvingDeviceId } = req.body;
    
    try {
        const [user] = await sqlPool.query(
            "SELECT master_device_id FROM users WHERE email = ?",
            [email]
        );
        
        if (user[0].master_device_id !== approvingDeviceId) {
            return res.status(403).json({
                success: false,
                message: "Only master device can approve"
            });
        }
        
        await sqlPool.query(
            `UPDATE devices 
             SET approved = true, approved_by = ? 
             WHERE device_id = ? AND user_email = ?`,
            [approvingDeviceId, deviceId, email]
        );
        
        res.json({ success: true });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false });
    }
});

// SECURITY QUESTION
app.post("/get-question", async (req, res) => {
    try {
        const [users] = await sqlPool.query(
            "SELECT question FROM users WHERE email = ?",
            [req.body.email]
        );
        res.json({ question: users[0]?.question || null });
    } catch (error) {
        res.json({ question: null });
    }
});

app.post("/verify-answer", async (req, res) => {
    try {
        const [users] = await sqlPool.query(
            "SELECT answer FROM users WHERE email = ?",
            [req.body.email]
        );
        
        if (users.length === 0) {
            return res.send("User not found");
        }
        
        const valid = await bcrypt.compare(req.body.answer.toLowerCase(), users[0].answer);
        res.send(valid ? "Verified" : "Wrong answer");
        
    } catch (error) {
        res.send("Error");
    }
});

// CHECK IF CAN APPROVE
app.post("/can-approve", async (req, res) => {
    try {
        const [users] = await sqlPool.query(
            "SELECT master_device_id FROM users WHERE email = ?",
            [req.body.email]
        );
        
        res.json({
            canApprove: users[0]?.master_device_id === req.body.deviceId
        });
    } catch (error) {
        res.json({ canApprove: false });
    }
});

// START SERVER
const PORT = process.env.PORT || 5000;

async function startServer() {
    const azureReady = await initializeAzure();
    
    if (azureReady) {
        app.listen(PORT, () => {
            console.log(`✅ Server running on port ${PORT}`);
            console.log(`✅ Azure integration active`);
        });
    } else {
        console.error("❌ Failed to initialize Azure services");
        process.exit(1);
    }
}

startServer();