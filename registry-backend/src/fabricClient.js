const fs = require('fs/promises');
const path = require('path');
const { Gateway, Wallets } = require('fabric-network');

class FabricClient {
    constructor(config) {
        this.config = config;
        this.gateway = null;
        this.contract = null;
        this.wallet = null;
        this.currentOrg = null;
        this._connecting = null;
        this._registeredEventListeners = new Set();
    }

    resolveOrg(org) {
        const resolved = String(org || this.config.defaultOrg || 'org1').trim().toLowerCase();
        if (!['org1', 'org2'].includes(resolved)) {
            throw new Error(`Unknown org '${org}'. Allowed: org1, org2`);
        }
        return resolved;
    }

    async initializeWallet() {
        if (this.wallet) {
            return;
        }

        const wallet = await Wallets.newInMemoryWallet();

        const org1Cert = await this.readIdentityMaterial(this.config.org1.signCertPath, 'cert');
        const org1Key = await this.readIdentityMaterial(this.config.org1.keyPath, 'key');
        await wallet.put(this.config.org1.label, {
            credentials: {
                certificate: org1Cert,
                privateKey: org1Key
            },
            mspId: this.config.org1.mspId,
            type: 'X.509'
        });

        const org2Cert = await this.readIdentityMaterial(this.config.org2.signCertPath, 'cert');
        const org2Key = await this.readIdentityMaterial(this.config.org2.keyPath, 'key');
        await wallet.put(this.config.org2.label, {
            credentials: {
                certificate: org2Cert,
                privateKey: org2Key
            },
            mspId: this.config.org2.mspId,
            type: 'X.509'
        });

        this.wallet = wallet;
    }

    async pathExists(filePath) {
        try {
            await fs.access(filePath);
            return true;
        } catch {
            return false;
        }
    }

    async resolveIdentityPath(inputPath, kind) {
        if (await this.pathExists(inputPath)) {
            const stat = await fs.stat(inputPath);
            if (stat.isFile()) {
                return inputPath;
            }
            if (stat.isDirectory()) {
                return this.pickIdentityFileFromDir(inputPath, kind);
            }
        }

        const parentDir = path.dirname(inputPath);
        if (await this.pathExists(parentDir)) {
            return this.pickIdentityFileFromDir(parentDir, kind);
        }

        throw new Error(`Identity ${kind} path not found: ${inputPath}`);
    }

    async pickIdentityFileFromDir(dirPath, kind) {
        const entries = await fs.readdir(dirPath);
        const files = [];

        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry);
            const stat = await fs.stat(fullPath);
            if (stat.isFile()) {
                files.push(entry);
            }
        }

        let candidate;
        if (kind === 'cert') {
            candidate = files.find((f) => f === 'cert.pem')
                || files.find((f) => f.endsWith('.pem'))
                || files[0];
        } else {
            candidate = files.find((f) => f.endsWith('_sk'))
                || files.find((f) => f === 'priv_sk')
                || files.find((f) => f.includes('key'))
                || files[0];
        }

        if (!candidate) {
            throw new Error(`No ${kind} file found under ${dirPath}`);
        }

        return path.join(dirPath, candidate);
    }

    async readIdentityMaterial(inputPath, kind) {
        const resolvedPath = await this.resolveIdentityPath(inputPath, kind);
        return fs.readFile(resolvedPath, 'utf8');
    }

    async connect(org) {
        const targetOrg = this.resolveOrg(org);
        if (this.contract && this.currentOrg === targetOrg) {
            return;
        }
        if (this._connecting) {
            await this._connecting;
            if (this.contract && this.currentOrg === targetOrg) {
                return;
            }
        }

        this._connecting = (async () => {
            await this.initializeWallet();

            const orgConfig = this.config.getOrgConfig(targetOrg);
            const identityLabel = orgConfig.label;

            const identity = await this.wallet.get(identityLabel);
            if (!identity) {
                throw new Error(`Identity not found in wallet: ${identityLabel}`);
            }

            if (this.gateway) {
                this.gateway.disconnect();
                this.gateway = null;
                this.contract = null;
            }

            const ccpRaw = await fs.readFile(orgConfig.ccpPath, 'utf8');
            const ccp = JSON.parse(ccpRaw);

            this.gateway = new Gateway();
            await this.gateway.connect(ccp, {
                wallet: this.wallet,
                identity: identityLabel,
                discovery: { enabled: true, asLocalhost: true }
            });

            const network = await this.gateway.getNetwork(this.config.channel);
            this.contract = network.getContract(this.config.chaincode);
            this.currentOrg = targetOrg;
        })().finally(() => {
            this._connecting = null;
        });

        await this._connecting;
    }

    async disconnect() {
        if (this.gateway) {
            this.gateway.disconnect();
        }

        this.gateway = null;
        this.contract = null;
        this.currentOrg = null;
    }

    ensureConnected() {
        if (!this.contract) {
            throw new Error('Fabric contract is not initialized');
        }
    }

    async createAsset(assetId, docHash, metadata, org) {
        await this.connect(org);
        await this.contract.submitTransaction('CreateAsset', assetId, docHash, metadata);
    }

    async readAsset(assetId, org) {
        await this.connect(org);
        const result = await this.contract.evaluateTransaction('ReadAsset', assetId);
        return JSON.parse(result.toString('utf8'));
    }

    async transferOwnership(assetId, newOwnerId, org) {
        await this.connect(org);
        await this.contract.submitTransaction('TransferOwnership', assetId, newOwnerId);
    }

    async addContractEventListener(eventName, listener, org = this.config.defaultOrg) {
        await this.connect(org);

        if (this._registeredEventListeners.has(eventName)) {
            return;
        }

        await this.contract.addContractListener(async (event) => {
            const eventNameFromSdk = event.eventName || event.chaincodeEventName;
            if (eventNameFromSdk !== eventName) {
                return;
            }

            const payload = event.payload && event.payload.length > 0
                ? JSON.parse(event.payload.toString())
                : {};

            const txId = this.extractTxId(event, payload);

            await listener(payload, txId, event);
        });

        this._registeredEventListeners.add(eventName);
    }

    extractTxId(event, payload) {
        if (event && event.transactionId) {
            return event.transactionId;
        }

        if (event && event.txId) {
            return event.txId;
        }

        if (event && typeof event.getTransactionEvent === 'function') {
            const txEvent = event.getTransactionEvent();
            if (txEvent && txEvent.transactionId) {
                return txEvent.transactionId;
            }
            if (txEvent && txEvent.txId) {
                return txEvent.txId;
            }
        }

        return payload && payload.txId ? payload.txId : undefined;
    }

    async addOwnershipTransferListener(listener, org = this.config.defaultOrg) {
        await this.addContractEventListener('OwnershipTransferred', listener, org);
    }
}

module.exports = FabricClient;
