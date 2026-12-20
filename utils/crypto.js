const crypto = require('crypto');
const env = require('../config/env');

function sha256Hex(input) {
    return crypto.createHash('sha256').update(input).digest('hex');
}

function randomTokenHex(bytes = 32) {
    return crypto.randomBytes(bytes).toString('hex');
}

function encryptSecret(plainText) {
    const key = crypto.createHash('sha256').update(env.twoFactorKey).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecret(payload) {
    if (!payload || !payload.includes(':')) return '';
    const [ivHex, tagHex, encHex] = payload.split(':');
    const key = crypto.createHash('sha256').update(env.twoFactorKey).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
}

module.exports = {
    sha256Hex,
    randomTokenHex,
    encryptSecret,
    decryptSecret,
};
