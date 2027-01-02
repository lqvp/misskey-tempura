/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export const KEY_FILE_FORMAT = 'tempura-release-key-v1';
export const MIN_PASSPHRASE_LENGTH = 20;
export const DEFAULT_KEY_DIR = path.join(os.homedir(), '.config', 'misskey-tempura', 'release-keys');
export const SCRYPT_PARAMS = Object.freeze({ N: 131072, r: 8, p: 1 });
const SCRYPT_MAXMEM = 256 * 1024 * 1024;
const SALT_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function base64(bytes) {
	return Buffer.from(bytes).toString('base64');
}

function decodeBase64(value, label) {
	if (typeof value !== 'string' || value.length === 0) throw new Error(`${label} must be a non-empty base64 string`);
	const bytes = Buffer.from(value, 'base64');
	if (bytes.length === 0 || bytes.toString('base64') !== value) throw new Error(`${label} is not canonical base64`);
	return bytes;
}

function buildAad({ keyId, alg, kdfParams, salt, nonce }) {
	return Buffer.from(
		`${KEY_FILE_FORMAT}\n${keyId}\n${alg}\nscrypt\n${kdfParams.N},${kdfParams.r},${kdfParams.p}\n${salt}\n${nonce}`,
		'utf8',
	);
}

function deriveKey(passphrase, salt, params = SCRYPT_PARAMS) {
	if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
		throw new Error(`passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`);
	}
	return crypto.scryptSync(passphrase, salt, 32, {
		N: params.N,
		r: params.r,
		p: params.p,
		maxmem: SCRYPT_MAXMEM,
	});
}

export function assertPassphrase(passphrase) {
	if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
		throw new Error(`passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`);
	}
	return passphrase;
}

export function assertKeyId(keyId) {
	if (typeof keyId !== 'string' || !KEY_ID_PATTERN.test(keyId)) throw new Error(`invalid keyId: ${keyId}`);
	return keyId;
}

export function getKeyFilePath(keyId, keyDir = DEFAULT_KEY_DIR) {
	return path.join(keyDir, `${assertKeyId(keyId)}.json`);
}

export function encryptPrivateKey({ keyId, alg, privateKeyDer, passphrase, createdAt = new Date().toISOString() }) {
	assertKeyId(keyId);
	if (typeof alg !== 'string' || alg.length === 0) throw new Error('alg must be a non-empty string');
	if (!Buffer.isBuffer(privateKeyDer) || privateKeyDer.length === 0) throw new Error('privateKeyDer must be a non-empty Buffer');
	if (passphrase === null) {
		return {
			format: KEY_FILE_FORMAT,
			keyId,
			alg,
			kdf: 'none',
			kdfParams: null,
			cipher: 'none',
			nonce: null,
			ciphertext: base64(privateKeyDer),
			tag: null,
			createdAt,
		};
	}
	assertPassphrase(passphrase);

	const salt = crypto.randomBytes(SALT_BYTES);
	const nonce = crypto.randomBytes(NONCE_BYTES);
	const kdfParams = { ...SCRYPT_PARAMS, salt: base64(salt) };
	const key = deriveKey(passphrase, salt, SCRYPT_PARAMS);
	const aad = buildAad({ keyId, alg, kdfParams, salt: kdfParams.salt, nonce: base64(nonce) });
	const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
	cipher.setAAD(aad);
	const ciphertext = Buffer.concat([cipher.update(privateKeyDer), cipher.final()]);
	const tag = cipher.getAuthTag();

	return {
		format: KEY_FILE_FORMAT,
		keyId,
		alg,
		kdf: 'scrypt',
		kdfParams,
		cipher: 'aes-256-gcm',
		nonce: base64(nonce),
		ciphertext: base64(ciphertext),
		tag: base64(tag),
		createdAt,
	};
}

export function assertKeyFile(keyFile) {
	if (typeof keyFile !== 'object' || keyFile == null || Array.isArray(keyFile)) throw new Error('key file must be an object');
	if (keyFile.format !== KEY_FILE_FORMAT) throw new Error(`unsupported key file format: ${keyFile.format}`);
	assertKeyId(keyFile.keyId);
	if (typeof keyFile.alg !== 'string' || keyFile.alg.length === 0) throw new Error('key file alg is missing');
	if (keyFile.kdf === 'none') {
		if (keyFile.kdfParams !== null) throw new Error('unencrypted key file kdfParams must be null');
		if (keyFile.cipher !== 'none') throw new Error(`unsupported cipher: ${keyFile.cipher}`);
		if (keyFile.nonce !== null) throw new Error('unencrypted key file nonce must be null');
		if (keyFile.tag !== null) throw new Error('unencrypted key file tag must be null');
		decodeBase64(keyFile.ciphertext, 'ciphertext');
		if (typeof keyFile.createdAt !== 'string' || !Number.isFinite(Date.parse(keyFile.createdAt))) {
			throw new Error('key file createdAt is invalid');
		}
		return keyFile;
	}
	if (keyFile.kdf !== 'scrypt') throw new Error(`unsupported kdf: ${keyFile.kdf}`);
	if (typeof keyFile.kdfParams !== 'object' || keyFile.kdfParams == null) throw new Error('key file kdfParams is missing');
	const { N, r, p, salt } = keyFile.kdfParams;
	if (N !== SCRYPT_PARAMS.N || r !== SCRYPT_PARAMS.r || p !== SCRYPT_PARAMS.p) {
		throw new Error('key file scrypt parameters are not supported');
	}
	if (keyFile.cipher !== 'aes-256-gcm') throw new Error(`unsupported cipher: ${keyFile.cipher}`);
	const saltBytes = decodeBase64(salt, 'kdfParams.salt');
	if (saltBytes.length !== SALT_BYTES) throw new Error('key file salt length is invalid');
	const nonceBytes = decodeBase64(keyFile.nonce, 'nonce');
	if (nonceBytes.length !== NONCE_BYTES) throw new Error('key file nonce length is invalid');
	decodeBase64(keyFile.ciphertext, 'ciphertext');
	const tagBytes = decodeBase64(keyFile.tag, 'tag');
	if (tagBytes.length !== TAG_BYTES) throw new Error('key file tag length is invalid');
	if (typeof keyFile.createdAt !== 'string' || !Number.isFinite(Date.parse(keyFile.createdAt))) {
		throw new Error('key file createdAt is invalid');
	}
	return keyFile;
}

export function decryptPrivateKey(keyFile, passphrase) {
	assertKeyFile(keyFile);
	if (keyFile.kdf === 'none') {
		return decodeBase64(keyFile.ciphertext, 'ciphertext');
	}
	assertPassphrase(passphrase);
	const salt = decodeBase64(keyFile.kdfParams.salt, 'kdfParams.salt');
	const nonce = decodeBase64(keyFile.nonce, 'nonce');
	const tag = decodeBase64(keyFile.tag, 'tag');
	const ciphertext = decodeBase64(keyFile.ciphertext, 'ciphertext');
	const aad = buildAad({
		keyId: keyFile.keyId,
		alg: keyFile.alg,
		kdfParams: keyFile.kdfParams,
		salt: keyFile.kdfParams.salt,
		nonce: keyFile.nonce,
	});
	const key = deriveKey(passphrase, salt, SCRYPT_PARAMS);
	const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
	decipher.setAAD(aad);
	decipher.setAuthTag(tag);
	return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function readKeyFile(filePath) {
	const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
	return assertKeyFile(parsed);
}

export function writeKeyFile(filePath, keyFile) {
	assertKeyFile(keyFile);
	const directory = path.dirname(filePath);
	fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
	fs.chmodSync(directory, 0o700);
	if (fs.existsSync(filePath)) throw new Error(`key file already exists: ${filePath}`);
	const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
	try {
		fs.writeFileSync(temporaryPath, `${JSON.stringify(keyFile, null, '\t')}\n`, { mode: 0o600 });
		fs.chmodSync(temporaryPath, 0o600);
		fs.renameSync(temporaryPath, filePath);
		fs.chmodSync(filePath, 0o600);
	} catch (error) {
		try {
			fs.rmSync(temporaryPath, { force: true });
		} catch {
			// 一時ファイルの削除に失敗しても、元のエラーを優先する
		}
		throw error;
	}
}

export class EncryptedFileKeyProvider {
	constructor({ keyDir = DEFAULT_KEY_DIR, readPassphrase } = {}) {
		this.keyDir = keyDir;
		if (typeof readPassphrase !== 'function') throw new Error('readPassphrase is required');
		this.readPassphrase = readPassphrase;
	}

	async getPrivateKey(keyId) {
		const keyFile = readKeyFile(getKeyFilePath(keyId, this.keyDir));
		const passphrase = keyFile.kdf === 'none' ? null : await this.readPassphrase(keyId);
		const der = decryptPrivateKey(keyFile, passphrase);
		return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
	}
}
