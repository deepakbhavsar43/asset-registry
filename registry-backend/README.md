# Registry Backend (Node.js)

Node.js + Express API for invoking `assetcc` chaincode on Hyperledger Fabric `test-network`.

## Endpoints

- `GET /health`
- `POST /authority/assets` (multipart form: `assetId`, `metadata`, `pdfFile`)
- `POST /authority/assets/transfer` (json body: `assetId`, `ownerId`)
- `GET /assets/read` (json or form body: `assetId`)

- `POST /verify` (multipart form: `assetId`, `pdfFile`)

Legacy compatible routes also work:

- `POST /verify/:assetId`

## Chaincode field consistency

On-chain asset fields used by this API are:

- `assetId`
- `ownerId`
- `docHash`
- `metadata`
- `createdAt`
- `updatedAt`

`docHash` is computed by backend from `pdfFile` using SHA-256 and then sent to chaincode.
`ownerId` is derived in chaincode using `ctx.clientIdentity.getID()`.

## Setup

1. Start Fabric network and deploy chaincode (`assetcc`) on channel `mychannel`.
2. In this folder:

```bash
cp .env.example .env
npm install
npm start
```

Server runs on `http://localhost:3001` by default.

## Backend code flow

Core files:

- `src/server.js` → Express routes, request parsing, health endpoint, bootstrap.
- `src/fabricClient.js` → Fabric Gateway connect/invoke/query and event listener registration.
- `src/eventProcessor.js` → Postgres projection updates for `AssetCreated` and `OwnershipTransferred`.
- `src/config.js` → environment-driven config for Fabric, storage, and DB.

Request flow:

1. API receives request (`assetId`, optional `org`, and file where needed).
2. Backend computes SHA-256 for uploaded PDF (`hash.js`) when creating/verifying assets.
3. Backend invokes/evaluates chaincode through `fabricClient`.
4. Chaincode events are consumed and written to Postgres by `eventProcessor`.

## Event-driven DB sync (AssetCreated + OwnershipTransferred)

To keep a Postgres read model in sync with events, create:

```sql
CREATE TABLE assets (
  asset_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  doc_hash TEXT NOT NULL,
  created_tx_id TEXT NOT NULL,
  last_tx_id TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL,
  updated_at TIMESTAMP NOT NULL
);

CREATE TABLE processed_events (
  tx_id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  asset_id TEXT,
  payload JSONB,
  block_number BIGINT,
  processed_at TIMESTAMP DEFAULT NOW()
);
```

Or run one-time setup script:

```bash
npm run db:setup
```

Quick verification after one `CreateAsset` and one `TransferOwnership`:

```sql
SELECT asset_id, owner_id, doc_hash, created_tx_id, last_tx_id, created_at, updated_at
FROM assets
ORDER BY updated_at DESC;

SELECT tx_id, event_name, asset_id, block_number, processed_at
FROM processed_events
ORDER BY processed_at DESC;

SELECT tx_id, event_name, asset_id, payload
FROM processed_events
WHERE asset_id = 'asset1'
ORDER BY processed_at DESC;
```

Set DB config to enable listener processing:

```bash
DB_URL=postgresql://username:password@localhost:5432/registry npm start
```

or

```bash
PGHOST=localhost
PGPORT=5432
PGDATABASE=registry
PGUSER=postgres
PGPASSWORD=postgres
npm start
```

If DB config is not set, listener processing is disabled.

Backend listens for:

- `AssetCreated` → inserts/updates `assets` and records `tx_id` in `processed_events`
- `OwnershipTransferred` → updates owner + `last_tx_id` and records `tx_id` in `processed_events`

`npm start` now starts a single API instance that can invoke Fabric as Org1 or Org2 per request.

### Run as Org1 or Org2

This API can now sign transactions as Org1 or Org2 *per request*.

Org selection is body-based:

- Send `org` in request body/form-data (for example: `org1` or `org2`).
- If `org` is missing/empty, backend falls back to `DEFAULT_FABRIC_ORG` (default `org1`).

By default it loads Org1 from `.env.org1` and Org2 from `.env.org2` (both optional; you can also provide `FABRIC_ORG1_*` / `FABRIC_ORG2_*` env vars).

- Run as Org1:

- Run with both orgs available:

```bash
cp .env.example .env
npm start
```

- Force default org (optional):

```bash
DEFAULT_FABRIC_ORG=org2 npm start
```

- Legacy single-org mode (still works):

Run as Org1:

```bash
npm run start:org1
```

- Run as Org2:

```bash
npm run start:org2
```

Equivalent manual Org2 setup:

```bash
cp .env.org2 .env
npm start
```

With current chaincode RBAC (`checkAuthority` allows only `Org1MSP` for create/transfer):

- Org2 can call read endpoints (`GET /assets/:assetId`, `POST /verify/:assetId`)
- Org2 can call read endpoints (`GET /assets/read`, `POST /assets/read`, `POST /verify/:assetId`)
- Org2 cannot call authority-only operations (`POST /authority/assets`, `POST /authority/assets/transfer`)

## Example cURL

Create asset:

```bash
curl -X POST http://localhost:3001/authority/assets \
  -F 'assetId=asset1' \
  -F 'org=org1' \
  -F 'metadata={"category":"invoice"}' \
  -F 'pdfFile=@/path/to/sample.pdf'
```

Transfer:

```bash
curl -X POST http://localhost:3001/authority/assets/transfer \
  -H 'Content-Type: application/json' \
  -d '{"assetId":"asset1","ownerId":"bob","org":"org1"}'
```

Read asset:

```bash
curl -X POST http://localhost:3001/assets/read \
  -H 'Content-Type: application/json' \
  -d '{"assetId":"asset1","org":"org2"}'

```

Verify PDF:

```bash
curl -X POST http://localhost:3001/verify \
  -F 'assetId=asset1' \
  -F 'org=org2' \
  -F 'pdfFile=@/path/to/sample.pdf'
```
