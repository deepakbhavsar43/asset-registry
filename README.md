# Fabric Asset Registry Project Documentation

This project uses Hyperledger Fabric `test-network` to deploy and invoke custom chaincode (`assetcc`) through a Node.js API (`registry-backend`).

It supports:
- Chaincode transactions for asset creation, read, transfer, and document verification.
- Dynamic org-based invocation (`org1` / `org2`) from one API runtime.
- Event-driven PostgreSQL sync using chaincode events (`AssetCreated`, `OwnershipTransferred`).

## Quick Start (End-to-End)

```bash
# 1) Download Fabric script and pull prerequisites
curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh && chmod +x install-fabric.sh
./install-fabric.sh d s b

# 2) Start network and deploy chaincode from this repo
cd test-network
./network.sh up createChannel -c mychannel -ca
./network.sh deployCC -ccn assetcc -ccp ../chaincode/asset-registry -ccl javascript

# 3) Start backend
cd ../registry-backend
cp .env.example .env
npm install
npm run db:setup
npm start
```

Before `npm start`, make sure `.env` has valid Fabric identity/cert paths and DB settings.

---

## Directory Structure (Key Paths)

```text
fabric-samples/
├── chaincode/
│   └── asset-registry/
│       ├── asset-contract.js
│       ├── index.js
│       └── package.json
├── registry-backend/
│   ├── .env.example
│   ├── package.json
│   ├── scripts/
│   │   └── setup-db.js
│   └── src/
│       ├── config.js
│       ├── eventProcessor.js
│       ├── fabricClient.js
│       ├── hash.js
│       └── server.js
└── test-network/
	├── network.sh
	└── organizations/
```

---

## 1) Project Components

- **Fabric test network**: Peers, orderer, channel (`mychannel`), MSP identities.
- **Chaincode**: `chaincode/asset-registry/asset-contract.js` (`assetcc`).
- **API service**: `registry-backend` (Express + `fabric-network`).
- **Event processor**: listens to chaincode events and writes to PostgreSQL.
- **PostgreSQL**: read-model tables (`assets`, `processed_events`).

---

## 2) High-Level Architecture

```mermaid
%%{init: {'theme':'base','themeVariables': {
'primaryTextColor':'#111111',
'lineColor':'#355070',
'fontFamily':'Inter, Segoe UI, Arial',
'fontSize':'14px'
}}}%%
flowchart LR
	subgraph UX[Client Layer]
		Client[Client / Postman]
	end

	subgraph APP[Application Layer]
		API["Registry Backend API<br/>Express + Fabric SDK"]
		Org1[Org1 Identity]
		Org2[Org2 Identity]
	end

	subgraph FAB[Fabric Network]
		Channel["Fabric Channel<br/>mychannel"]
		CC["Chaincode<br/>assetcc"]
		Events["Contract Events<br/>AssetCreated / OwnershipTransferred"]
	end

	subgraph DATA[Data Layer]
		EP[Event Processor]
		DB[("PostgreSQL<br/>assets + processed_events")]
	end

	Client -->|Invoke APIs| API
	API -->|Use signing identity| Org1
	API -->|Use signing identity| Org2
	Org1 -->|Submit Tx| Channel
	Org2 -->|Submit Tx| Channel
	Channel -->|Execute| CC
	CC -->|Emit events| Events
	Events -->|Listen + transform| EP
	EP -->|Upsert / Insert| DB

	classDef client fill:#FFE8A3,stroke:#C58A00,color:#111111,stroke-width:1.5px;
	classDef backend fill:#B7E4FF,stroke:#1976D2,color:#111111,stroke-width:1.5px;
	classDef fabric fill:#D7FFD9,stroke:#2E7D32,color:#111111,stroke-width:1.5px;
	classDef event fill:#FFD6E7,stroke:#AD1457,color:#111111,stroke-width:1.5px;
	classDef data fill:#E6D9FF,stroke:#6A1B9A,color:#111111,stroke-width:1.5px;

	class Client client;
	class API,Org1,Org2 backend;
	class Channel,CC fabric;
	class Events,EP event;
	class DB data;
```

---

## 3) Transaction Flow (API → Chaincode)

```mermaid
%%{init: {'theme':'base','themeVariables': {
'primaryTextColor':'#111111',
'lineColor':'#355070',
'signalColor':'#355070',
'fontFamily':'Inter, Segoe UI, Arial',
'fontSize':'14px'
}}}%%
sequenceDiagram
	autonumber
	participant U as User
	participant A as API (registry-backend)
	participant F as Fabric Gateway
	participant C as assetcc
	participant P as PostgreSQL (event sync)

	rect rgb(239, 248, 255)
	U->>A: POST /authority/assets (assetId, metadata, pdfFile, org)
	A->>A: Hash PDF (SHA-256)
	A->>F: submitTransaction(CreateAsset)
	F->>C: CreateAsset(assetId, docHash, metadata)
	C-->>F: Commit + AssetCreated event
	F-->>A: Tx success
	A-->>U: 201 Created
	end

	rect rgb(252, 243, 255)
	C-->>A: Contract event listener callback
	A->>P: Upsert assets + insert processed_events (tx_id)
	end
```

---

## 4) Event-Driven DB Sync Flow

```mermaid
%%{init: {'theme':'base','themeVariables': {
'primaryTextColor':'#111111',
'lineColor':'#355070',
'fontFamily':'Inter, Segoe UI, Arial',
'fontSize':'14px'
}}}%%
flowchart TD
	E1[AssetCreated event]
	E2[OwnershipTransferred event]
	L[Listener in API]
	W1[Upsert assets row]
	W2[Update owner + last_tx_id]
	PE["Insert processed_events row<br/>(tx_id, event_name, asset_id, payload, block_number)"]

	E1 --> L
	E2 --> L
	L -->|AssetCreated| W1 --> PE --> DONE[Done]
	L -->|OwnershipTransferred| W2 --> PE

	classDef event fill:#FFD6E7,stroke:#AD1457,color:#111111,stroke-width:1.5px;
	classDef proc fill:#B7E4FF,stroke:#1976D2,color:#111111,stroke-width:1.5px;
	classDef db fill:#E6D9FF,stroke:#6A1B9A,color:#111111,stroke-width:1.5px;
	classDef ok fill:#D7FFD9,stroke:#2E7D32,color:#111111,stroke-width:1.5px;

	class E1,E2 event;
	class L,W1,W2 proc;
	class PE db;
	class DONE ok;
```

---

## 5) Setup Guide

### A. Download Fabric samples, Docker images, and binaries

Run:

```bash
curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh && chmod +x install-fabric.sh
```

To pull Docker containers and clone samples repo, run either:

```bash
./install-fabric.sh docker samples binary
```

or shorthand:

```bash
./install-fabric.sh d s b
```

### B. Bring up test-network and deploy asset-registry chaincode

Use the standard Fabric samples flow in `test-network` to:
- bring up network,
- create channel `mychannel`,
- deploy chaincode name `assetcc` from `chaincode/asset-registry`.

Example:

```bash
cd test-network
./network.sh up createChannel -c mychannel -ca
./network.sh deployCC -ccn assetcc -ccp ../chaincode/asset-registry -ccl javascript
```

### C. Configure backend

From `registry-backend`:

```bash
cd ../registry-backend
cp .env.example .env
npm install
```

Set either:
- `DB_URL=postgresql://...`
or
- `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`

Also ensure Fabric connection values in `.env`/org env files match your local network paths and certs.

### D. Create DB tables (one-time)

```bash
npm run db:setup
```

### E. Start backend API

```bash
npm start
```

---

## 6) Core Endpoints

- `GET /health`
- `POST /authority/assets`
- `POST /authority/assets/transfer`
- `GET /assets/read`
- `POST /assets/read`
- `POST /verify`

Org selection precedence:
1. body field `org`
2. default org (`org1`, or `DEFAULT_FABRIC_ORG`)

---

## 7) Database Schema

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

---

## 8) Useful Verification Queries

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

---

## 9) Notes

- Chaincode authority check currently allows only `Org1MSP` for create/transfer operations.
- Ownership transfer is owner-restricted: only current asset owner can transfer that asset.
- If DB is unreachable, API can still run; event listeners are gated by DB health.
- For full endpoint examples and backend details, see `registry-backend/README.md`.

