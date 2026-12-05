/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';

const __dirname = import.meta.dirname;

const packageJsonPath = __dirname + '/../package.json'

// tempura の開発版は次回リリース番号に `-dev` を付けて進める。
// 配布済みの stable と互換性判定させたい外部クライアント向けには、直前の stable 番号を公開する。
export function getPublicVersion(version) {
	const match = version.match(/^(.+-tempura-\d+\.\d+\.)(\d+)-dev$/);
	if (match == null) return version;

	const patch = Number(match[2]);
	if (!Number.isSafeInteger(patch) || patch <= 0) return version;
	return `${match[1]}${patch - 1}`;
}

function build() {
	try {
		const json = fs.readFileSync(packageJsonPath, 'utf-8')
		const meta = JSON.parse(json);
		fs.mkdirSync(__dirname + '/../built', { recursive: true });
		fs.writeFileSync(__dirname + '/../built/meta.json', JSON.stringify({ version: getPublicVersion(meta.version) }), 'utf-8');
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
