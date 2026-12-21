/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type RealtimeModeStore = {
	s: { realtimeMode: boolean };
	set(key: 'realtimeMode', value: boolean): Promise<void>;
};

/**
 * realtimeMode を反転して保存し、保存の成否にかかわらずリロードする。
 * store.set は IndexedDB への書き込みを待つ Promise を返すため、完了を待たずに
 * reload すると保存前にページが破棄されて設定が戻る。
 */
export async function toggleRealtimeModeAndReload(store: RealtimeModeStore, reload: () => void): Promise<void> {
	const next = !store.s.realtimeMode;
	try {
		await store.set('realtimeMode', next);
	} catch (err) {
		console.error('Failed to persist realtimeMode', err);
	} finally {
		reload();
	}
}
