<!--
SPDX-FileCopyrightText: syuilo and other misskey contributors
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder :expanded="false" @click="getReason()">
	<template #icon><i class="ti ti-user-check"></i></template>
	<template #label>{{ i18n.ts.user }}: {{ user.username }}</template>

	<div class="_gaps_s" :class="$style.root">
		<div :class="$style.items">
			<div>
				<div :class="$style.label">{{ i18n.ts.createdAt }}</div>
				<div><MkTime :time="user.createdAt" mode="absolute"/></div>
			</div>
			<div v-if="info_loaded">
				<div v-if="email">
					<div :class="$style.label">{{ i18n.ts.emailAddress }}</div>
					<div>{{ email }}</div>
				</div>
				<div>
					<div :class="$style.label">{{ i18n.ts.registerReason }}</div>
					<div :class="$style.reason_box">{{ reason }}</div>
				</div>
				<div v-if="signupIpLog != null">
					<div :class="$style.label">{{ i18n.ts._signupIpRestriction.networkReasonLabel }}</div>
					<div :class="$style.reason_box">
						{{ signupIpLog.reasons.length > 0 ? signupIpReasonLabels(signupIpLog.reasons) : signupIpActionLabel(signupIpLog.decision) }}
						/ {{ i18n.ts._loginRisk.country }}: {{ signupIpLog.country ?? i18n.ts.unknown }}
						<template v-if="signupIpLog.asn != null"> / AS{{ signupIpLog.asn }}</template>
						/ {{ i18n.ts._signupIpRestriction.decision }}: {{ signupIpActionLabel(signupIpLog.decision) }}
					</div>
				</div>
			</div>
			<div v-else><MkLoading :inline="true"/></div>
		</div>
		<div :class="$style.buttons">
			<MkButton inline success @click="approveAccount()">{{ i18n.ts.approveAccount }}</MkButton>
			<MkButton inline danger @click="deleteAccount()">{{ i18n.ts.denyAccount }}</MkButton>
		</div>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import * as Misskey from 'misskey-js';
import MkFolder from '@/components/MkFolder.vue';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { signupIpActionLabel, signupIpReasonLabels } from '@/utility/signup-ip-reason.js';

const props = defineProps<{
	user: Misskey.entities.UserDetailed;
}>();

const reason = ref<string | null>('');
const email = ref('');
const info_loaded = ref(false);
const signupIpLogLoaded = ref(false);
const signupIpLog = ref<Misskey.Endpoints['admin/signup-ip-restriction/logs']['res'][number] | null>(null);

async function getReason() {
	const tasks: Promise<void>[] = [];
	if (!info_loaded.value) {
		tasks.push((async () => {
			try {
				const res = await misskeyApi('admin/show-user', { userId: props.user.id });
				info_loaded.value = true;
				reason.value = res.signupReason;
				email.value = res.email ?? '';
			} catch (err) {
				console.warn(err);
			}
		})());
	}
	if (!signupIpLogLoaded.value) {
		tasks.push((async () => {
			try {
				const logs = await misskeyApi('admin/signup-ip-restriction/logs', { userId: props.user.id, limit: 10 });
				signupIpLogLoaded.value = true;
				if (logs.length > 0) {
					signupIpLog.value = logs.find(log => log.decision === 'requireApproval') ?? logs[0];
				}
			} catch (err) {
				console.warn(err);
			}
		})());
	}
	await Promise.all(tasks);
}

const emits = defineEmits<{
	(event: 'deleted', value: string): void;
}>();

async function deleteAccount() {
	const typed = await os.inputText({
		text: i18n.ts.optionalReason,
		type: 'text',
		placeholder: i18n.ts.optionalReason,
	});
	if (typed.canceled) return;

	const reason = typed.result || '';

	const confirm = await os.inputText({
		text: i18n.tsx.typeToConfirm({ x: props.user.username }),
		type: 'text',
	});
	if (confirm.canceled) return;

	if (confirm.result === props.user.username) {
		await os.apiWithDialog('admin/decline-user', {
			userId: props.user.id,
			reason: reason,
		});
		emits('deleted', props.user.id);
	} else {
		os.alert({
			type: 'error',
			text: 'input not match',
		});
	}
}

async function approveAccount() {
	const confirm = await os.confirm({
		type: 'warning',
		title: i18n.ts.registerApproveConfirm,
		text: i18n.ts.registerApproveConfirmDescription,
	});
	if (confirm.canceled) return;
	await misskeyApi('admin/approve-user', { userId: props.user.id });
	emits('deleted', props.user.id);
}
</script>

<style lang="scss" module>
.root {
	text-align: left;
}

.items {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
	grid-gap: 12px;
}

.reason_box {
	white-space: pre-line;
	padding: 5px;
	border: solid 1px var(--MI_THEME-accentDarken);
	border-radius: 5px;
}

.label {
	font-size: 0.85em;
	padding: 8px 0 4px 0;
	user-select: none;
	opacity: 0.7;
}
.buttons {
	display: flex;
	gap: 8px;
}
</style>
