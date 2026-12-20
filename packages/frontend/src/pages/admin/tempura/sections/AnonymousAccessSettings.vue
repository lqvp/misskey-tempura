<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder>
	<template #icon><i class="ti ti-eye-off"></i></template>
	<template #label>{{ i18n.ts._serverSettings.anonymousVisitorAccess }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>

	<div class="_gaps_m">
		<div v-for="group in groups" :key="group.key" class="_gaps_s">
			<MkSelect :modelValue="groupState(group)" :items="groupStateItems" @update:modelValue="onGroupChange(group, $event)">
				<template #label>{{ group.label }}</template>
			</MkSelect>
			<div class="_gaps_s">
				<MkSwitch v-for="flag in group.flags" :key="flag.key" :modelValue="flagValues[flag.key]" @update:modelValue="onFlagChange(flag.key, $event)">
					<template #label>{{ flag.label }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>
					<template #caption>{{ flag.caption }}</template>
				</MkSwitch>
			</div>
		</div>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { reactive } from 'vue';
import * as Misskey from 'misskey-js';
import MkFolder from '@/components/MkFolder.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import * as os from '@/os.js';
import { fetchInstance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { anonymousAccessFlagDefs, anonymousAccessGroupKeys } from '../anonymous-access.js';
import type { AnonymousAccessFlagKey, AnonymousAccessGroupKey } from '../anonymous-access.js';

const props = defineProps<{ meta: Misskey.Endpoints['admin/meta']['res'] }>();

type FlagDef = { key: AnonymousAccessFlagKey; label: string; caption: string };

const S = i18n.ts._serverSettings;

const groupLabels: Record<AnonymousAccessGroupKey, string> = {
	stats: S.anonymousVisitorAccessStats,
	federation: S.anonymousVisitorAccessFederation,
	notes: S.anonymousVisitorAccessNotes,
	users: S.anonymousVisitorAccessUsers,
	userContents: S.anonymousVisitorAccessUserContents,
	discovery: S.anonymousVisitorAccessDiscovery,
};

const flagDefs = (Object.keys(anonymousAccessFlagDefs) as AnonymousAccessFlagKey[]).map((key) => ({
	key,
	group: anonymousAccessFlagDefs[key].group,
	label: S[key],
	caption: S[`${key}_description`],
}));

const groups = anonymousAccessGroupKeys.map((group) => ({
	key: group,
	label: groupLabels[group],
	flags: flagDefs.filter((flag) => flag.group === group),
}));

const initialFlagValues = Object.fromEntries(
	flagDefs.map(({ key }) => [key, props.meta[key] ?? false]),
) as Record<AnonymousAccessFlagKey, boolean>;
const flagValues = reactive(initialFlagValues);

type GroupState = 'allOn' | 'allOff' | 'custom';

const groupStateItems = [
	{ label: S.anonymousAccessGroupAllOn, value: 'allOn' as const },
	{ label: S.anonymousAccessGroupAllOff, value: 'allOff' as const },
	{ label: S.anonymousAccessGroupCustom, value: 'custom' as const },
];

function groupState(group: { flags: FlagDef[] }): GroupState {
	const values = group.flags.map(f => flagValues[f.key]);
	if (values.every(v => v)) return 'allOn';
	if (values.every(v => !v)) return 'allOff';
	return 'custom';
}

// 保存が確認できた最新の値。保存失敗時の復元は(表示上の楽観値ではなく)こちらを使う
const confirmedValues: Record<AnonymousAccessFlagKey, boolean> = { ...flagValues };

// フラグ毎の変更世代。保存失敗時のロールバックは、自分より後の変更が無い場合だけ行う
// (値の等しさでは世代を区別できない: 同じ値への連続変更があり得るため)
const flagRevisions: Partial<Record<AnonymousAccessFlagKey, number>> = {};

function bumpRevision(key: AnonymousAccessFlagKey): number {
	const rev = (flagRevisions[key] ?? 0) + 1;
	flagRevisions[key] = rev;
	return rev;
}

let saveQueue: Promise<void> = Promise.resolve();

async function save(partial: Partial<Record<AnonymousAccessFlagKey, boolean>>) {
	// admin/update-meta の要求を直列化し、後の要求が先に保存される競合を防ぐ。
	// 失敗しても後続の保存は続行できるようにする。
	const request = saveQueue.then(async () => {
		await os.apiWithDialog('admin/update-meta', partial);
		// ここまで来たら保存は成功している。後続の再取得の失敗で保存済みの値を
		// 巻き戻さないよう、確認値の更新と再取得は保存と分離する
		Object.assign(confirmedValues, partial);
		try {
			await fetchInstance(true);
		} catch {
			// 表示用インスタンス情報の再取得失敗は保存結果に影響しない
		}
	});
	saveQueue = request.catch(() => {});
	await request;
}

async function onFlagChange(key: AnonymousAccessFlagKey, value: boolean) {
	flagValues[key] = value;
	const rev = bumpRevision(key);
	try {
		await save({ [key]: value });
	} catch {
		// 保存失敗時は、さらに後の変更が入っていなければ保存確認済みの値に戻す
		if (flagRevisions[key] === rev) flagValues[key] = confirmedValues[key];
	}
}

async function onGroupChange(group: { flags: FlagDef[] }, state: GroupState) {
	// custom は表示上の状態なので、選択しても個別フラグは変更しない
	if (state === 'custom') return;
	const value = state === 'allOn';
	const partial: Partial<Record<AnonymousAccessFlagKey, boolean>> = {};
	const revs: Partial<Record<AnonymousAccessFlagKey, number>> = {};
	for (const flag of group.flags) {
		flagValues[flag.key] = value;
		partial[flag.key] = value;
		revs[flag.key] = bumpRevision(flag.key);
	}
	try {
		await save(partial);
	} catch {
		// 保存失敗時は、さらに後の変更が入っていないフラグだけ保存確認済みの値に戻す
		for (const flag of group.flags) {
			if (flagRevisions[flag.key] === revs[flag.key]) flagValues[flag.key] = confirmedValues[flag.key];
		}
	}
}
</script>
