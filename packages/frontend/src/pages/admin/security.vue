<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader :actions="headerActions" :tabs="headerTabs">
	<div class="_spacer" style="--MI_SPACER-w: 700px; --MI_SPACER-min: 16px; --MI_SPACER-max: 32px;">
		<SearchMarker path="/admin/security" :label="i18n.ts.security" :keywords="['security']" icon="ti ti-lock" :inlining="['botProtection']">
			<div class="_gaps_m">
				<XBotProtection/>

				<SearchMarker v-slot="slotProps" :keywords="['sensitive', 'media', 'detection']">
					<MkFolder :defaultOpen="slotProps.isParentOfTarget">
						<template #icon><SearchIcon><i class="ti ti-eye-off"></i></SearchIcon></template>
						<template #label><SearchLabel>{{ i18n.ts.sensitiveMediaDetection }}</SearchLabel></template>
						<template v-if="sensitiveMediaDetectionForm.savedState.sensitiveMediaDetection === 'all'" #suffix>{{ i18n.ts.all }}</template>
						<template v-else-if="sensitiveMediaDetectionForm.savedState.sensitiveMediaDetection === 'local'" #suffix>{{ i18n.ts.localOnly }}</template>
						<template v-else-if="sensitiveMediaDetectionForm.savedState.sensitiveMediaDetection === 'remote'" #suffix>{{ i18n.ts.remoteOnly }}</template>
						<template v-else #suffix>{{ i18n.ts.none }}</template>
						<template v-if="sensitiveMediaDetectionForm.modified.value" #footer>
							<MkFormFooter :form="sensitiveMediaDetectionForm"/>
						</template>

						<div class="_gaps_m">
							<div><SearchText>{{ i18n.ts._sensitiveMediaDetection.description }}</SearchText></div>

							<MkInfo warn><SearchText>{{ i18n.ts._sensitiveMediaDetection.externalServiceInfo }}</SearchText></MkInfo>

							<MkRadios
								v-model="sensitiveMediaDetectionForm.state.sensitiveMediaDetection"
								:options="[
									{ value: 'none', label: i18n.ts.none },
									{ value: 'all', label: i18n.ts.all },
									{ value: 'local', label: i18n.ts.localOnly },
									{ value: 'remote', label: i18n.ts.remoteOnly },
								]"
							>
							</MkRadios>

							<SearchMarker :keywords="['api', 'url', 'endpoint', 'sensitive']">
								<MkInput v-model="sensitiveMediaDetectionForm.state.sensitiveMediaDetectionApiUrl" type="url">
									<template #label><SearchLabel>{{ i18n.ts._sensitiveMediaDetection.apiUrl }}</SearchLabel></template>
									<template #caption><SearchText>{{ i18n.ts._sensitiveMediaDetection.apiUrlDescription }}</SearchText></template>
								</MkInput>
							</SearchMarker>

							<SearchMarker :keywords="['api', 'key', 'token', 'sensitive']">
								<MkInput v-model="sensitiveMediaDetectionForm.state.sensitiveMediaDetectionApiKey" type="password" autocomplete="new-password">
									<template #prefix><i class="ti ti-key"></i></template>
									<template #label><SearchLabel>{{ i18n.ts._sensitiveMediaDetection.apiKey }}</SearchLabel></template>
									<template #caption><SearchText>{{ i18n.ts._sensitiveMediaDetection.apiKeyDescription }}</SearchText></template>
								</MkInput>
							</SearchMarker>

							<SearchMarker :keywords="['timeout', 'sensitive']">
								<MkInput v-model="sensitiveMediaDetectionForm.state.sensitiveMediaDetectionTimeout" type="number" :min="1">
									<template #label><SearchLabel>{{ i18n.ts._sensitiveMediaDetection.timeout }}</SearchLabel></template>
									<template #caption><SearchText>{{ i18n.ts._sensitiveMediaDetection.timeoutDescription }}</SearchText></template>
								</MkInput>
							</SearchMarker>

							<SearchMarker :keywords="['max', 'images', 'chunk', 'sensitive']">
								<MkInput v-model="sensitiveMediaDetectionForm.state.sensitiveMediaDetectionMaxImagesPerRequest" type="number" :min="1">
									<template #label><SearchLabel>{{ i18n.ts._sensitiveMediaDetection.maxImagesPerRequest }}</SearchLabel></template>
									<template #caption><SearchText>{{ i18n.ts._sensitiveMediaDetection.maxImagesPerRequestDescription }}</SearchText></template>
								</MkInput>
							</SearchMarker>

							<SearchMarker :keywords="['sensitivity']">
								<MkRange v-model="sensitiveMediaDetectionForm.state.sensitiveMediaDetectionSensitivity" :min="0" :max="4" :step="1" :textConverter="(v) => `${v + 1}`">
									<template #label><SearchLabel>{{ i18n.ts._sensitiveMediaDetection.sensitivity }}</SearchLabel></template>
									<template #caption><SearchText>{{ i18n.ts._sensitiveMediaDetection.sensitivityDescription }}</SearchText></template>
								</MkRange>
							</SearchMarker>

							<SearchMarker :keywords="['video', 'analyze']">
								<MkSwitch v-model="sensitiveMediaDetectionForm.state.enableSensitiveMediaDetectionForVideos">
									<template #label><SearchLabel>{{ i18n.ts._sensitiveMediaDetection.analyzeVideos }}</SearchLabel><span class="_beta">{{ i18n.ts.beta }}</span></template>
									<template #caption><SearchText>{{ i18n.ts._sensitiveMediaDetection.analyzeVideosDescription }}</SearchText></template>
								</MkSwitch>
							</SearchMarker>

							<SearchMarker :keywords="['flag', 'automatically']">
								<MkSwitch v-model="sensitiveMediaDetectionForm.state.setSensitiveFlagAutomatically">
									<template #label><SearchLabel>{{ i18n.ts._sensitiveMediaDetection.setSensitiveFlagAutomatically }}</SearchLabel> ({{ i18n.ts.notRecommended }})</template>
									<template #caption><SearchText>{{ i18n.ts._sensitiveMediaDetection.setSensitiveFlagAutomaticallyDescription }}</SearchText></template>
								</MkSwitch>
							</SearchMarker>

							<!-- 現状 false positive が多すぎて実用に耐えない
					<MkSwitch v-model="disallowUploadWhenPredictedAsPorn">
						<template #label>{{ i18n.ts._sensitiveMediaDetection.disallowUploadWhenPredictedAsPorn }}</template>
					</MkSwitch>
					-->
						</div>
					</MkFolder>
				</SearchMarker>

				<SearchMarker v-slot="slotProps" :keywords="['email', 'validation']">
					<MkFolder :defaultOpen="slotProps.isParentOfTarget">
						<template #label><SearchLabel>Active Email Validation</SearchLabel></template>
						<template v-if="emailValidationForm.savedState.enableActiveEmailValidation" #suffix>Enabled</template>
						<template v-else #suffix>Disabled</template>
						<template v-if="emailValidationForm.modified.value" #footer>
							<MkFormFooter :form="emailValidationForm"/>
						</template>

						<div class="_gaps_m">
							<div><SearchText>{{ i18n.ts.activeEmailValidationDescription }}</SearchText></div>

							<SearchMarker>
								<MkSwitch v-model="emailValidationForm.state.enableActiveEmailValidation">
									<template #label><SearchLabel>Enable</SearchLabel></template>
								</MkSwitch>
							</SearchMarker>

							<SearchMarker>
								<MkSwitch v-model="emailValidationForm.state.enableVerifymailApi">
									<template #label><SearchLabel>Use Verifymail.io API</SearchLabel></template>
								</MkSwitch>
							</SearchMarker>

							<SearchMarker>
								<MkInput v-model="emailValidationForm.state.verifymailAuthKey">
									<template #prefix><i class="ti ti-key"></i></template>
									<template #label><SearchLabel>Verifymail.io API Auth Key</SearchLabel></template>
								</MkInput>
							</SearchMarker>

							<SearchMarker>
								<MkSwitch v-model="emailValidationForm.state.enableTruemailApi">
									<template #label><SearchLabel>Use TrueMail API</SearchLabel></template>
								</MkSwitch>
							</SearchMarker>

							<SearchMarker>
								<MkInput v-model="emailValidationForm.state.truemailInstance">
									<template #prefix><i class="ti ti-key"></i></template>
									<template #label><SearchLabel>TrueMail API Instance</SearchLabel></template>
								</MkInput>
							</SearchMarker>

							<SearchMarker>
								<MkInput v-model="emailValidationForm.state.truemailAuthKey">
									<template #prefix><i class="ti ti-key"></i></template>
									<template #label><SearchLabel>TrueMail API Auth Key</SearchLabel></template>
								</MkInput>
							</SearchMarker>

							<FormSection>
								<template #label>{{ i18n.ts._emailValidation.policyTitle }}</template>
								<div class="_gaps_m">
									<div style="font-size: 0.9em; opacity: 0.8;">{{ i18n.ts._emailValidation.policyDescription }}</div>
									<MkSelect v-for="select in emailValidationActionSelects" :key="select.key" v-model="emailValidationForm.state[select.key]" :items="emailValidationActionItems">
										<template #label>{{ select.label }}</template>
										<template #caption>{{ select.caption }}</template>
									</MkSelect>
								</div>
							</FormSection>

							<FormSection>
								<template #label>{{ i18n.ts._emailValidation.advancedTitle }}</template>
								<div class="_gaps_m">
									<MkSwitch v-model="emailValidationForm.state.emailValidationAllowImplicitMx">
										<template #label>{{ i18n.ts._emailValidation.allowImplicitMx }}</template>
									</MkSwitch>
									<MkSwitch v-model="emailValidationForm.state.emailValidationRequireSpfOrDmarc">
										<template #label>{{ i18n.ts._emailValidation.requireSpfOrDmarc }}</template>
									</MkSwitch>
									<MkSwitch v-model="emailValidationForm.state.emailValidationEnableSmtpProbe">
										<template #label>{{ i18n.ts._emailValidation.enableSmtpProbe }}</template>
										<template #caption>{{ i18n.ts._emailValidation.enableSmtpProbeDescription }}</template>
									</MkSwitch>
									<MkTextarea v-model="emailValidationForm.state.emailValidationAllowlistDomains" rows="3">
										<template #label>{{ i18n.ts._emailValidation.allowlistDomains }}</template>
										<template #caption>{{ i18n.ts._emailValidation.allowlistDomainsDescription }}</template>
									</MkTextarea>
								</div>
							</FormSection>

							<MkFolder>
								<template #icon><i class="ti ti-test-pipe"></i></template>
								<template #label>{{ i18n.ts._emailValidation.dryRunTitle }}</template>

								<div class="_gaps_m">
									<div style="font-size: 0.9em; opacity: 0.8;">{{ i18n.ts._emailValidation.dryRunDescription }}</div>
									<MkInfo v-if="!emailValidationForm.savedState.enableActiveEmailValidation" warn>{{ i18n.ts._emailValidation.validationDisabledNote }}</MkInfo>
									<MkInput v-model="emailValidationTestAddress" type="email" placeholder="user@example.jp">
										<template #label>{{ i18n.ts._emailValidation.emailAddress }}</template>
									</MkInput>
									<MkButton primary inline :disabled="emailValidationTestLoading || emailValidationTestAddress.trim() === ''" @click="runEmailValidationTest">{{ i18n.ts._emailValidation.runTest }}</MkButton>
									<MkInfo v-if="emailValidationTestError != null" warn>{{ i18n.ts.somethingHappened }}: {{ emailValidationTestError }}</MkInfo>

									<div v-if="emailValidationTestResult != null" class="_gaps_s">
										<MkKeyValue oneline>
											<template #key>{{ i18n.ts._signupIpRestriction.decision }}</template>
											<template #value>{{ signupIpActionLabel(emailValidationTestResult.decision) }}</template>
										</MkKeyValue>
										<MkKeyValue oneline>
											<template #key>{{ i18n.ts._emailValidation.source }}</template>
											<template #value>{{ emailValidationTestResult.source }}</template>
										</MkKeyValue>
										<MkKeyValue v-if="emailValidationTestResult.reason != null" oneline>
											<template #key>{{ i18n.ts._emailValidation.failureReason }}</template>
											<template #value>{{ emailValidationTestResult.reason }}</template>
										</MkKeyValue>
										<MkKeyValue v-if="emailValidationTestResult.detail != null" oneline>
											<template #key>{{ i18n.ts._emailValidation.detail }}</template>
											<template #value>{{ emailValidationTestResult.detail }}</template>
										</MkKeyValue>
										<MkKeyValue oneline>
											<template #key>{{ i18n.ts._emailValidation.detectedChecks }}</template>
											<template #value>{{ emailValidationDetectedChecks(emailValidationTestResult.checks) }}</template>
										</MkKeyValue>
										<MkKeyValue oneline>
											<template #key>{{ i18n.ts._emailValidation.reasons }}</template>
											<template #value>{{ emailValidationTestResult.riskReasons.length > 0 ? emailValidationTestResult.riskReasons.map(emailValidationRiskReasonLabel).join(', ') : i18n.ts.none }}</template>
										</MkKeyValue>
										<MkKeyValue v-if="emailValidationTestResult.normalizedDomain != null" oneline>
											<template #key>{{ i18n.ts._emailValidation.normalizedDomain }}</template>
											<template #value><span class="_monospace">{{ emailValidationTestResult.normalizedDomain }}</span></template>
										</MkKeyValue>
										<MkKeyValue v-if="emailValidationTestResult.mxHosts.length > 0" oneline>
											<template #key>{{ i18n.ts._emailValidation.mxHosts }}</template>
											<template #value><span class="_monospace">{{ emailValidationTestResult.mxHosts.join(', ') }}</span></template>
										</MkKeyValue>
										<MkKeyValue oneline>
											<template #key>{{ i18n.ts._emailValidation.disposableList }}</template>
											<template #value>
												{{ emailValidationTestResult.validatorStatus.remoteDisposableList.entries.toLocaleString() }}{{ i18n.ts._emailValidation.entries }}
												<span v-if="emailValidationTestResult.validatorStatus.remoteDisposableList.lastFetchedAt != null"> / <MkTime :time="emailValidationTestResult.validatorStatus.remoteDisposableList.lastFetchedAt" mode="detail"/></span>
											</template>
										</MkKeyValue>
										<MkKeyValue oneline>
											<template #key>{{ i18n.ts._emailValidation.dnsCache }}</template>
											<template #value>{{ emailValidationTestResult.validatorStatus.dnsCache.entries }} / {{ emailValidationTestResult.validatorStatus.dnsCache.maxEntries }}</template>
										</MkKeyValue>
									</div>
								</div>
							</MkFolder>
						</div>
					</MkFolder>
				</SearchMarker>

				<SearchMarker v-slot="slotProps" :keywords="['log', 'ipAddress']">
					<MkFolder :defaultOpen="slotProps.isParentOfTarget">
						<template #label><SearchLabel>Log IP address</SearchLabel></template>
						<template v-if="ipLoggingForm.savedState.enableIpLogging" #suffix>Enabled</template>
						<template v-else #suffix>Disabled</template>
						<template v-if="ipLoggingForm.modified.value" #footer>
							<MkFormFooter :form="ipLoggingForm"/>
						</template>

						<div class="_gaps_m">
							<SearchMarker>
								<MkSwitch v-model="ipLoggingForm.state.enableIpLogging">
									<template #label><SearchLabel>Enable</SearchLabel></template>
								</MkSwitch>
							</SearchMarker>
						</div>
					</MkFolder>
				</SearchMarker>

			</div>
		</SearchMarker>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import XBotProtection from './bot-protection.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkRange from '@/components/MkRange.vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkButton from '@/components/MkButton.vue';
import MkKeyValue from '@/components/MkKeyValue.vue';
import MkTime from '@/components/global/MkTime.vue';
import FormSection from '@/components/form/section.vue';
import MkInfo from '@/components/MkInfo.vue';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { fetchInstance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { useForm } from '@/composables/use-form.js';
import MkFormFooter from '@/components/MkFormFooter.vue';
import { signupIpActionLabel } from '@/utility/signup-ip-reason.js';
import type * as Misskey from 'misskey-js';

const meta = await misskeyApi('admin/meta');

const sensitiveMediaDetectionForm = useForm({
	sensitiveMediaDetection: meta.sensitiveMediaDetection,
	sensitiveMediaDetectionSensitivity: meta.sensitiveMediaDetectionSensitivity === 'veryLow' ? 0 :
	meta.sensitiveMediaDetectionSensitivity === 'low' ? 1 :
	meta.sensitiveMediaDetectionSensitivity === 'medium' ? 2 :
	meta.sensitiveMediaDetectionSensitivity === 'high' ? 3 :
	meta.sensitiveMediaDetectionSensitivity === 'veryHigh' ? 4 : 0,
	setSensitiveFlagAutomatically: meta.setSensitiveFlagAutomatically,
	enableSensitiveMediaDetectionForVideos: meta.enableSensitiveMediaDetectionForVideos,
	sensitiveMediaDetectionApiUrl: meta.sensitiveMediaDetectionApiUrl,
	sensitiveMediaDetectionApiKey: meta.sensitiveMediaDetectionApiKey,
	sensitiveMediaDetectionTimeout: meta.sensitiveMediaDetectionTimeout,
	sensitiveMediaDetectionMaxImagesPerRequest: meta.sensitiveMediaDetectionMaxImagesPerRequest,
}, async (state) => {
	await os.apiWithDialog('admin/update-meta', {
		sensitiveMediaDetection: state.sensitiveMediaDetection,
		sensitiveMediaDetectionSensitivity:
			state.sensitiveMediaDetectionSensitivity === 0 ? 'veryLow' :
			state.sensitiveMediaDetectionSensitivity === 1 ? 'low' :
			state.sensitiveMediaDetectionSensitivity === 2 ? 'medium' :
			state.sensitiveMediaDetectionSensitivity === 3 ? 'high' :
			state.sensitiveMediaDetectionSensitivity === 4 ? 'veryHigh' :
			null as never,
		setSensitiveFlagAutomatically: state.setSensitiveFlagAutomatically,
		enableSensitiveMediaDetectionForVideos: state.enableSensitiveMediaDetectionForVideos,
		sensitiveMediaDetectionApiUrl: state.sensitiveMediaDetectionApiUrl,
		sensitiveMediaDetectionApiKey: state.sensitiveMediaDetectionApiKey,
		sensitiveMediaDetectionTimeout: state.sensitiveMediaDetectionTimeout,
		sensitiveMediaDetectionMaxImagesPerRequest: state.sensitiveMediaDetectionMaxImagesPerRequest,
	});
	fetchInstance(true);
});

const ipLoggingForm = useForm({
	enableIpLogging: meta.enableIpLogging,
}, async (state) => {
	await os.apiWithDialog('admin/update-meta', {
		enableIpLogging: state.enableIpLogging,
	});
	fetchInstance(true);
});

const emailValidationForm = useForm({
	enableActiveEmailValidation: meta.enableActiveEmailValidation,
	enableVerifymailApi: meta.enableVerifymailApi,
	verifymailAuthKey: meta.verifymailAuthKey,
	enableTruemailApi: meta.enableTruemailApi,
	truemailInstance: meta.truemailInstance,
	truemailAuthKey: meta.truemailAuthKey,
	emailValidationPrivacyRelayAction: meta.emailValidationPrivacyRelayAction,
	emailValidationRoleAccountAction: meta.emailValidationRoleAccountAction,
	emailValidationDnsFailureAction: meta.emailValidationDnsFailureAction,
	emailValidationSmtpCatchAllAction: meta.emailValidationSmtpCatchAllAction,
	emailValidationSmtpInconclusiveAction: meta.emailValidationSmtpInconclusiveAction,
	emailValidationAllowImplicitMx: meta.emailValidationAllowImplicitMx,
	emailValidationRequireSpfOrDmarc: meta.emailValidationRequireSpfOrDmarc,
	emailValidationEnableSmtpProbe: meta.emailValidationEnableSmtpProbe,
	emailValidationAllowlistDomains: meta.emailValidationAllowlistDomains.join('\n'),
}, async (state) => {
	await os.apiWithDialog('admin/update-meta', {
		enableActiveEmailValidation: state.enableActiveEmailValidation,
		enableVerifymailApi: state.enableVerifymailApi,
		verifymailAuthKey: state.verifymailAuthKey,
		enableTruemailApi: state.enableTruemailApi,
		truemailInstance: state.truemailInstance,
		truemailAuthKey: state.truemailAuthKey,
		emailValidationPrivacyRelayAction: state.emailValidationPrivacyRelayAction,
		emailValidationRoleAccountAction: state.emailValidationRoleAccountAction,
		emailValidationDnsFailureAction: state.emailValidationDnsFailureAction,
		emailValidationSmtpCatchAllAction: state.emailValidationSmtpCatchAllAction,
		emailValidationSmtpInconclusiveAction: state.emailValidationSmtpInconclusiveAction,
		emailValidationAllowImplicitMx: state.emailValidationAllowImplicitMx,
		emailValidationRequireSpfOrDmarc: state.emailValidationRequireSpfOrDmarc,
		emailValidationEnableSmtpProbe: state.emailValidationEnableSmtpProbe,
		emailValidationAllowlistDomains: state.emailValidationAllowlistDomains.split(/[\s,]+/).map(x => x.trim()).filter(x => x !== ''),
	});
	fetchInstance(true);
});

const emailValidationActionItems = [
	{ value: 'allow', label: i18n.ts._signupIpRestriction.actionAllow },
	{ value: 'logOnly', label: i18n.ts._signupIpRestriction.actionLogOnly },
	{ value: 'requireApproval', label: i18n.ts._signupIpRestriction.actionRequireApproval },
	{ value: 'block', label: i18n.ts._signupIpRestriction.actionBlock },
];

const emailValidationActionSelects = [
	{ key: 'emailValidationPrivacyRelayAction', label: i18n.ts._emailValidation.privacyRelayAction, caption: i18n.ts._emailValidation.privacyRelayActionDescription },
	{ key: 'emailValidationRoleAccountAction', label: i18n.ts._emailValidation.roleAccountAction, caption: i18n.ts._emailValidation.roleAccountActionDescription },
	{ key: 'emailValidationDnsFailureAction', label: i18n.ts._emailValidation.dnsFailureAction, caption: i18n.ts._emailValidation.dnsFailureActionDescription },
	{ key: 'emailValidationSmtpCatchAllAction', label: i18n.ts._emailValidation.smtpCatchAllAction, caption: i18n.ts._emailValidation.smtpCatchAllActionDescription },
	{ key: 'emailValidationSmtpInconclusiveAction', label: i18n.ts._emailValidation.smtpInconclusiveAction, caption: i18n.ts._emailValidation.smtpInconclusiveActionDescription },
] as const;

const emailValidationTestAddress = ref('');
const emailValidationTestLoading = ref(false);
const emailValidationTestError = ref<string | null>(null);
const emailValidationTestResult = ref<Misskey.Endpoints['admin/email-validation/dry-run']['res'] | null>(null);

function emailValidationDetectedChecks(checks: Misskey.Endpoints['admin/email-validation/dry-run']['res']['checks']): string {
	const labels: Record<string, string> = i18n.ts._emailValidation._checks;
	const keys = [
		'disposableDomain',
		'disposableMx',
		'privacyRelay',
		'roleAccount',
		'bannedMx',
		'dnsFailure',
		'smtpCatchAll',
		'smtpInconclusive',
	] as const;
	const detected = keys.filter(key => checks[key] === true).map(key => labels[key] ?? key);
	return detected.length > 0 ? detected.join(', ') : i18n.ts.none;
}

function emailValidationRiskReasonLabel(reason: string): string {
	const labels: Record<string, string> = i18n.ts._emailValidation._reasons;
	return labels[reason] ?? reason;
}

async function runEmailValidationTest() {
	emailValidationTestLoading.value = true;
	emailValidationTestError.value = null;
	try {
		emailValidationTestResult.value = await misskeyApi('admin/email-validation/dry-run', {
			emailAddress: emailValidationTestAddress.value.trim(),
		});
	} catch (err) {
		emailValidationTestResult.value = null;
		emailValidationTestError.value = err instanceof Error ? err.message : String(err);
	} finally {
		emailValidationTestLoading.value = false;
	}
}

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.security,
	icon: 'ti ti-lock',
}));
</script>
