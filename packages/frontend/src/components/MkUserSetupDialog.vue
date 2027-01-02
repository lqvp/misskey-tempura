<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialog"
	:width="500"
	:height="550"
	data-testid="user-setup-dialog"
	@close="close(true)"
	@closed="emit('closed')"
>
	<template v-if="page === 1" #header><i class="ti ti-user-edit"></i> {{ i18n.ts._initialAccountSetting.profileSetting }}</template>
	<template v-else-if="page === 2" #header><i class="ti ti-lock"></i> {{ i18n.ts._initialAccountSetting.privacySetting }}</template>
	<template v-else-if="page === 3" #header><i class="ti ti-adjustments-star"></i> {{ i18n.ts._serverRecommendedPreferences.setupTitle }}</template>
	<template v-else-if="page === 4" #header><i class="ti ti-user-plus"></i> {{ i18n.ts.follow }}</template>
	<template v-else-if="page === 5" #header><i class="ti ti-bell-plus"></i> {{ i18n.ts.pushNotification }}</template>
	<template v-else-if="page === 6" #header>{{ i18n.ts.done }}</template>
	<template v-else #header>{{ i18n.ts.initialAccountSetting }}</template>

	<div style="overflow-x: clip;">
		<div :class="$style.progressBar">
			<div :class="$style.progressBarValue" :style="{ width: `${(page / 6) * 100}%` }"></div>
		</div>
		<Transition
			mode="out-in"
			:enterActiveClass="$style.transition_x_enterActive"
			:leaveActiveClass="$style.transition_x_leaveActive"
			:enterFromClass="$style.transition_x_enterFrom"
			:leaveToClass="$style.transition_x_leaveTo"
		>
			<template v-if="page === 0">
				<div :class="$style.centerPage">
					<MkAnimBg style="position: absolute; top: 0;" :scale="1.5"/>
					<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 28px;">
						<div class="_gaps" style="text-align: center;">
							<i class="ti ti-confetti" style="display: block; margin: auto; font-size: 3em; color: var(--MI_THEME-accent);"></i>
							<div style="font-size: 120%;">{{ i18n.ts._initialAccountSetting.accountCreated }}</div>
							<div>{{ i18n.ts._initialAccountSetting.letsStartAccountSetup }}</div>
							<MkButton primary rounded gradate style="margin: 16px auto 0 auto;" data-testid="user-setup-continue" :disabled="exitBusy" @click="nextPage()">{{ i18n.ts._initialAccountSetting.profileSetting }} <i class="ti ti-arrow-right"></i></MkButton>
							<MkButton style="margin: 0 auto;" transparent rounded :disabled="exitBusy" @click="later(true)">{{ i18n.ts.later }}</MkButton>
						</div>
					</div>
				</div>
			</template>
			<template v-else-if="page === 1">
				<div style="height: 100cqh; overflow: auto;">
					<div :class="$style.pageRoot">
						<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 28px;" :class="$style.pageMain">
							<XProfile
								:forceMonoIcon="forceMonoIcon"
								:draftColor="draftColor"
								:applyingMonoIcon="monoIconBusy || exitBusy"
								:autoApplyFailed="autoApplyFailed"
								@update:draftColor="onDraftColorUpdate"
								@userSelect="onUserSelect"
								@retryAuto="retryMonoIconAuto"
								@retryPolicy="retryPolicies"
								@textValidityChange="onColorTextValidityChange"
							/>
						</div>
						<div :class="$style.pageFooter">
							<div class="_buttonsCenter">
								<MkButton rounded data-testid="user-setup-back" :disabled="exitBusy" @click="prevPage()"><i class="ti ti-arrow-left"></i> {{ i18n.ts.goBack }}</MkButton>
								<MkButton primary rounded gradate data-testid="user-setup-continue" :disabled="exitBusy" @click="nextPage()">{{ i18n.ts.continue }} <i class="ti ti-arrow-right"></i></MkButton>
							</div>
						</div>
					</div>
				</div>
			</template>
			<template v-else-if="page === 2">
				<div style="height: 100cqh; overflow: auto;" data-testid="user-setup-privacy">
					<div :class="$style.pageRoot">
						<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 28px;" :class="$style.pageMain">
							<XPrivacy/>
						</div>
						<div :class="$style.pageFooter">
							<div class="_buttonsCenter">
								<MkButton rounded data-testid="user-setup-back" @click="prevPage()"><i class="ti ti-arrow-left"></i> {{ i18n.ts.goBack }}</MkButton>
								<MkButton primary rounded gradate data-testid="user-setup-continue" @click="nextPage()">{{ i18n.ts.continue }} <i class="ti ti-arrow-right"></i></MkButton>
							</div>
						</div>
					</div>
				</div>
			</template>
			<template v-else-if="page === 3">
				<div style="height: 100cqh; overflow: auto;" data-testid="user-setup-recommended-preferences">
					<div :class="$style.pageRoot">
						<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 28px;" :class="$style.pageMain">
							<div class="_gaps_m">
								<div>{{ i18n.ts._serverRecommendedPreferences.setupDescription }}</div>
								<MkServerRecommendedPreferences v-model="selectedRecommendedKeys" :entries="recommendedEntries"/>
								<div class="_buttonsCenter">
									<MkButton primary rounded :disabled="selectedRecommendedKeys.length === 0" @click="applySelectedRecommended">{{ i18n.ts._serverRecommendedPreferences.applySelected }}</MkButton>
								</div>
							</div>
						</div>
						<div :class="$style.pageFooter">
							<div class="_buttonsCenter">
								<MkButton rounded data-testid="user-setup-back" @click="prevPage()"><i class="ti ti-arrow-left"></i> {{ i18n.ts.goBack }}</MkButton>
								<MkButton primary rounded gradate data-testid="user-setup-continue" @click="nextPage()">{{ i18n.ts.continue }} <i class="ti ti-arrow-right"></i></MkButton>
							</div>
						</div>
					</div>
				</div>
			</template>
			<template v-else-if="page === 4">
				<div style="height: 100cqh; overflow: auto;" data-testid="user-setup-follow">
					<div :class="$style.pageRoot">
						<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 28px;" :class="$style.pageMain">
							<XFollow/>
						</div>
						<div :class="$style.pageFooter">
							<div class="_buttonsCenter">
								<MkButton rounded data-testid="user-setup-back" @click="prevPage()"><i class="ti ti-arrow-left"></i> {{ i18n.ts.goBack }}</MkButton>
								<MkButton primary rounded gradate style="" data-testid="user-setup-continue" @click="nextPage()">{{ i18n.ts.continue }} <i class="ti ti-arrow-right"></i></MkButton>
							</div>
						</div>
					</div>
				</div>
			</template>
			<template v-else-if="page === 5">
				<div :class="$style.centerPage" data-testid="user-setup-push-notification">
					<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 28px;">
						<div class="_gaps" style="text-align: center;">
							<i class="ti ti-bell-ringing-2" style="display: block; margin: auto; font-size: 3em; color: var(--MI_THEME-accent);"></i>
							<div style="font-size: 120%;">{{ i18n.ts.pushNotification }}</div>
							<div style="padding: 0 16px;">{{ i18n.tsx._initialAccountSetting.pushNotificationDescription({ name: instance.name ?? host }) }}</div>
							<MkPushNotificationAllowButton primary showOnlyToRegister style="margin: 0 auto;"/>
							<div class="_buttonsCenter" style="margin-top: 16px;">
								<MkButton rounded data-testid="user-setup-back" @click="prevPage()"><i class="ti ti-arrow-left"></i> {{ i18n.ts.goBack }}</MkButton>
								<MkButton primary rounded gradate data-testid="user-setup-continue" @click="nextPage()">{{ i18n.ts.continue }} <i class="ti ti-arrow-right"></i></MkButton>
							</div>
						</div>
					</div>
				</div>
			</template>
			<template v-else-if="page === 6">
				<div :class="$style.centerPage" data-testid="user-setup-done">
					<MkAnimBg style="position: absolute; top: 0;" :scale="1.5"/>
					<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 28px;">
						<div class="_gaps" style="text-align: center;">
							<i class="ti ti-check" style="display: block; margin: auto; font-size: 3em; color: var(--MI_THEME-accent);"></i>
							<div style="font-size: 120%;">{{ i18n.ts._initialAccountSetting.initialAccountSettingCompleted }}</div>
							<div>{{ i18n.tsx._initialAccountSetting.youCanContinueTutorial({ name: instance.name ?? host }) }}</div>
							<div class="_buttonsCenter" style="margin-top: 16px;">
								<MkButton rounded primary gradate data-testid="user-setup-tutorial" :disabled="exitBusy" @click="launchTutorial()">{{ i18n.ts._initialAccountSetting.startTutorial }} <i class="ti ti-arrow-right"></i></MkButton>
							</div>
							<div class="_buttonsCenter">
								<MkButton rounded data-testid="user-setup-back" :disabled="exitBusy" @click="prevPage()"><i class="ti ti-arrow-left"></i> {{ i18n.ts.goBack }}</MkButton>
								<MkButton rounded primary data-testid="user-setup-complete" :disabled="exitBusy" @click="setupComplete()">{{ i18n.ts.close }}</MkButton>
							</div>
						</div>
					</div>
				</div>
			</template>
		</Transition>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { onMounted, ref, useTemplateRef, watch, nextTick } from 'vue';
import type * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkButton from '@/components/MkButton.vue';
import XProfile from '@/components/MkUserSetupDialog.Profile.vue';
import XFollow from '@/components/MkUserSetupDialog.Follow.vue';
import XPrivacy from '@/components/MkUserSetupDialog.Privacy.vue';
import MkAnimBg from '@/components/MkAnimBg.vue';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import MkPushNotificationAllowButton from '@/components/MkPushNotificationAllowButton.vue';
import MkServerRecommendedPreferences from '@/components/MkServerRecommendedPreferences.vue';
import { store } from '@/store.js';
import {
	applyServerRecommendedPreferences,
	getDifferingServerRecommendedPreferences,
	dismissServerRecommendedPreferences,
	getServerRecommendedPreferences,
	getServerRecommendedPreferencesHash,
} from '@/utility/server-recommended-preferences.js';
import { updateCurrentAccount } from '@/accounts.js';
import { misskeyApi, MisskeyApiError } from '@/utility/misskey-api.js';
import { buildMonoIconExitRequest, needsMonoIconApply } from '@/utility/mono-icon-apply.js';
import * as os from '@/os.js';

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');

const forceMonoIcon = ref<boolean | null>(null);
const draftColor = ref<string | null>(null);
const userSelected = ref(false);
const colorTextValid = ref(true);
const monoIconBusy = ref(false);
const exitBusy = ref(false);
const autoApplyFailed = ref(false);

const page = ref(store.s.accountSetupWizard);
const recommendedEntries = getServerRecommendedPreferences();
const selectedRecommendedKeys = ref<string[]>(getDifferingServerRecommendedPreferences(recommendedEntries).map(x => x.key));

async function nextPage() {
	if (page.value === 1 && !(await ensureMonoIconAtExit())) return;
	page.value += page.value === 2 && recommendedEntries.length === 0 ? 2 : 1;
}

function prevPage() {
	page.value -= page.value === 4 && recommendedEntries.length === 0 ? 2 : 1;
}

watch(page, () => {
	// ピッカー非表示時の入力妥当性状態のリセット
	if (page.value !== 1) colorTextValid.value = true;
	store.set('accountSetupWizard', page.value);
});

async function close(skip: boolean) {
	if (skip) {
		const { canceled } = await os.confirm({
			type: 'warning',
			text: i18n.ts._initialAccountSetting.skipAreYouSure,
		});
		if (canceled) return;
	}

	if (!(await ensureMonoIconAtExit())) return;

	dialog.value?.close();
	store.set('accountSetupWizard', -1);
}

function applySelectedRecommended() {
	applyServerRecommendedPreferences(recommendedEntries.filter(x => selectedRecommendedKeys.value.includes(x.key)));
	dismissServerRecommendedPreferences(getServerRecommendedPreferencesHash());
	os.toast(i18n.ts._serverRecommendedPreferences.applied);
}

async function setupComplete(): Promise<boolean> {
	if (!(await ensureMonoIconAtExit())) return false;

	dismissServerRecommendedPreferences(getServerRecommendedPreferencesHash());
	store.set('accountSetupWizard', -1);
	dialog.value?.close();
	return true;
}

async function launchTutorial() {
	if (!(await setupComplete())) return;

	await nextTick();
	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkTutorialDialog.vue').then(x => x.default), {
		initialPage: 0,
	}, {
		closed: () => dispose(),
	});
}

async function later(later: boolean) {
	if (later) {
		const { canceled } = await os.confirm({
			type: 'warning',
			text: i18n.ts._initialAccountSetting.laterAreYouSure,
		});
		if (canceled) return;
	}

	if (!(await ensureMonoIconAtExit())) return;

	dialog.value?.close();
	store.set('accountSetupWizard', 0);
}

function onDraftColorUpdate(value: string): void {
	draftColor.value = value;
}

function onUserSelect(value: string): void {
	draftColor.value = value;
	userSelected.value = true;
}

function onColorTextValidityChange(valid: boolean): void {
	colorTextValid.value = valid;
}

async function applyMonoIconAuto(): Promise<boolean> {
	if (monoIconBusy.value) return false;

	monoIconBusy.value = true;
	try {
		const res = await misskeyApi('i/apply-mono-icon', { onlyIfUnset: true });
		if (res.avatarId != null) {
			updateCurrentAccount({
				avatarId: res.avatarId,
				avatarUrl: res.avatarUrl,
				avatarBlurhash: res.avatarBlurhash,
			});
		}
		autoApplyFailed.value = false;
		return true;
	} catch {
		autoApplyFailed.value = true;
		return false;
	} finally {
		monoIconBusy.value = false;
	}
}

async function retryMonoIconAuto(): Promise<void> {
	if (monoIconBusy.value) return;

	if (await applyMonoIconAuto()) return;

	await os.alert({
		type: 'error',
		text: i18n.ts._monoIcon.applyError,
	});
}

async function retryPolicies(): Promise<void> {
	if (exitBusy.value) return;

	exitBusy.value = true;
	try {
		await fetchAndApplyPolicies();
	} catch {
		await os.alert({
			type: 'error',
			text: i18n.ts._monoIcon.applyError,
		});
	} finally {
		exitBusy.value = false;
	}
}

async function closeWithoutMonoIcon(): Promise<void> {
	const { canceled } = await os.confirm({
		type: 'warning',
		text: i18n.ts._monoIcon.noFreeSpaceConfirm,
		okText: i18n.ts.close,
		cancelText: i18n.ts.cancel,
	});
	if (canceled) return;

	// 未完了のまま閉じる際の再開用ページ値の保存
	store.set('accountSetupWizard', 0);
	dialog.value?.close();
}

function applyFetchedPolicies(policies: Misskey.entities.MeDetailed['policies']): void {
	updateCurrentAccount({ policies });
	forceMonoIcon.value = policies.forceMonoIcon === true;
}

async function fetchAndApplyPolicies(): Promise<boolean> {
	const me = await misskeyApi('i', {});
	applyFetchedPolicies(me.policies);
	return me.policies.forceMonoIcon === true;
}

async function ensureMonoIconAtExit(): Promise<boolean> {
	if (exitBusy.value) return false;

	exitBusy.value = true;
	// 初回ポリシー取得失敗によるピッカー未表示の判定
	const policyUnconfirmed = forceMonoIcon.value === null;
	try {
		const me = await misskeyApi('i', {});
		applyFetchedPolicies(me.policies);

		if (me.policies.forceMonoIcon !== true) return true;

		// 色選択機会なしのため未適用でピッカー表示
		if (policyUnconfirmed) {
			page.value = 1;
			return false;
		}

		// 不正なカラーコード文字列の残留時の出口中断
		if (!colorTextValid.value) {
			await os.alert({
				type: 'error',
				text: i18n.ts._monoIcon.applyError,
			});
			return false;
		}

		const request = buildMonoIconExitRequest(userSelected.value, draftColor.value);
		if (!needsMonoIconApply(request, me.avatarId)) {
			return true;
		}

		try {
			const res = await misskeyApi('i/apply-mono-icon', request);
			if (res.avatarId == null) {
				autoApplyFailed.value = true;
				await os.alert({
					type: 'error',
					text: i18n.ts._monoIcon.applyError,
				});
				return false;
			}

			updateCurrentAccount({
				avatarId: res.avatarId,
				avatarUrl: res.avatarUrl,
				avatarBlurhash: res.avatarBlurhash,
			});
			autoApplyFailed.value = false;
			// 適用済みの色選択を次の出口で再適用しない
			userSelected.value = false;
			return true;
		} catch (err) {
			if (err instanceof MisskeyApiError && err.code === 'RESTRICTED_BY_ROLE') {
				const forced = await fetchAndApplyPolicies().catch(() => null);
				if (forced === false) return true;
				if (forced === true) {
					// 強制対象化に伴う色選択の表示
					page.value = 1;
					return false;
				}
			}

			if (err instanceof MisskeyApiError && err.code === 'NO_FREE_SPACE') {
				await closeWithoutMonoIcon();
				return false;
			}

			if (err instanceof MisskeyApiError && err.code === 'RATE_LIMIT_EXCEEDED') {
				// 一時的な制限で出口が塞がらないよう、未完了として閉じて次回起動時に再開する
				await os.alert({
					type: 'warning',
					title: i18n.ts.cannotPerformTemporary,
					text: i18n.ts.cannotPerformTemporaryDescription,
				});
				store.set('accountSetupWizard', 0);
				dialog.value?.close();
				return false;
			}

			autoApplyFailed.value = true;
			await os.alert({
				type: 'error',
				text: i18n.ts._monoIcon.applyError,
			});
			return false;
		}
	} catch {
		await os.alert({
			type: 'error',
			text: i18n.ts._monoIcon.applyError,
		});
		return false;
	} finally {
		exitBusy.value = false;
	}
}

onMounted(async () => {
	await fetchAndApplyPolicies().catch(() => null);
});
</script>

<style lang="scss" module>
.transition_x_enterActive,
.transition_x_leaveActive {
	transition: opacity 0.3s cubic-bezier(0,0,.35,1), transform 0.3s cubic-bezier(0,0,.35,1);
}
.transition_x_enterFrom {
	opacity: 0;
	transform: translateX(50px);
}
.transition_x_leaveTo {
	opacity: 0;
	transform: translateX(-50px);
}

.progressBar {
	position: absolute;
	top: 0;
	left: 0;
	z-index: 10;
	width: 100%;
	height: 4px;
}

.progressBarValue {
	height: 100%;
	background: linear-gradient(90deg, var(--MI_THEME-buttonGradateA), var(--MI_THEME-buttonGradateB));
	transition: all 0.5s cubic-bezier(0,.5,.5,1);
}

.centerPage {
	display: flex;
	justify-content: center;
	align-items: center;
	height: 100cqh;
	padding-bottom: 30px;
	box-sizing: border-box;
}

.pageRoot {
	display: flex;
	flex-direction: column;
	min-height: 100%;
}

.pageMain {
	flex-grow: 1;
	padding-bottom: 72px;
}

.pageFooter {
	position: sticky;
	z-index: 10;
	bottom: 0;
	left: 0;
	flex-shrink: 0;
	padding: 12px;
	border-top: solid 0.5px var(--MI_THEME-divider);
	-webkit-backdrop-filter: blur(15px);
	backdrop-filter: blur(15px);
}
</style>
