require('dotenv').config();

const fs = require('fs/promises');
const path = require('path');
const express = require('express');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');

const config = require('./config');
const FabricClient = require('./fabricClient');
const EventProcessor = require('./eventProcessor');
const { sha256 } = require('./hash');

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const upload = multer({ storage: multer.memoryStorage() });
const fabricClient = new FabricClient(config);
const listenerFabricClient = new FabricClient(config);
const eventProcessor = new EventProcessor({ dbUrl: process.env.DB_URL });

function getRequestedOrg(req) {
    const raw = req.body && req.body.org;
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return String(config.defaultOrg).trim().toLowerCase();
    }
    return String(raw).trim().toLowerCase();
}

async function ensureStorageDirectory() {
    await fs.mkdir(config.pdfStorageDir, { recursive: true });
}

function normalizeMetadata(input) {
    if (!input) {
        return '{}';
    }

    if (typeof input === 'object') {
        return JSON.stringify(input);
    }

    const trimmed = String(input).trim();
    if (!trimmed) {
        return '{}';
    }

    try {
        const parsed = JSON.parse(trimmed);
        return JSON.stringify(parsed);
    } catch {
        return trimmed;
    }
}

function resolveAssetId(req) {
    const raw = req.params.assetId || (req.body && req.body.assetId) || (req.query && req.query.assetId);
    if (raw === undefined || raw === null) {
        return raw;
    }
    const normalized = String(raw).trim();
    return normalized || undefined;
}

function resolveBlockNumber(event) {
    if (!event) {
        return null;
    }

    if (event.blockNumber !== undefined && event.blockNumber !== null) {
        return event.blockNumber;
    }

    if (typeof event.getTransactionEvent === 'function') {
        const txEvent = event.getTransactionEvent();
        if (txEvent && txEvent.blockNumber !== undefined && txEvent.blockNumber !== null) {
            return txEvent.blockNumber;
        }
    }

    return null;
}

app.get('/health', async (_req, res) => {
    const db = await eventProcessor.healthCheck();
    const dbOk = !db.enabled || db.ok;

    return res.status(200).json({
        ok: true,
        service: 'registry-backend',
        degraded: !dbOk,
        eventListener: {
            enabled: eventProcessor.enabled,
            db
        }
    });
});

app.post('/authority/assets', upload.single('pdfFile'), async (req, res) => {
    try {
        const org = getRequestedOrg(req);
        const assetId = resolveAssetId(req);
        const metadata = req.body && req.body.metadata;

        if (!assetId) {
            return res.status(400).json({ error: 'assetId is required' });
        }

        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ error: 'pdfFile is required' });
        }

        const docHash = sha256(req.file.buffer);
        const safeName = `${assetId}-${Date.now()}-${uuidv4()}.pdf`;
        const outputPath = path.join(config.pdfStorageDir, safeName);

        await fs.writeFile(outputPath, req.file.buffer);

        await fabricClient.createAsset(
            assetId,
            docHash,
            normalizeMetadata(metadata),
            org
        );

        const onChainAsset = await fabricClient.readAsset(assetId, org);

        return res.status(201).json({
            assetId,
            ownerId: onChainAsset.ownerId,
            docHash,
            storedPdf: outputPath
        });
    } catch (error) {
        return res.status(500).json({
            error: 'Failed to create asset',
            details: error.message
        });
    }
});

app.post(['/authority/assets/transfer', '/authority/assets/:assetId/transfer'], upload.none(), async (req, res) => {
    try {
        const org = getRequestedOrg(req);
        const assetId = resolveAssetId(req);
        const targetOwnerId = req.body.ownerId || req.body.newOwnerId || req.query.ownerId || req.query.newOwnerId;

        if (!assetId) {
            return res.status(400).json({ error: 'assetId is required' });
        }

        if (!targetOwnerId) {
            return res.status(400).json({ error: 'ownerId is required' });
        }

        await fabricClient.transferOwnership(assetId, targetOwnerId, org);

        return res.json({
            assetId,
            ownerId: targetOwnerId,
            status: 'transferred'
        });
    } catch (error) {
        return res.status(500).json({
            error: 'Failed to transfer ownership',
            details: error.message
        });
    }
});

app.get('/assets/read', upload.none(), async (req, res) => {
    try {
        const org = getRequestedOrg(req);
        const assetId = resolveAssetId(req);

        if (!assetId) {
            return res.status(400).json({ error: 'assetId is required' });
        }

        const asset = await fabricClient.readAsset(assetId, org);
        return res.json(asset);
    } catch (error) {
        if (error.message && error.message.includes('Asset not found')) {
            return res.status(404).json({
                error: 'Asset not found',
                details: error.message
            });
        }
        return res.status(500).json({
            error: 'Failed to read asset',
            details: error.message
        });
    }
});



app.post('/assets/read', upload.none(), async (req, res) => {
    try {
        const org = getRequestedOrg(req);
        const assetId = resolveAssetId(req);

        if (!assetId) {
            return res.status(400).json({ error: 'assetId is required' });
        }

        const asset = await fabricClient.readAsset(assetId, org);
        return res.json(asset);
    } catch (error) {
        if (error.message && error.message.includes('Asset not found')) {
            return res.status(404).json({
                error: 'Asset not found',
                details: error.message
            });
        }
        return res.status(500).json({
            error: 'Failed to read asset',
            details: error.message
        });
    }
});

app.post(['/verify/:assetId', '/verify'], upload.single('pdfFile'), async (req, res) => {
    try {
        const org = getRequestedOrg(req);
        const assetId = resolveAssetId(req);

        if (!assetId) {
            return res.status(400).json({ error: 'assetId is required' });
        }

        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ error: 'pdfFile is required' });
        }

        const uploadedHash = sha256(req.file.buffer);
        const asset = await fabricClient.readAsset(assetId, org);
        const onChainHash = asset.docHash;

        return res.json({
            assetId,
            match: uploadedHash === onChainHash,
            uploadedHash,
            onChainHash
        });
    } catch (error) {
        return res.status(500).json({
            error: 'Failed to verify document',
            details: error.message
        });
    }
});

async function bootstrap() {
    await ensureStorageDirectory();

    const dbHealth = await eventProcessor.healthCheck();
    if (dbHealth.enabled && dbHealth.ok) {
        console.log('[health] Postgres connectivity check passed');
    } else if (dbHealth.enabled) {
        console.warn(`[health] Postgres connectivity check failed: ${dbHealth.reason}`);
    } else {
        console.log('[health] Postgres not configured');
    }

    if (eventProcessor.enabled && dbHealth.ok) {
        await listenerFabricClient.addContractEventListener('AssetCreated', async (payload, txId, event) => {
            console.log('[event-listener] AssetCreated received', { txId, payload });
            try {
                await eventProcessor.handleAssetCreated(payload, txId, {
                    eventName: 'AssetCreated',
                    blockNumber: resolveBlockNumber(event)
                });
                console.log(`[event-listener] DB asset insert/update done for txId=${txId}`);
            } catch (error) {
                console.error(`[event-listener] Failed processing AssetCreated txId=${txId}:`, error.message);
            }
        }, 'org1');

        await listenerFabricClient.addOwnershipTransferListener(async (payload, txId, event) => {
            console.log('[event-listener] OwnershipTransferred received', { txId, payload });
            try {
                await eventProcessor.handleOwnershipTransfer(payload, txId, {
                    eventName: 'OwnershipTransferred',
                    blockNumber: resolveBlockNumber(event)
                });
                console.log(`[event-listener] DB updated for txId=${txId}`);
            } catch (error) {
                console.error(`[event-listener] Failed processing txId=${txId}:`, error.message);
            }
        }, 'org1');
        console.log('[event-listener] AssetCreated + OwnershipTransferred listeners registered on org1 contract');
    } else if (eventProcessor.enabled) {
        console.warn('[event-listener] DB unreachable, chaincode event listeners not started');
    } else {
        console.log('[event-listener] DB config not set, chaincode event DB listeners disabled');
    }

    app.listen(config.port, () => {
        console.log(`Registry backend listening on port ${config.port}`);
    });
}

bootstrap().catch((error) => {
    console.error('Failed to start backend:', error);
    process.exit(1);
});

process.on('SIGINT', async () => {
    await fabricClient.disconnect();
    await listenerFabricClient.disconnect();
    await eventProcessor.close();
    process.exit(0);
});
