/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
	DEFAULT_KEY_DIR,
	encryptPrivateKey,
	getKeyFilePath,
	writeKeyFile,
} from './tempura-release-keyfile.mjs';
import { readPassphrase } from './tempura-release-prompt.mjs';

const FAMILIES = {
	'ml-dsa': { alg: 'ml-dsa-87', keyIdPrefix: 'mldsa87' },
	'slh-dsa': { alg: 'slh-dsa-sha2-256s', keyIdPrefix: 'slhdsa256' },
};
const ROLES = new Set(['main', 'backup']);

export function makeKeyId(family, role, generation) {
	const familyInfo = FAMILIES[family];
	if (familyInfo == null) throw new Error(`未対応の鍵系統です: ${family}`);
	if (!ROLES.has(role)) throw new Error(`未対応の役割です: ${role}`);
	if (!/^\d{4}$/.test(String(generation))) throw new Error(`世代は 4 桁の年で指定してください: ${generation}`);
	return `${familyInfo.keyIdPrefix}-${role}-${generation}`;
}

export function generateReleaseKey({ family, role, generation, passphrase, keyDir = DEFAULT_KEY_DIR }) {
	const familyInfo = FAMILIES[family];
	if (familyInfo == null) throw new Error(`未対応の鍵系統です: ${family}`);
	if (!ROLES.has(role)) throw new Error(`未対応の役割です: ${role}`);

	const keyId = makeKeyId(family, role, generation);
	const filePath = getKeyFilePath(keyId, keyDir);
	const pair = crypto.generateKeyPairSync(familyInfo.alg, {
		publicKeyEncoding: { type: 'spki', format: 'der' },
		privateKeyEncoding: { type: 'pkcs8', format: 'der' },
	});
	const keyFile = encryptPrivateKey({
		keyId,
		alg: familyInfo.alg,
		privateKeyDer: pair.privateKey,
		passphrase,
	});
	writeKeyFile(filePath, keyFile);

	const spkiSha256 = crypto.createHash('sha256').update(pair.publicKey).digest('hex');
	const publicKeySpkiBase64 = pair.publicKey.toString('base64');
	const publicKeyPem = crypto.createPublicKey({ key: pair.publicKey, format: 'der', type: 'spki' })
		.export({ type: 'spki', format: 'pem' });

	return {
		keyId,
		alg: familyInfo.alg,
		status: role === 'backup' ? 'backup' : 'active',
		spkiSha256,
		publicKeySpkiBase64,
		publicKeyPem,
		keyFilePath: filePath,
		registryEntry: {
			keyId,
			alg: familyInfo.alg,
			status: role === 'backup' ? 'backup' : 'active',
			spkiSha256,
			publicKeySpkiBase64,
		},
	};
}

export async function main(argv = process.argv.slice(2)) {
	const { values } = parseArgs({
		args: argv,
		options: {
			family: { type: 'string' },
			role: { type: 'string' },
			generation: { type: 'string', default: String(new Date().getUTCFullYear()) },
			'key-dir': { type: 'string' },
			'insecure-no-passphrase': { type: 'boolean', default: false },
		},
		allowPositionals: false,
	});

	if (values.family == null) throw new Error('--family=ml-dsa|slh-dsa を指定してください');
	if (values.role == null) throw new Error('--role=main|backup を指定してください');
	if (process.env.CI) throw new Error('CI では鍵を生成しません');

	const insecureNoPassphrase = values['insecure-no-passphrase'];
	const passphrase = insecureNoPassphrase ? null : await readPassphrase({ confirm: true, label: '新しい鍵のパスフレーズ' });
	if (insecureNoPassphrase) {
		console.warn('警告: --insecure-no-passphrase により秘密鍵は暗号化されません。ファイル権限 0600 を維持し、本番ではパスフレーズ付き鍵を使ってください。');
	}
	const result = generateReleaseKey({
		family: values.family,
		role: values.role,
		generation: values.generation,
		passphrase,
		keyDir: values['key-dir'] ?? DEFAULT_KEY_DIR,
	});

	console.log(`鍵を生成しました: ${result.keyId}`);
	console.log(`秘密鍵ファイル: ${result.keyFilePath}`);
	console.log('公開鍵 (SPKI PEM):');
	console.log(result.publicKeyPem.trim());
	console.log('TRUSTED_RELEASE_KEYS に追加するエントリ:');
	console.log(JSON.stringify(result.registryEntry, null, '\t'));
	console.log(`SPKI SHA-256: ${result.spkiSha256}`);
	console.log(insecureNoPassphrase
		? '秘密鍵は暗号化されていません。リポジトリにコミットしないでください。'
		: '秘密鍵とパスフレーズはリポジトリにコミットしないでください。');
}

if (process.argv[1] != null && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	});
}
