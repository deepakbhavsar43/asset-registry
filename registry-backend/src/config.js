const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

function resolvePath(inputPath, fallbackPath) {
    const value = inputPath || fallbackPath;
    return path.resolve(process.cwd(), value);
}

function loadEnvFile(filePath) {
    try {
        if (!filePath) {
            return {};
        }
        const absPath = path.resolve(process.cwd(), filePath);
        if (!fs.existsSync(absPath)) {
            return {};
        }
        const raw = fs.readFileSync(absPath, 'utf8');
        return dotenv.parse(raw);
    } catch {
        return {};
    }
}

function pickPrefixedEnv(prefix) {
    const out = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (!key.startsWith(prefix)) {
            continue;
        }
        out[key.slice(prefix.length)] = value;
    }
    return out;
}

function buildOrgConfig(env, defaults) {
    return {
        ccpPath: resolvePath(env.FABRIC_CCP_PATH, defaults.ccpPath),
        signCertPath: resolvePath(env.FABRIC_SIGNCERT_PATH, defaults.signCertPath),
        keyPath: resolvePath(env.FABRIC_KEY_PATH, defaults.keyPath),
        mspId: env.FABRIC_MSP_ID || defaults.mspId,
        label: env.FABRIC_IDENTITY_LABEL || defaults.label
    };
}

const org1Defaults = {
    ccpPath: '../test-network/organizations/peerOrganizations/org1.example.com/connection-org1.json',
    signCertPath: '../test-network/organizations/peerOrganizations/org1.example.com/users/Admin@org1.example.com/msp/signcerts/cert.pem',
    keyPath: '../test-network/organizations/peerOrganizations/org1.example.com/users/Admin@org1.example.com/msp/keystore',
    mspId: 'Org1MSP',
    label: 'org1Admin'
};

const org2Defaults = {
    ccpPath: '../test-network/organizations/peerOrganizations/org2.example.com/connection-org2.json',
    signCertPath: '../test-network/organizations/peerOrganizations/org2.example.com/users/Admin@org2.example.com/msp/signcerts/cert.pem',
    keyPath: '../test-network/organizations/peerOrganizations/org2.example.com/users/Admin@org2.example.com/msp/keystore',
    mspId: 'Org2MSP',
    label: 'org2Admin'
};

const org1FileEnv = loadEnvFile(process.env.FABRIC_ORG1_ENV_FILE || '.env.org1');
const org2FileEnv = loadEnvFile(process.env.FABRIC_ORG2_ENV_FILE || '.env.org2');

// Back-compat: existing FABRIC_* env vars are treated as Org1 overrides.
const org1MergedEnv = {
    ...org1FileEnv,
    ...pickPrefixedEnv('FABRIC_ORG1_')
};

const org2MergedEnv = {
    ...org2FileEnv,
    ...pickPrefixedEnv('FABRIC_ORG2_')
};

const config = {
    port: Number(process.env.PORT || 3001),
    defaultOrg: (process.env.DEFAULT_FABRIC_ORG || 'org1').toLowerCase(),
    channel: process.env.FABRIC_CHANNEL || org1FileEnv.FABRIC_CHANNEL || org2FileEnv.FABRIC_CHANNEL || 'mychannel',
    chaincode: process.env.FABRIC_CHAINCODE || org1FileEnv.FABRIC_CHAINCODE || org2FileEnv.FABRIC_CHAINCODE || 'assetcc',
    org1: buildOrgConfig(org1MergedEnv, org1Defaults),
    org2: buildOrgConfig(org2MergedEnv, org2Defaults),
    pdfStorageDir: resolvePath(process.env.PDF_STORAGE_DIR, './uploads')
};

config.getOrgConfig = function getOrgConfig(orgKey) {
    const key = String(orgKey || config.defaultOrg).toLowerCase();
    const org = config[key];
    if (!org) {
        throw new Error("Unknown org '" + orgKey + "'. Allowed: org1, org2");
    }
    return org;
};

module.exports = config;
