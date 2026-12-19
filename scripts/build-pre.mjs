/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';

const __dirname = import.meta.dirname;

const packageJsonPath = __dirname + '/../package.json'
const latestStableJsonPath = __dirname + '/tempura-release.json'

// tempura の開発版は次回リリース番号に `-dev` を付けて進める。
// 外部クライアント向けには、番号を機械的に戻すのではなく公開済みの stable 番号を公開する。
// MissRirica は取り込み時に `-dev-ririca.N` のように suffix を足すため、`-dev` の後ろに suffix が付いた形も開発版として扱う。
export function getPublicVersion(version, latestStableVersion) {
	const match = version.match(/^.+-tempura-\d+\.\d+\.\d+-dev(-.+)?$/);
	if (match == null) return version;
	if (latestStableVersion == null || !/^.+-tempura-\d+\.\d+\.\d+$/.test(latestStableVersion)) return version;
	return `${latestStableVersion}${match[1] ?? ''}`;
}

function readLatestStableVersion() {
	try {
		const json = fs.readFileSync(latestStableJsonPath, 'utf-8');
		const meta = JSON.parse(json);
		return typeof meta.version === 'string' ? meta.version : undefined;
	} catch {
		return undefined;
	}
}

function build() {
	try {
		const json = fs.readFileSync(packageJsonPath, 'utf-8')
		const meta = JSON.parse(json);
		fs.mkdirSync(__dirname + '/../built', { recursive: true });
		fs.writeFileSync(__dirname + '/../built/meta.json', JSON.stringify({
			version: getPublicVersion(meta.version, readLatestStableVersion()),
			packageVersion: meta.version,
		}), 'utf-8');
	} catch (e) {
		console.error(e)
	}
}

build();

if (process.argv.includes("--watch")) {
	fs.watch(packageJsonPath, (event, filename) => {
		console.log(`update ${filename} ...`)
		build()
	})
}
