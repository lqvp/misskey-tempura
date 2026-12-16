<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder :defaultOpen="isValidationTarget">
	<template #icon><i class="ti ti-mail-check"></i></template>
	<template #label>{{ i18n.ts._emailValidation.title }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>
	<template v-if="meta.enableActiveEmailValidation" #suffix>{{ i18n.ts.enabled }}</template>
	<template v-else #suffix>{{ i18n.ts.disabled }}</template>
	<template v-if="form.modified.value" #footer>
		<MkFormFooter :form="form"/>
	</template>

	<div class="_gaps_m">
		<div style="font-size: 0.9em; opacity: 0.8;">{{ i18n.ts._emailValidation.advancedDescription }}</div>

		<MkInfo v-if="!meta.enableActiveEmailValidation" warn>
			{{ i18n.ts._emailValidation.validationDisabledNote }}
			<MkA to="/admin/security" class="_link">{{ i18n.ts._emailValidation.openBasicSettings }}</MkA>
		</MkInfo>

		<FormSection>
			<template #label>{{ i18n.ts._emailValidation.policyTitle }}</template>
			<div class="_gaps_m">
				<div style="font-size: 0.9em; opacity: 0.8;">{{ i18n.ts._emailValidation.policyDescription }}</div>
				<MkSelect v-for="select in emailValidationActionSelects" :key="select.key" v-model="form.state[select.key]" :items="emailValidationActionItems">
					<template #label>{{ select.label }}</template>
					<template #caption>{{ select.caption }}</template>
				</MkSelect>
			</div>
		</FormSection>

		<FormSection>
			<template #label>{{ i18n.ts._emailValidation.advancedTitle }}</template>
			<div class="_gaps_m">
				<MkSwitch v-model="form.state.emailValidationAllowImplicitMx">
					<template #label>{{ i18n.ts._emailValidation.allowImplicitMx }}</template>
				</MkSwitch>
				<MkSwitch v-model="form.state.emailValidationRequireSpfOrDmarc">
					<template #label>{{ i18n.ts._emailValidation.requireSpfOrDmarc }}</template>
				</MkSwitch>
				<MkSwitch v-model="form.state.emailValidationEnableSmtpProbe">
					<template #label>{{ i18n.ts._emailValidation.enableSmtpProbe }}</template>
					<template #caption>{{ i18n.ts._emailValidation.enableSmtpProbeDescription }}</template>
				</MkSwitch>
				<MkTextarea v-model="form.state.emailValidationAllowlistDomains" rows="3">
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
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import type * as Misskey from 'misskey-js';
import MkFolder from '@/components/MkFolder.vue';
import MkFormFooter from '@/components/MkFormFooter.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkKeyValue from '@/components/MkKeyValue.vue';
import MkTime from '@/components/global/MkTime.vue';
import MkA from '@/components/global/MkA.vue';
import FormSection from '@/components/form/section.vue';
import * as os from '@/os.js';
import { useForm } from '@/composables/use-form.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { fetchInstance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { signupIpActionLabel } from '@/utility/signup-ip-reason.js';
import { useIsCategorySearchTarget } from '../categories/use-category-target.js';

const props = defineProps<{ meta: Misskey.Endpoints['admin/meta']['res'] }>();

const isValidationTarget = useIsCategorySearchTarget('tempuraAdminActiveEmailValidation');

const form = useForm({
	emailValidationPrivacyRelayAction: props.meta.emailValidationPrivacyRelayAction,
	emailValidationRoleAccountAction: props.meta.emailValidationRoleAccountAction,
	emailValidationDnsFailureAction: props.meta.emailValidationDnsFailureAction,
	emailValidationSmtpCatchAllAction: props.meta.emailValidationSmtpCatchAllAction,
	emailValidationSmtpInconclusiveAction: props.meta.emailValidationSmtpInconclusiveAction,
	emailValidationAllowImplicitMx: props.meta.emailValidationAllowImplicitMx,
	emailValidationRequireSpfOrDmarc: props.meta.emailValidationRequireSpfOrDmarc,
	emailValidationEnableSmtpProbe: props.meta.emailValidationEnableSmtpProbe,
	emailValidationAllowlistDomains: props.meta.emailValidationAllowlistDomains.join('\n'),
}, async (state) => {
	await os.apiWithDialog('admin/update-meta', {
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
</script>
