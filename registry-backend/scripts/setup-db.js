require('dotenv').config();

const { Pool } = require('pg');

function resolvePoolConfig() {
    if (process.env.DB_URL) {
        return { connectionString: process.env.DB_URL };
    }

    const host = process.env.PGHOST;
    const port = Number(process.env.PGPORT || 5432);
    const database = process.env.PGDATABASE;
    const user = process.env.PGUSER;
    const password = process.env.PGPASSWORD;

    if (!host || !database || !user || typeof password === 'undefined') {
        throw new Error('Database config missing. Set DB_URL or PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD in .env');
    }

    return { host, port, database, user, password };
}

async function setupDatabase() {
    const pool = new Pool(resolvePoolConfig());
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        await client.query(`
            CREATE TABLE IF NOT EXISTS assets (
                asset_id TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL,
                doc_hash TEXT NOT NULL,
                created_tx_id TEXT NOT NULL,
                last_tx_id TEXT NOT NULL,
                created_at TIMESTAMP NOT NULL,
                updated_at TIMESTAMP NOT NULL
            )
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS processed_events (
                tx_id TEXT PRIMARY KEY,
                event_name TEXT NOT NULL,
                asset_id TEXT,
                payload JSONB,
                block_number BIGINT,
                processed_at TIMESTAMP DEFAULT NOW()
            )
        `);

        await client.query('COMMIT');
        console.log('Database setup completed: tables assets and processed_events are ready.');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
        await pool.end();
    }
}

setupDatabase().catch((error) => {
    console.error('Database setup failed:', error.message);
    process.exit(1);
});
