<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker path="/settings/security" :label="i18n.ts.security" :keywords="['security']" icon="ti ti-lock" :inlining="['2fa']">
	<div class="_gaps_m">
		<MkFeatureBanner icon="/fluent-emoji/1f510.png" color="#ffbf00">
			<SearchText>{{ i18n.ts._settings.securityBanner }}</SearchText>
		</MkFeatureBanner>

		<SearchMarker :keywords="['password']">
			<FormSection first>
				<template #label><SearchLabel>{{ i18n.ts.password }}</SearchLabel></template>

				<SearchMarker>
					<MkButton primary @click="change()">
						<SearchLabel>{{ i18n.ts.changePassword }}</SearchLabel>
					</MkButton>
				</SearchMarker>
			</FormSection>
		</SearchMarker>

		<X2fa/>

		<SearchMarker :keywords="['signin', 'login', 'history', 'log']">
			<FormSection>
				<template #label><SearchLabel>{{ i18n.ts.signinHistory }}</SearchLabel></template>
				<MkPagination :paginator="paginator" withControl :forceDisableInfiniteScroll="true">
					<template #default="{items}">
						<div>
							<div v-for="item in items" :key="item.id" v-panel class="timnmucd">
								<header>
									<i v-if="item.success" class="ti ti-check icon succ"></i>
									<i v-else class="ti ti-circle-x icon fail"></i>
									<code class="ip _monospace">{{ item.ip }}</code>
									<span v-if="item.country" class="country" :title="i18n.ts._loginRisk.country">{{ item.country }}</span>
									<span v-if="item.challenge != null" class="challenge" :class="item.challenge" :title="i18n.ts._loginRisk.challengeStatus">{{ challengeLabel(item.challenge) }}</span>
									<MkTime :time="item.createdAt" class="time"/>
								</header>
							</div>
						</div>
					</template>
				</MkPagination>
			</FormSection>
		</SearchMarker>

		<SearchMarker v-if="footprintsAvailable" :keywords="['signin', 'login', 'suspicious', 'risk']">
			<FormSection>
				<template #label><SearchLabel>{{ i18n.ts._loginRisk.footprints }}</SearchLabel></template>
				<template #description>{{ i18n.ts._loginRisk.footprintsDescription }}</template>
				<MkPagination :paginator="footprintsPaginator" withControl :forceDisableInfiniteScroll="true">
					<template #default="{items}">
						<MkSigninRiskItem v-for="item in items" :key="item.id" :signin="item"/>
					</template>
				</MkPagination>
			</FormSection>
		</SearchMarker>

		<SearchMarker :keywords="['regenerate', 'refresh', 'reset', 'token']">
			<FormSection>
				<FormSlot>
					<MkButton danger @click="regenerateToken"><i class="ti ti-refresh"></i> <SearchLabel>{{ i18n.ts.regenerateLoginToken }}</SearchLabel></MkButton>
					<template #caption>{{ i18n.ts.regenerateLoginTokenDescription }}</template>
				</FormSlot>
				<FormSlot>
					<MkButton danger @click="regenerateTokenForce"><i class="ti ti-logout"></i> <SearchLabel>{{ i18n.ts.regenerateLoginTokenForce }}</SearchLabel></MkButton>
					<template #caption>{{ i18n.ts.regenerateLoginTokenForceDescription }}</template>
				</FormSlot>
			</FormSection>
		</SearchMarker>
	</div>
</SearchMarker>
</template>

<script lang="ts" setup>
import { computed, markRaw, ref } from 'vue';
import { host } from '@@/js/config.js';
import X2fa from './2fa.vue';
import type * as Misskey from 'misskey-js';
import FormSection from '@/components/form/section.vue';
import FormSlot from '@/components/form/slot.vue';
import MkButton from '@/components/MkButton.vue';
import MkPagination from '@/components/MkPagination.vue';
import MkSigninRiskItem from '@/components/MkSigninRiskItem.vue';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { removeAccount } from '@/accounts.js';
import { miLocalStorage } from '@/local-storage.js';
import { cloudBackup } from '@/preferences/utility.js';
import { store } from '@/store.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { definePage } from '@/page.js';
import MkFeatureBanner from '@/components/MkFeatureBanner.vue';
import { Paginator } from '@/utility/paginator.js';

const paginator = markRaw(new Paginator('i/signin-history', {
	limit: 5,
}));

// サーバーが本人にも見せる設定のときだけ表示する。見せない設定なら NOT_AVAILABLE が返る。
// それ以外のエラーは隠さず、一覧の側でエラーを表示させる
const LOGIN_RISK_FOOTPRINTS_NOT_AVAILABLE = 'c614de8d-5423-450b-9cea-e88da2a7e962';
const footprintsAvailable = ref(false);
const footprintsPaginator = markRaw(new Paginator('i/login-risk-footprints', {
	limit: 5,
}));
misskeyApi('i/login-risk-footprints', { limit: 1 }).then(() => {
	footprintsAvailable.value = true;
}, (err) => {
	footprintsAvailable.value = err?.id !== LOGIN_RISK_FOOTPRINTS_NOT_AVAILABLE;
});

function challengeLabel(challenge: NonNullable<Misskey.entities.Signin['challenge']>): string {
	switch (challenge) {
		case 'emailCode': return i18n.ts._loginRisk.challengeStatusEmailCode;
		case 'passed': return i18n.ts._loginRisk.challengeStatusPassed;
		case 'failed': return i18n.ts._loginRisk.challengeStatusFailed;
	}
}

async function change() {
	const { canceled: canceled2, result: newPassword } = await os.inputText({
		title: i18n.ts.newPassword,
		type: 'password',
		autocomplete: 'new-password',
	});
	if (canceled2 || newPassword == null) return;

	const { canceled: canceled3, result: newPassword2 } = await os.inputText({
		title: i18n.ts.newPasswordRetype,
		type: 'password',
		autocomplete: 'new-password',
	});
	if (canceled3 || newPassword2 == null) return;

	if (newPassword !== newPassword2) {
		os.alert({
			type: 'error',
			text: i18n.ts.retypedNotMatch,
		});
		return;
	}

	const { canceled: revokeCanceled, result: revokeChoice } = await os.select({
		title: i18n.ts.revokeTokensOnPasswordChange,
		text: i18n.ts.revokeTokensOnPasswordChangeDescription,
		items: [{
			value: 'logout', label: i18n.ts.logoutAll,
		}, {
			value: 'keep', label: i18n.ts.keepSessions,
		}],
		default: 'logout',
	});
	if (revokeCanceled) return;
	const revokeTokens = revokeChoice === 'logout';

	const auth = await os.authenticateDialog();
	if (auth.canceled) return;

	if (revokeTokens) {
		// パスワード変更でトークンが無効化されるため、先にバックアップを終わらせる
		await backupBeforeCredentialLoss();
	}

	try {
		await os.apiWithDialog('i/change-password', {
			currentPassword: auth.result.password,
			token: auth.result.token,
			newPassword,
			revokeTokens,
		});
	} catch {
		return;
	}

	if (revokeTokens) {
		await removeCurrentAccountAndReload();
	} else {
		await os.success();
	}
}

async function backupBeforeCredentialLoss() {
	if (store.s.enablePreferencesAutoCloudBackup) {
		const abortController = new AbortController();
		const timeoutId = window.setTimeout(() => abortController.abort(), 5000);
		try {
			await cloudBackup(abortController.signal);
		} catch {
			// nop
		} finally {
			window.clearTimeout(timeoutId);
		}
	}
}

async function removeCurrentAccountAndReload() {
	// 対象アカウントのログイン情報だけを削除し、
	// 他アカウントのトークン・端末設定・loginDeviceToken を保持したまま再ログインへ遷移する
	try {
		if ($i) {
			await removeAccount(host, $i.id);
		}
	} catch (err) {
		console.error(err);
	} finally {
		miLocalStorage.removeItem('account');
		unisonReload('/');
	}
}

async function regenerateToken() {
	const auth = await os.authenticateDialog();
	if (auth.canceled) return;

	const hideWaiting = os.waiting();

	// トークンが消えるので先にバックアップを終わらせる
	await backupBeforeCredentialLoss();

	try {
		await misskeyApi('i/regenerate-token', {
			password: auth.result.password,
			token: auth.result.token,
		});
	} catch (err) {
		hideWaiting();
		const message = typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string' && err.message.length > 0
			? err.message
			: i18n.ts.somethingHappened;
		await os.alert({
			type: 'error',
			text: message,
		});
		return;
	}

	await removeCurrentAccountAndReload();
}

async function regenerateTokenForce() {
	const confirm = await os.confirm({
		type: 'warning',
		text: i18n.ts.regenerateLoginTokenForceConfirm,
	});
	if (confirm.canceled) return;

	const auth = await os.authenticateDialog();
	if (auth.canceled) return;

	const hideWaiting = os.waiting();

	// トークンが消えるので先にバックアップを終わらせる
	await backupBeforeCredentialLoss();

	try {
		await misskeyApi('i/regenerate-token-force', {
			password: auth.result.password,
			token: auth.result.token,
		});
	} catch (err) {
		hideWaiting();
		const message = typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string' && err.message.length > 0
			? err.message
			: i18n.ts.somethingHappened;
		await os.alert({
			type: 'error',
			text: message,
		});
		return;
	}

	await removeCurrentAccountAndReload();
}

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.security,
	icon: 'ti ti-lock',
}));
</script>

<style lang="scss" scoped>
.timnmucd {
	padding: 12px;

	&:first-child {
		border-top-left-radius: 6px;
		border-top-right-radius: 6px;
	}

	&:last-child {
		border-bottom-left-radius: 6px;
		border-bottom-right-radius: 6px;
	}

	&:not(:last-child) {
		border-bottom: solid 0.5px var(--MI_THEME-divider);
	}

	> header {
		display: flex;
		align-items: center;

		> .icon {
			width: 1em;
			margin-right: 0.75em;

			&.succ {
				color: var(--MI_THEME-success);
			}

			&.fail {
				color: var(--MI_THEME-error);
			}
		}

		> .ip {
			flex: 1;
			min-width: 0;
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
			margin-right: 12px;
		}

		> .country {
			margin-right: 12px;
			opacity: 0.7;
		}

		> .challenge {
			margin-right: 12px;
			padding: 2px 6px;
			border-radius: 4px;
			font-size: 85%;
			white-space: nowrap;
			background: var(--MI_THEME-infoBg);
			color: var(--MI_THEME-infoFg);

			&.failed {
				background: var(--MI_THEME-infoWarnBg);
				color: var(--MI_THEME-infoWarnFg);
			}
		}

		> .time {
			margin-left: auto;
			opacity: 0.7;
		}
	}
}
</style>
