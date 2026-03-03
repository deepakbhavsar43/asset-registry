'use strict';

const { Contract } = require('fabric-contract-api');

class AssetContract extends Contract {
    getInvokerDetails(ctx) {
        return {
            mspId: ctx.clientIdentity.getMSPID(),
            clientId: ctx.clientIdentity.getAttributeValue('hf.EnrollmentID'),
            txId: ctx.stub.getTxID()
        };
    }

    checkAuthority(ctx) {
        const { mspId, clientId, txId } = this.getInvokerDetails(ctx);
        console.log(`[assetcc][checkAuthority] txId=${txId} mspId=${mspId} clientId=${clientId}`);
        if (mspId !== 'Org1MSP') {
            throw new Error('Access denied: Only Primary Authority allowed');
        }
    }

    async CreateAsset(ctx, assetId, docHash, metadata) {
        const { mspId, clientId, txId } = this.getInvokerDetails(ctx);
        console.log(`[assetcc][CreateAsset] txId=${txId} mspId=${mspId} clientId=${clientId} assetId=${assetId}`);

        this.checkAuthority(ctx);

        const ownerId = clientId;

        if (!assetId || !docHash) {
            throw new Error('Invalid input');
        }

        const existing = await ctx.stub.getState(assetId);
        if (existing && existing.length > 0) {
            throw new Error('Asset already exists');
        }

        const txTimestamp = ctx.stub.getTxTimestamp();
        const seconds = txTimestamp.seconds.low;
        const timestamp = new Date(seconds * 1000).toISOString();

        const asset = {
            assetId,
            ownerId,
            docHash,
            metadata,
            createdAt: timestamp,
            updatedAt: timestamp
        };

        await ctx.stub.putState(assetId, Buffer.from(JSON.stringify(asset)));

        await ctx.stub.setEvent(
            'AssetCreated',
            Buffer.from(JSON.stringify({
                assetId,
                ownerId,
                docHash,
                metadata,
                createdAt: timestamp,
                updatedAt: timestamp,
                txId: ctx.stub.getTxID()
            }))
        );
    }

    async ReadAsset(ctx, assetId) {
        const { mspId, clientId, txId } = this.getInvokerDetails(ctx);
        console.log(`[assetcc][ReadAsset] txId=${txId} mspId=${mspId} clientId=${clientId} assetId=${assetId}`);

        const assetBytes = await ctx.stub.getState(assetId);

        if (!assetBytes || assetBytes.length === 0) {
            throw new Error('Asset not found');
        }

        return assetBytes.toString();
    }

    async TransferOwnership(ctx, assetId, newOwnerId) {
        const { mspId, clientId, txId } = this.getInvokerDetails(ctx);
        console.log(`[assetcc][TransferOwnership] txId=${txId} mspId=${mspId} clientId=${clientId} assetId=${assetId} newOwnerId=${newOwnerId}`);

        this.checkAuthority(ctx);

        const existingAsset = JSON.parse(assetBytes.toString());
        if (existingAsset.ownerId !== clientId) {
            throw new Error('Access denied: only current owner can transfer this asset');
        }

        const normalizedNewOwnerId = String(newOwnerId || '').trim();
        if (!normalizedNewOwnerId) {
            throw new Error('newOwnerId is required');
        }

        const assetBytes = await ctx.stub.getState(assetId);
        if (!assetBytes || assetBytes.length === 0) {
            throw new Error('Asset not found');
        }


        if (existingAsset.ownerId === normalizedNewOwnerId) {
            throw new Error('newOwnerId must be different from current ownerId');
        }

        const txTimestamp = ctx.stub.getTxTimestamp();
        const seconds = txTimestamp.seconds.low;
        const timestamp = new Date(seconds * 1000).toISOString();

        const updatedAsset = {
            assetId: existingAsset.assetId,
            ownerId: normalizedNewOwnerId,
            docHash: existingAsset.docHash,
            metadata: existingAsset.metadata,
            createdAt: existingAsset.createdAt,
            updatedAt: timestamp
        };

await ctx.stub.putState(assetId, Buffer.from(JSON.stringify(updatedAsset)));

        await ctx.stub.setEvent(
            'OwnershipTransferred',
            Buffer.from(JSON.stringify({
                assetId,
                previousOwnerId: existingAsset.ownerId,
                newOwnerId: normalizedNewOwnerId,
                updatedAt: timestamp,
                txId: ctx.stub.getTxID()
            })
        ));
    }
}

module.exports = AssetContract;