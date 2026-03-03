const { Pool } = require('pg');

class EventProcessor {
    constructor(config = {}) {
        const poolConfig = this.resolvePoolConfig(config);
        this.enabled = Boolean(poolConfig);
        this.pool = this.enabled ? new Pool(poolConfig) : null;
    }

    resolvePoolConfig(config = {}) {
        if (config.dbUrl || process.env.DB_URL) {
            return {
                connectionString: config.dbUrl || process.env.DB_URL
            };
        }

        const host = config.pgHost || process.env.PGHOST;
        const port = Number(config.pgPort || process.env.PGPORT || 5432);
        const database = config.pgDatabase || process.env.PGDATABASE;
        const user = config.pgUser || process.env.PGUSER;
        const password = config.pgPassword || process.env.PGPASSWORD;

        if (!host || !database || !user || typeof password === 'undefined') {
            return null;
        }

        return { host, port, database, user, password };
    }

    async handleAssetCreated(payload, txId, eventMeta = {}) {
        if (!this.enabled) {
            return;
        }

        const effectiveTxId = txId || payload.txId;
        if (!effectiveTxId) {
            throw new Error('txId is required for event processing');
        }

        const assetId = String(payload.assetId || '').trim();
        const ownerId = String(payload.ownerId || '').trim();
        const docHash = String(payload.docHash || '').trim();
        const createdAt = payload.createdAt;
        const updatedAt = payload.updatedAt;

        if (!assetId || !ownerId || !docHash || !createdAt || !updatedAt) {
            throw new Error('assetId, ownerId, docHash, createdAt, updatedAt are required for event processing');
        }

        const client = await this.pool.connect();

        try {
            await client.query('BEGIN');

            await client.query(
                `INSERT INTO assets(asset_id, owner_id, doc_hash, created_tx_id, last_tx_id, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6::timestamp, $7::timestamp)
                 ON CONFLICT (asset_id)
                 DO UPDATE SET
                     owner_id = EXCLUDED.owner_id,
                     doc_hash = EXCLUDED.doc_hash,
                     last_tx_id = EXCLUDED.last_tx_id,
                     updated_at = EXCLUDED.updated_at`,
                [assetId, ownerId, docHash, effectiveTxId, effectiveTxId, createdAt, updatedAt]
            );

            await this.insertProcessedEvent(client, {
                txId: effectiveTxId,
                eventName: eventMeta.eventName || 'AssetCreated',
                assetId,
                payload,
                blockNumber: eventMeta.blockNumber
            });

            await client.query('COMMIT');
            return { txId: effectiveTxId, assetId };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    async handleOwnershipTransfer(payload, txId, eventMeta = {}) {
        if (!this.enabled) {
            return;
        }

        const effectiveTxId = txId || payload.txId;
        if (!effectiveTxId) {
            throw new Error('txId is required for event processing');
        }

        const assetId = String(payload.assetId || '').trim();
        const newOwnerId = String(payload.newOwnerId || '').trim();
        if (!assetId || !newOwnerId) {
            throw new Error('assetId and newOwnerId are required for event processing');
        }

        const client = await this.pool.connect();

        try {
            await client.query('BEGIN');

            await client.query(
                `UPDATE assets
                 SET owner_id = $1,
                     last_tx_id = $2,
                     updated_at = NOW()
                 WHERE asset_id = $3`,
                [newOwnerId, effectiveTxId, assetId]
            );

            await this.insertProcessedEvent(client, {
                txId: effectiveTxId,
                eventName: eventMeta.eventName || 'OwnershipTransferred',
                assetId,
                payload,
                blockNumber: eventMeta.blockNumber
            });

            await client.query('COMMIT');
            return { txId: effectiveTxId, assetId };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    normalizeBlockNumber(blockNumber) {
        if (blockNumber === undefined || blockNumber === null) {
            return null;
        }

        if (typeof blockNumber === 'number' || typeof blockNumber === 'bigint') {
            return String(blockNumber);
        }

        if (typeof blockNumber === 'string') {
            return blockNumber;
        }

        if (typeof blockNumber.toString === 'function') {
            const value = blockNumber.toString();
            return value && value !== '[object Object]' ? value : null;
        }

        return null;
    }

    async insertProcessedEvent(client, { txId, eventName, assetId, payload, blockNumber }) {
        const normalizedBlockNumber = this.normalizeBlockNumber(blockNumber);
        await client.query(
            `INSERT INTO processed_events(tx_id, event_name, asset_id, payload, block_number)
             VALUES ($1, $2, $3, $4::jsonb, $5::bigint)`,
            [txId, eventName, assetId || null, JSON.stringify(payload || {}), normalizedBlockNumber]
        );
    }

    async close() {
        if (this.pool) {
            await this.pool.end();
        }
    }

    async healthCheck() {
        if (!this.enabled) {
            return { enabled: false, ok: false, reason: 'db-config-not-set' };
        }

        let client;
        try {
            client = await this.pool.connect();
            await client.query('SELECT 1');
            return { enabled: true, ok: true };
        } catch (error) {
            return { enabled: true, ok: false, reason: error.message };
        } finally {
            if (client) {
                client.release();
            }
        }
    }
}

module.exports = EventProcessor;
