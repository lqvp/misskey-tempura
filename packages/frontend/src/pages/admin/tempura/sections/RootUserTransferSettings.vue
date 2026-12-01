<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder v-if="isRootUser">
	<template #icon><i class="ti ti-crown"></i></template>
	<template #label>{{ i18n.ts._serverSettings.rootUserTransfer }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>

	<div class="_gaps">
		<MkInfo warn>{{ i18n.ts._serverSettings.rootUserTransferDescription }}</MkInfo>

		<div class="_gaps_s">
			<div :class="$style.rootUserLabel">{{ i18n.ts._serverSettings.currentRootUser }}</div>
			<MkUserCardMini v-if="rootUser" :user="rootUser" :withChart="false"/>
		</div>

		<MkButton danger :wait="transferringRoot" @click="transferRoot">
			<i class="ti ti-crown"></i> {{ i18n.ts._serverSettings.transferRootUser }}
		</MkButton>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkUserCardMini from '@/components/MkUserCardMini.vue';
import * as os from '@/os.js';
import { ensureSignin } from '@/i.js';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const props = defineProps<{ meta: Misskey.Endpoints['admin/meta']['res'] }>();

const $i = ensureSignin();
const rootUserId = ref(props.meta.rootUserId);
const rootUser = ref<Misskey.entities.UserDetailed | null>(null);
const transferringRoot = ref(false);
const isRootUser = computed(() => rootUserId.value === $i.id);

async function fetchRootUser() {
	if (rootUserId.value == null) return;
	rootUser.value = await misskeyApi('users/show', { userId: rootUserId.value }).catch(() => null);
}

onMounted(fetchRootUser);

async function transferRoot() {
	if (transferringRoot.value) return;

	const targetInput = await os.inputText({
		title: i18n.ts._serverSettings.transferRootUser,
		text: i18n.ts._serverSettings.transferRootUserTargetPrompt,
		minLength: 1,
	});
	if (targetInput.canceled || targetInput.result == null) return;

	const username = targetInput.result.trim().replace(/^@/, '');
	if (username === '') return;

	const user = await misskeyApi('users/show', { username }).catch(() => null);
	if (user == null) {
		await os.alert({
			type: 'error',
			text: i18n.ts.noSuchUser,
		});
		return;
	}

	if (user.id === $i.id) {
		await os.alert({
			type: 'error',
			text: i18n.ts._serverSettings.transferRootUserCannotTransferToSelf,
		});
		return;
	}

	const { canceled } = await os.confirm({
		type: 'warning',
		title: i18n.ts._serverSettings.transferRootUserConfirmTitle,
		text: i18n.tsx._serverSettings.transferRootUserConfirmText({ username: user.username }),
		okText: i18n.ts._serverSettings.transferRootUser,
	});
	if (canceled) return;

	const typed = await os.inputText({
		text: i18n.tsx.typeToConfirm({ x: user.username }),
	});
	if (typed.canceled) return;

	if (typed.result !== user.username) {
		await os.alert({
			type: 'error',
			text: i18n.ts.retypedNotMatch,
		});
		return;
	}

	const auth = await os.authenticateDialog();
	if (auth.canceled) return;

	transferringRoot.value = true;
	try {
		const res = await os.apiWithDialog('admin/transfer-root', {
			userId: user.id,
			password: auth.result.password,
			token: auth.result.token,
		}, undefined, {
			'c081cd40-eac2-464a-8d7d-97fde2a1d5d9': {
				text: i18n.ts.authenticationFailed,
			},
			'c88634d4-8781-445c-a4c7-dd5ddfc6bc27': {
				text: i18n.ts.incorrectPassword,
			},
		});
		rootUserId.value = res.rootUserId;
		await fetchRootUser();

		await os.alert({
			type: 'success',
			title: i18n.ts._serverSettings.transferRootUserCompletedTitle,
			text: i18n.ts._serverSettings.transferRootUserCompletedText,
		});
		window.location.href = '/';
	} finally {
		transferringRoot.value = false;
	}
}
</script>

<style lang="scss" module>
.rootUserLabel {
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}
</style>
