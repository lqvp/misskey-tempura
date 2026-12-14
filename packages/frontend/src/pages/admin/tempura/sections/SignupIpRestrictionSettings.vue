<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder>
	<template #icon><i class="ti ti-world-off"></i></template>
	<template #label>{{ i18n.ts._signupIpRestriction.title }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>
	<template v-if="form.savedState.enableSignupIpRestriction" #suffix>{{ i18n.ts.enabled }}</template>
	<template v-else #suffix>{{ i18n.ts.disabled }}</template>
	<template v-if="form.modified.value" #footer>
		<MkFormFooter :form="form"/>
	</template>

	<div class="_gaps_m">
		<div style="font-size: 0.9em; opacity: 0.8;">{{ i18n.ts._signupIpRestriction.description }}</div>

		<MkInfo v-if="diagnose?.verdict === 'privateIp'" warn>{{ i18n.ts._loginRisk.privateIpWarning }}</MkInfo>

		<MkInfo v-if="form.state.enableSignupIpRestriction && missingRequiredSources.length > 0" warn>
			{{ i18n.tsx._signupIpRestriction.missingSourcesWarning({ sources: missingRequiredSources.join(', ') }) }}
		</MkInfo>

		<MkSwitch v-model="form.state.enableSignupIpRestriction">
			<template #label>{{ i18n.ts._signupIpRestriction.enable }}</template>
		</MkSwitch>

		<MkSelect v-model="form.state.signupIpCountryMode" :items="countryModeItems">
			<template #label>{{ i18n.ts._signupIpRestriction.countryMode }}</template>
		</MkSelect>

		<MkInput v-if="form.state.signupIpCountryMode !== 'disabled'" v-model="form.state.signupIpCountriesText" placeholder="JP, US">
			<template #label>{{ i18n.ts._signupIpRestriction.countries }}</template>
			<template #caption>{{ i18n.ts._signupIpRestriction.countriesDescription }}</template>
		</MkInput>

		<MkInfo v-if="form.state.enableSignupIpRestriction && form.state.signupIpCountryMode === 'allowlist' && parseCountries(form.state.signupIpCountriesText).length === 0" warn>
			{{ i18n.ts._signupIpRestriction.emptyCountryAllowlistWarning }}
		</MkInfo>

		<MkSelect v-if="form.state.signupIpCountryMode !== 'disabled'" v-model="form.state.signupIpCountryAction" :items="actionItems">
			<template #label>{{ i18n.ts._signupIpRestriction.countryAction }}</template>
		</MkSelect>

		<MkSelect v-if="form.state.signupIpCountryMode !== 'disabled'" v-model="form.state.signupIpUnknownCountryAction" :items="actionItems">
			<template #label>{{ i18n.ts._signupIpRestriction.unknownCountryAction }}</template>
		</MkSelect>

		<MkInfo
			v-if="form.state.signupIpCountryMode === 'allowlist' && (form.state.signupIpUnknownCountryAction === 'allow' || form.state.signupIpUnknownCountryAction === 'logOnly')"
			warn
		>
			{{ i18n.ts._signupIpRestriction.allowlistUnknownCountryWarning }}
		</MkInfo>

		<MkSelect v-model="form.state.signupIpUntrustedIpAction" :items="actionItems">
			<template #label>{{ i18n.ts._signupIpRestriction.untrustedIpAction }}</template>
			<template #caption>{{ i18n.ts._signupIpRestriction.untrustedIpActionDescription }}</template>
		</MkSelect>

		<MkSelect v-model="form.state.signupIpDataFailureMode" :items="dataFailureModeItems">
			<template #label>{{ i18n.ts._signupIpRestriction.dataFailureMode }}</template>
			<template #caption>{{ i18n.ts._signupIpRestriction.dataFailureModeDescription }}</template>
		</MkSelect>

		<MkSelect v-model="form.state.signupIpTorAction" :items="actionItems">
			<template #label>{{ i18n.ts._signupIpRestriction.torAction }}</template>
		</MkSelect>

		<MkSelect v-model="form.state.signupIpSpamhausDropAction" :items="actionItems">
			<template #label>{{ i18n.ts._signupIpRestriction.spamhausDropAction }}</template>
		</MkSelect>

		<MkSelect v-model="form.state.signupIpVpnAction" :items="actionItems">
			<template #label>{{ i18n.ts._signupIpRestriction.vpnAction }}</template>
		</MkSelect>

		<MkSelect v-model="form.state.signupIpDatacenterAction" :items="actionItems">
			<template #label>{{ i18n.ts._signupIpRestriction.datacenterAction }}</template>
		</MkSelect>

		<MkSelect v-model="form.state.signupIpIcloudRelayAction" :items="actionItems">
			<template #label>{{ i18n.ts._signupIpRestriction.icloudRelayAction }}</template>
			<template #caption>{{ i18n.ts._signupIpRestriction.icloudRelayActionDescription }}</template>
		</MkSelect>

		<MkSelect v-model="form.state.signupIpInviteBypassMode" :items="inviteBypassItems">
			<template #label>{{ i18n.ts._signupIpRestriction.inviteBypassMode }}</template>
			<template #caption>{{ i18n.ts._signupIpRestriction.inviteBypassModeDescription }}</template>
		</MkSelect>

		<div v-if="form.state.signupIpInviteBypassMode !== 'none'" class="_gaps_s">
			<div style="font-size: 0.9em; font-weight: bold;">{{ i18n.ts._signupIpRestriction.inviteBypassTargets }}</div>
			<MkSwitch v-model="form.state.bypassTicket">
				<template #label>{{ i18n.ts._signupIpRestriction.inviteTargetTicket }}</template>
			</MkSwitch>
			<MkSwitch v-model="form.state.bypassFixedInviteCode">
				<template #label>{{ i18n.ts._signupIpRestriction.inviteTargetFixedInviteCode }}</template>
			</MkSwitch>
			<MkSwitch v-model="form.state.bypassSignupPassphrase">
				<template #label>{{ i18n.ts._signupIpRestriction.inviteTargetSignupPassphrase }}</template>
				<template #caption>{{ i18n.ts._signupIpRestriction.inviteTargetSignupPassphraseWarning }}</template>
			</MkSwitch>
		</div>

		<MkTextarea v-model="form.state.signupIpAllowlistCidrsText" placeholder="203.0.113.0/24&#10;2001:db8::/32">
			<template #label>{{ i18n.ts._signupIpRestriction.allowlistCidrs }}</template>
			<template #caption>{{ i18n.ts._signupIpRestriction.allowlistCidrsDescription }}</template>
		</MkTextarea>

		<MkInput v-model="form.state.signupIpAllowlistAsnsText" placeholder="2497, 2516">
			<template #label>{{ i18n.ts._signupIpRestriction.allowlistAsns }}</template>
			<template #caption>{{ i18n.ts._signupIpRestriction.allowlistAsnsDescription }}</template>
		</MkInput>

		<MkInput v-model="form.state.signupIpLogRetentionDays" type="number" :min="1" :max="365">
			<template #label>{{ i18n.ts._signupIpRestriction.logRetentionDays }}</template>
		</MkInput>

		<MkFolder>
			<template #icon><i class="ti ti-database"></i></template>
			<template #label>{{ i18n.ts._loginRisk.sources }}</template>

			<div class="_gaps_m">
				<MkButton inline :disabled="diagnoseFetching" @click="fetchDiagnose"><i class="ti ti-refresh"></i> {{ i18n.ts.reload }}</MkButton>
				<MkLoading v-if="diagnoseFetching && diagnose == null"/>
				<div v-else-if="diagnose != null" class="_gaps_s">
					<MkKeyValue v-for="source in diagnose.sources" :key="source.name">
						<template #key><span class="_monospace">{{ source.name }}</span></template>
						<template #value>
							<span v-if="source.loaded"><i class="ti ti-check" style="color: var(--MI_THEME-success);"></i> {{ i18n.ts._loginRisk.loaded }}</span>
							<span v-else><i class="ti ti-alert-triangle" style="color: var(--MI_THEME-warn);"></i> {{ i18n.ts._loginRisk.notLoaded }}</span>
							<span v-if="source.version != null"> / {{ i18n.ts.version }}: {{ source.version.slice(0, 12) }}</span>
							<span v-if="source.entries != null"> / {{ i18n.ts._loginRisk.entries }}: {{ source.entries.toLocaleString() }}</span>
							<span v-if="source.updatedAt != null"> / {{ i18n.ts.updatedAt }}: <MkTime :time="source.updatedAt" mode="detail"/></span>
						</template>
					</MkKeyValue>
				</div>
			</div>
		</MkFolder>

		<MkFolder>
			<template #icon><i class="ti ti-test-pipe"></i></template>
			<template #label>{{ i18n.ts._signupIpRestriction.testIpTitle }}</template>

			<div class="_gaps_m">
				<div style="font-size: 0.85em; opacity: 0.75;">{{ i18n.ts._signupIpRestriction.testIpCloudflareNote }}</div>
				<div style="font-size: 0.85em; opacity: 0.75;">{{ i18n.ts._signupIpRestriction.testIpSavedSettingsNote }}</div>
				<MkInput v-model="testIp" placeholder="203.0.113.10">
					<template #label>{{ i18n.ts._loginRisk.ipAddress }}</template>
				</MkInput>
				<MkSelect v-model="testInviteKind" :items="testInviteKindItems">
					<template #label>{{ i18n.ts._signupIpRestriction.testInviteKind }}</template>
				</MkSelect>
				<MkInput v-model="testCountryOverride" placeholder="JP">
					<template #label>{{ i18n.ts._signupIpRestriction.testCountryOverride }}</template>
				</MkInput>
				<MkButton primary inline :disabled="testLoading || testIp.trim() === ''" @click="runTestIp">{{ i18n.ts._signupIpRestriction.runTest }}</MkButton>

				<MkInfo v-if="testError != null" warn>{{ i18n.ts.somethingHappened }}: {{ testError }}</MkInfo>

				<div v-if="testResult != null" class="_gaps_s">
					<MkKeyValue oneline>
						<template #key>{{ i18n.ts._signupIpRestriction.decision }}</template>
						<template #value>{{ signupIpActionLabel(testResult.decision) }}</template>
					</MkKeyValue>
					<MkKeyValue oneline>
						<template #key>{{ i18n.ts._loginRisk.country }}</template>
						<template #value>{{ testResult.intel.country ?? i18n.ts.unknown }}</template>
					</MkKeyValue>
					<MkKeyValue oneline>
						<template #key>{{ i18n.ts._loginRisk.asn }}</template>
						<template #value>{{ testResult.intel.asn != null ? `AS${testResult.intel.asn}` : i18n.ts.unknown }}{{ testResult.intel.asnOrg ? ` (${testResult.intel.asnOrg})` : '' }}</template>
					</MkKeyValue>
					<MkKeyValue oneline>
						<template #key>{{ i18n.ts._loginRisk.reasons }}</template>
						<template #value>{{ testResult.reasons.length > 0 ? signupIpReasonLabels(testResult.reasons) : i18n.ts.none }}</template>
					</MkKeyValue>
				</div>
			</div>
		</MkFolder>

		<MkFolder @opened="onLogsFolderOpened">
			<template #icon><i class="ti ti-list-details"></i></template>
			<template #label>{{ i18n.ts._signupIpRestriction.logsTitle }}</template>

			<div class="_gaps_m">
				<div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
					<MkButton inline :disabled="logsLoading" @click="fetchLogs()"><i class="ti ti-refresh"></i> {{ i18n.ts.reload }}</MkButton>
					<MkSelect v-model="logDecisionFilter" :items="logDecisionItems" style="min-width: 220px;">
						<template #label>{{ i18n.ts._signupIpRestriction.decision }}</template>
					</MkSelect>
					<MkInput v-model="logCountryFilter" placeholder="JP" style="width: 100px;">
						<template #label>{{ i18n.ts._loginRisk.country }}</template>
					</MkInput>
				</div>
				<MkLoading v-if="logsLoading && logs.length === 0"/>
				<MkInfo v-else-if="logsLoadFailed" warn>{{ i18n.ts.somethingHappened }}</MkInfo>
				<div v-else-if="!logsLoaded" style="opacity: 0.7;">{{ i18n.ts._signupIpRestriction.logsNotLoaded }}</div>
				<div v-else-if="logs.length === 0" style="opacity: 0.7;">{{ i18n.ts.nothing }}</div>
				<div v-else class="_gaps_s">
					<div v-for="log in logs" :key="log.id" class="_panel _gaps_s" style="padding: 10px 12px;">
						<div style="display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
							<b>{{ signupIpActionLabel(log.decision) }}</b>
							<MkTime :time="log.createdAt" mode="detail"/>
						</div>
						<div style="font-size: 0.9em; opacity: 0.85;">
							<span class="_monospace">{{ log.ip ?? i18n.ts.unknown }}</span>
							<span> / {{ log.country ?? i18n.ts.unknown }}</span>
							<span v-if="log.asn != null"> / AS{{ log.asn }}</span>
							<span v-if="log.reasons.length > 0"> / {{ signupIpReasonLabels(log.reasons) }}</span>
						</div>
						<div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
							<MkA v-if="log.userId != null" :to="`/admin/user/${log.userId}`" class="_link">{{ i18n.ts.user }}</MkA>
							<MkButton v-if="log.asn != null" inline small @click="addAsnToAllowlist(log.asn)">{{ i18n.ts._signupIpRestriction.addAsnToAllowlist }}</MkButton>
						</div>
					</div>
					<MkButton v-if="logsHasMore" inline :disabled="logsLoading" @click="fetchMoreLogs">{{ i18n.ts.loadMore }}</MkButton>
				</div>
			</div>
		</MkFolder>

		<div style="font-size: 85%; opacity: 0.7;">{{ i18n.ts._loginRisk.spamhausCredit }}</div>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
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
import MkLoading from '@/components/global/MkLoading.vue';
import MkTime from '@/components/global/MkTime.vue';
import MkA from '@/components/global/MkA.vue';
import * as os from '@/os.js';
import { FormSaveCancel, useForm } from '@/composables/use-form.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { fetchInstance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { signupIpActionLabel, signupIpReasonLabels } from '@/utility/signup-ip-reason.js';

const props = defineProps<{ meta: Misskey.Endpoints['admin/meta']['res'] }>();

const countryModeItems = [
	{ value: 'disabled', label: i18n.ts.disabled },
	{ value: 'allowlist', label: i18n.ts._signupIpRestriction.countryModeAllowlist },
	{ value: 'denylist', label: i18n.ts._signupIpRestriction.countryModeDenylist },
];

const actionItems = [
	{ value: 'allow', label: i18n.ts._signupIpRestriction.actionAllow },
	{ value: 'logOnly', label: i18n.ts._signupIpRestriction.actionLogOnly },
	{ value: 'requireApproval', label: i18n.ts._signupIpRestriction.actionRequireApproval },
	{ value: 'block', label: i18n.ts._signupIpRestriction.actionBlock },
];

const dataFailureModeItems = [
	{ value: 'open', label: i18n.ts._signupIpRestriction.dataFailureOpen },
	{ value: 'closed', label: i18n.ts._signupIpRestriction.dataFailureClosed },
];

const inviteBypassItems = [
	{ value: 'none', label: i18n.ts._signupIpRestriction.inviteBypassNone },
	{ value: 'bypassGeoAndVpn', label: i18n.ts._signupIpRestriction.inviteBypassGeoAndVpn },
	{ value: 'bypassAll', label: i18n.ts._signupIpRestriction.inviteBypassAll },
];

const testInviteKindItems = [
	{ value: 'none', label: i18n.ts.none },
	{ value: 'ticket', label: i18n.ts._signupIpRestriction.inviteTargetTicket },
	{ value: 'fixedInviteCode', label: i18n.ts._signupIpRestriction.inviteTargetFixedInviteCode },
	{ value: 'signupPassphrase', label: i18n.ts._signupIpRestriction.inviteTargetSignupPassphrase },
];

const logDecisionItems = [
	{ value: 'all', label: i18n.ts.all },
	{ value: 'block', label: i18n.ts._signupIpRestriction.actionBlock },
	{ value: 'requireApproval', label: i18n.ts._signupIpRestriction.actionRequireApproval },
	{ value: 'logOnly', label: i18n.ts._signupIpRestriction.actionLogOnly },
];

function parseCountries(text: string): string[] {
	return [...new Set(text.split(/[\s,]+/).map(s => s.trim().toUpperCase()).filter(s => s.length > 0))];
}

function parseCidrs(text: string): string[] {
	return [...new Set(text.split(/[\r\n,]+/).map(s => s.trim()).filter(s => s.length > 0))];
}

function parseAsns(text: string): { asns: number[]; valid: boolean } {
	const tokens = text.split(/[\s,]+/).map(s => s.trim()).filter(s => s.length > 0);
	const asns = tokens.map(s => Number(s.replace(/^as/i, '')));
	return {
		asns: [...new Set(asns)],
		valid: tokens.every((_, i) => Number.isInteger(asns[i]) && asns[i] > 0 && asns[i] <= 4294967295),
	};
}

const form = useForm({
	enableSignupIpRestriction: props.meta.enableSignupIpRestriction,
	signupIpCountryMode: props.meta.signupIpCountryMode,
	signupIpCountriesText: props.meta.signupIpCountries.join(', '),
	signupIpCountryAction: props.meta.signupIpCountryAction,
	signupIpUnknownCountryAction: props.meta.signupIpUnknownCountryAction,
	signupIpUntrustedIpAction: props.meta.signupIpUntrustedIpAction,
	signupIpDataFailureMode: props.meta.signupIpDataFailureMode,
	signupIpTorAction: props.meta.signupIpTorAction,
	signupIpSpamhausDropAction: props.meta.signupIpSpamhausDropAction,
	signupIpVpnAction: props.meta.signupIpVpnAction,
	signupIpDatacenterAction: props.meta.signupIpDatacenterAction,
	signupIpIcloudRelayAction: props.meta.signupIpIcloudRelayAction,
	signupIpInviteBypassMode: props.meta.signupIpInviteBypassMode,
	bypassTicket: props.meta.signupIpInviteBypassTargets.includes('ticket'),
	bypassFixedInviteCode: props.meta.signupIpInviteBypassTargets.includes('fixedInviteCode'),
	bypassSignupPassphrase: props.meta.signupIpInviteBypassTargets.includes('signupPassphrase'),
	signupIpAllowlistCidrsText: props.meta.signupIpAllowlistCidrs.join('\n'),
	signupIpAllowlistAsnsText: props.meta.signupIpAllowlistAsns.join(', '),
	signupIpLogRetentionDays: props.meta.signupIpLogRetentionDays,
}, async (state) => {
	const parsedAsns = parseAsns(state.signupIpAllowlistAsnsText);
	if (!parsedAsns.valid) {
		await os.alert({ type: 'error', text: i18n.ts._signupIpRestriction.invalidAsns });
		throw new FormSaveCancel();
	}

	const countries = parseCountries(state.signupIpCountriesText);
	if (state.enableSignupIpRestriction && state.signupIpCountryMode === 'allowlist' && countries.length === 0) {
		await os.alert({ type: 'error', text: i18n.ts._signupIpRestriction.emptyCountryAllowlistWarning });
		throw new FormSaveCancel();
	}

	const inviteBypassTargets: ('ticket' | 'fixedInviteCode' | 'signupPassphrase')[] = [];
	if (state.bypassTicket) inviteBypassTargets.push('ticket');
	if (state.bypassFixedInviteCode) inviteBypassTargets.push('fixedInviteCode');
	if (state.bypassSignupPassphrase) inviteBypassTargets.push('signupPassphrase');

	await os.apiWithDialog('admin/update-meta', {
		enableSignupIpRestriction: state.enableSignupIpRestriction,
		signupIpCountryMode: state.signupIpCountryMode,
		signupIpCountries: countries,
		signupIpCountryAction: state.signupIpCountryAction,
		signupIpUnknownCountryAction: state.signupIpUnknownCountryAction,
		signupIpUntrustedIpAction: state.signupIpUntrustedIpAction,
		signupIpDataFailureMode: state.signupIpDataFailureMode,
		signupIpTorAction: state.signupIpTorAction,
		signupIpSpamhausDropAction: state.signupIpSpamhausDropAction,
		signupIpVpnAction: state.signupIpVpnAction,
		signupIpDatacenterAction: state.signupIpDatacenterAction,
		signupIpIcloudRelayAction: state.signupIpIcloudRelayAction,
		signupIpInviteBypassMode: state.signupIpInviteBypassMode,
		signupIpInviteBypassTargets: inviteBypassTargets,
		signupIpAllowlistCidrs: parseCidrs(state.signupIpAllowlistCidrsText),
		signupIpAllowlistAsns: parsedAsns.asns,
		signupIpLogRetentionDays: Number(state.signupIpLogRetentionDays),
	});
	fetchInstance(true);
});

const diagnose = ref<Misskey.Endpoints['admin/login-risk/diagnose']['res'] | null>(null);
const diagnoseFetching = ref(false);

async function fetchDiagnose() {
	diagnoseFetching.value = true;
	try {
		diagnose.value = await misskeyApi('admin/login-risk/diagnose', {});
	} catch {
		// ignore
	} finally {
		diagnoseFetching.value = false;
	}
}

fetchDiagnose();

const missingRequiredSources = computed(() => {
	if (diagnose.value == null) return [];
	const loaded = new Set(diagnose.value.sources.filter(s => s.loaded).map(s => s.name));
	const missing: string[] = [];
	if (form.state.signupIpCountryMode !== 'disabled' && !loaded.has('country')) missing.push('country');
	if (form.state.signupIpTorAction !== 'allow' && !loaded.has('tor')) missing.push('tor');
	if ((form.state.signupIpSpamhausDropAction !== 'allow' || parseAsns(form.state.signupIpAllowlistAsnsText).asns.length > 0) && !loaded.has('asn')) missing.push('asn');
	if (form.state.signupIpSpamhausDropAction !== 'allow' && (!loaded.has('spamhausDropV4') || !loaded.has('spamhausDropV6') || !loaded.has('spamhausAsnDrop'))) missing.push('spamhaus');
	if (form.state.signupIpVpnAction !== 'allow' && (!loaded.has('vpn') || !loaded.has('vpnV6'))) missing.push('vpn');
	if (form.state.signupIpDatacenterAction !== 'allow' && (!loaded.has('datacenter') || !loaded.has('datacenterV6'))) missing.push('datacenter');
	if (form.state.signupIpIcloudRelayAction !== 'allow' && !loaded.has('icloudPrivateRelay')) missing.push('icloudPrivateRelay');
	return missing;
});

const testIp = ref('');
const testInviteKind = ref<'none' | 'ticket' | 'fixedInviteCode' | 'signupPassphrase'>('none');
const testCountryOverride = ref('');
const testLoading = ref(false);
const testError = ref<string | null>(null);
const testResult = ref<Misskey.Endpoints['admin/signup-ip-restriction/test-ip']['res'] | null>(null);

async function runTestIp() {
	testLoading.value = true;
	testError.value = null;
	try {
		const countryOverride = testCountryOverride.value.trim().toUpperCase();
		testResult.value = await misskeyApi('admin/signup-ip-restriction/test-ip', {
			ip: testIp.value.trim(),
			inviteKind: testInviteKind.value === 'none' ? null : testInviteKind.value,
			countryOverride: countryOverride.length === 2 ? countryOverride : null,
		});
	} catch (err) {
		testError.value = (err as { message?: string } | null)?.message ?? String(err);
	} finally {
		testLoading.value = false;
	}
}

const logs = ref<Misskey.Endpoints['admin/signup-ip-restriction/logs']['res']>([]);
const logsLoading = ref(false);
const logsLoaded = ref(false);
const logsLoadFailed = ref(false);
const logsHasMore = ref(false);
const logDecisionFilter = ref<'all' | 'logOnly' | 'requireApproval' | 'block'>('all');
const logCountryFilter = ref('');

let logFetchGeneration = 0;
let logRefreshQueued = false;

async function fetchLogs(reset = true) {
	if (logsLoading.value) {
		if (reset) {
			logFetchGeneration++;
			logRefreshQueued = true;
			logsHasMore.value = false;
		}
		return;
	}
	const generation = logFetchGeneration;
	logsLoading.value = true;
	try {
		const params: {
			limit: number;
			decision?: 'logOnly' | 'requireApproval' | 'block';
			country?: string;
			untilId?: string;
		} = { limit: 30 };
		if (logDecisionFilter.value !== 'all') params.decision = logDecisionFilter.value;
		const country = logCountryFilter.value.trim().toUpperCase();
		if (/^[A-Z]{2}$/.test(country)) params.country = country;
		if (!reset) {
			const untilId = logs.value.at(-1)?.id;
			if (untilId != null) params.untilId = untilId;
		}
		const res = await misskeyApi('admin/signup-ip-restriction/logs', params);
		if (generation === logFetchGeneration) {
			logs.value = reset ? res : [...logs.value, ...res];
			logsHasMore.value = res.length === 30;
			logsLoaded.value = true;
			logsLoadFailed.value = false;
		}
	} catch {
		if (generation === logFetchGeneration) logsLoadFailed.value = true;
	} finally {
		logsLoading.value = false;
		if (logRefreshQueued) {
			logRefreshQueued = false;
			void fetchLogs();
		}
	}
}

function fetchMoreLogs() {
	fetchLogs(false);
}

function addAsnToAllowlist(asn: number) {
	const currentText = form.state.signupIpAllowlistAsnsText.trim();
	const current = parseAsns(currentText).asns;
	if (!current.includes(asn)) {
		form.state.signupIpAllowlistAsnsText = currentText === '' ? String(asn) : `${currentText}, ${asn}`;
	}
}

watch([logDecisionFilter, logCountryFilter], () => {
	if (logsLoaded.value || logsLoading.value) fetchLogs();
});

function onLogsFolderOpened() {
	if (!logsLoaded.value && !logsLoading.value) fetchLogs();
}
</script>
