/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MIN_PASSPHRASE_LENGTH } from './tempura-release-keyfile.mjs';

export function assertInteractiveTerminal(input = process.stdin) {
	if (!input.isTTY || typeof input.setRawMode !== 'function') {
		throw new Error('この操作は対話端末（TTY）で実行してください。パスフレーズを引数や環境変数から受け取ることはできません。');
	}
}

export async function readHiddenLine(prompt, { input = process.stdin, output = process.stdout } = {}) {
	assertInteractiveTerminal(input);
	input.setEncoding('utf8');
	input.setRawMode(true);
	output.write(prompt);

	return await new Promise((resolve, reject) => {
		let value = '';
		let settled = false;

		const finish = (error, result) => {
			if (settled) return;
			settled = true;
			input.setRawMode(false);
			input.removeListener('data', onData);
			input.removeListener('end', onEnd);
			input.removeListener('error', onError);
			if (error != null) reject(error);
			else resolve(result);
		};

		const onData = (chunk) => {
			for (const char of String(chunk)) {
				if (char === '\u0003') {
					output.write('\n');
					finish(new Error('中断しました'));
					return;
				}
				if (char === '\r' || char === '\n') {
					output.write('\n');
					finish(null, value);
					return;
				}
				if (char === '\u007f' || char === '\b') {
					if (value.length > 0) {
						value = value.slice(0, -1);
						output.write('\b \b');
					}
					continue;
				}
				if (char < ' ') continue;
				value += char;
				output.write('*');
			}
		};

		const onEnd = () => finish(new Error('入力を読み取る前に端末が終了しました'));
		const onError = (error) => finish(error);

		input.on('data', onData);
		input.on('end', onEnd);
		input.on('error', onError);
	});
}

export async function readPassphrase({ confirm = false, input = process.stdin, output = process.stdout, label = 'パスフレーズ' } = {}) {
	const passphrase = await readHiddenLine(`${label}: `, { input, output });
	if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
		throw new Error(`パスフレーズは ${MIN_PASSPHRASE_LENGTH} 文字以上にしてください`);
	}
	if (confirm) {
		const again = await readHiddenLine(`${label}（確認）: `, { input, output });
		if (passphrase !== again) throw new Error('パスフレーズが一致しません');
	}
	return passphrase;
}
