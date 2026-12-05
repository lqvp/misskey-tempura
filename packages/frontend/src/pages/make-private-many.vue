<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkStickyContainer v-if="canUseMakePrivate">
	<template #header><MkPageHeader/></template>
	<div class="_spacer" style="--MI_SPACER-w: 1200px;">
		<MkInfo warn>
			<p>{{ i18n.ts._makePrivate.description }}</p>
			<p><mfm :text="i18n.ts._makePrivate.warn"/></p>
		</MkInfo>
		<form>
			<div class="_gaps_m">
				<FormSplit>
					<MkInput v-model="since" type="datetime-local">
						<template #label>{{ i18n.ts._makePrivate.sinceDate }}</template>
						<template #caption>{{ since }}</template>
					</MkInput>
					<MkInput v-model="until" type="datetime-local">
						<template #label>{{ i18n.ts._makePrivate.untilDate }}</template>
						<template #caption>{{ until }}</template>
					</MkInput>
				</FormSplit>
			</div>
			<div class="_gaps_m">
				<MkInput v-model="didInputText" type="text">
					<template #label>{{ i18n.ts.areYouSure }}</template>
					<template #caption><mfm :text="i18n.tsx._makePrivate.dangerTip({ text: shouldInputText })"/></template>
				</MkInput>
			</div>
			<div class="_gaps_m">
				<MkButton danger :disabled="!canSubmit" @click.prevent.stop="makePrivateMany">
					<i class="ti ti-eye-off"></i>{{ i18n.ts._makePrivate.textmany }}
				</MkButton>
			</div>
		</form>
		<MkInfo v-if="previewError != null" warn>{{ previewError }}</MkInfo>
		<MkInfo v-else>
			<I18n :src="i18n.ts._makePrivate.manyCount">
				<template #count>{{ noteNumber }}</template>
			</I18n>
		</MkInfo>
		<MkInfo v-if="previewError == null && noteNumber > 500" warn>一度に非公開にできるのは500件までです。期間を狭めてください。</MkInfo>
		<template v-if="previewError == null && noteNumber > 0">
			<p>{{ i18n.ts.preview }}</p>
			<div class="_gaps_s">
				<MkNote v-for="note in newestNotes" :key="note.id" :note="note" :withHardMute="true"/>
			</div>
			<p><br>...<br></p>
			<div class="_gaps_s">
				<MkNote v-for="note in oldestNotes" :key="note.id" :note="note" :withHardMute="true"/>
			</div>
		</template>
	</div>
</MkStickyContainer>
<div v-else>
	<XNotFound/>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { debounce } from 'throttle-debounce';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { ensureSignin } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api';
import * as os from '@/os';
import MkInput from '@/components/MkInput.vue';
import FormSplit from '@/components/form/split.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkNote from '@/components/MkNote.vue';
import MkButton from '@/components/MkButton.vue';
import XNotFound from '@/pages/not-found.vue';

definePage(() => ({
	title: i18n.ts._makePrivate.text,
	icon: 'ti ti-eye-off',
}));

function formatDatetimeLocal(date: Date): string {
	const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
	return local.toISOString().slice(0, 16);
}

const initialUntil = new Date();
const initialSince = new Date(initialUntil.getTime() - 60000);
const since = ref(formatDatetimeLocal(initialSince));
const until = ref(formatDatetimeLocal(initialUntil));
const sinceNumber = computed(() => Number(new Date(since.value)));
const untilNumber = computed(() => Number(new Date(until.value)));
const isValidRange = computed(() => Number.isSafeInteger(sinceNumber.value) && Number.isSafeInteger(untilNumber.value) && sinceNumber.value < untilNumber.value);

const noteNumber = ref(0);
const newestNotes = ref<Misskey.entities.Note[]>([]);
const oldestNotes = ref<Misskey.entities.Note[]>([]);
const previewError = ref<string | null>(null);
const submitting = ref(false);

const shouldInputText = computed(() => `これらの ${noteNumber.value} 件のノートを、${since.value} から ${until.value} まで非公開にします`);
const didInputText = ref('');
const canSubmit = computed(() => didInputText.value === shouldInputText.value && isValidRange.value && noteNumber.value > 0 && noteNumber.value <= 500 && !submitting.value);

const $i = ensureSignin();
const canUseMakePrivate = computed(() => ($i.policies.canUseMakePrivate ?? false) || $i.isAdmin);

watch([since, until], () => {
	debouncedUpdatePreview();
});

async function updatePreview() {
	if (!isValidRange.value) {
		noteNumber.value = 0;
		newestNotes.value = [];
		oldestNotes.value = [];
		previewError.value = '開始日時は終了日時より前にしてください。';
		return;
	}

	try {
		const preview = await misskeyApi('notes/make-private-many-preview', {
			untilDate: untilNumber.value,
			sinceDate: sinceNumber.value,
		});
		noteNumber.value = preview.count;
		newestNotes.value = preview.newest;
		oldestNotes.value = preview.oldest;
		previewError.value = null;
	} catch (err) {
		noteNumber.value = 0;
		newestNotes.value = [];
		oldestNotes.value = [];
		previewError.value = errorText(err);
	}
}

const debouncedUpdatePreview = debounce(1000, updatePreview);
updatePreview();

function errorText(err: unknown): string {
	const code = err != null && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : null;
	if (code === 'MAKE_PRIVATE_MANY_COOLDOWN' || code === 'RATE_LIMIT_EXCEEDED') return 'まだクールダウン中です！';
	if (code === 'TOO_MANY_NOTES') return '一度に非公開にできるのは500件までです。期間を狭めてください。';
	if (code === 'INVALID_RANGE') return '開始日時は終了日時より前にしてください。';
	return '処理に失敗しました。時間をおいて再度お試しください。';
}

async function makePrivateMany() {
	const { canceled } = await os.confirm({
		type: 'warning',
		title: i18n.ts._makePrivate.textmany,
		text: i18n.tsx._makePrivate.manyWarn({ count: noteNumber.value }),
	});
	if (canceled) return;

	submitting.value = true;
	try {
		await misskeyApi('notes/make-private-many', {
			untilDate: untilNumber.value,
			sinceDate: sinceNumber.value,
		});
		didInputText.value = '';
		await os.alert({
			type: 'info',
			title: i18n.ts.ok,
			text: i18n.ts._makePrivate.didStart,
		});
	} catch (err) {
		await os.alert({
			type: 'error',
			title: 'Error',
			text: errorText(err),
		});
	} finally {
		submitting.value = false;
	}
}
</script>
