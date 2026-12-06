<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkStickyContainer v-if="canUseMakePrivate">
	<template #header><MkPageHeader/></template>
	<div class="_spacer" style="--MI_SPACER-w: 1200px;">
		<div class="_gaps_m">
			<MkInfo warn>
				<p>{{ i18n.ts._makePrivate.description }}</p>
				<p><mfm :text="i18n.ts._makePrivate.warn"/></p>
			</MkInfo>

			<form class="_gaps_m" @submit.prevent>
				<FormSection first>
					<template #label>期間を指定</template>
					<template #description>この範囲に投稿した、まだ非公開になっていない自分のノートが対象になります。</template>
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

						<div :class="$style.summary" class="_panel">
							<div>
								<div :class="$style.summaryLabel">対象ノート</div>
								<div :class="$style.summaryCount">{{ noteNumber }}件</div>
							</div>
							<div :class="$style.summaryLimit">1回あたり最大500件 / 1時間に1回</div>
						</div>

						<MkInfo v-if="previewError != null" warn>{{ previewError }}</MkInfo>
						<MkInfo v-else-if="noteNumber > 500" warn>一度に非公開にできるのは500件までです。期間を狭めてください。</MkInfo>
					</div>
				</FormSection>

				<FormSection>
					<template #label>対象を確認</template>
					<template #description>実際に非公開化される対象と同じ条件で、新しい順と古い順の先頭5件を表示します。</template>

					<MkInfo v-if="previewError == null && noteNumber === 0">この期間に対象ノートはありません。</MkInfo>
					<div v-else-if="previewError == null" class="_gaps_m">
						<FormSplit>
							<div class="_gaps_s">
								<div :class="$style.previewLabel">新しい順</div>
								<MkNoteSimple v-for="note in newestNotes" :key="note.id" class="_panel" :note="note"/>
							</div>
							<div class="_gaps_s">
								<div :class="$style.previewLabel">古い順</div>
								<MkNoteSimple v-for="note in oldestNotes" :key="note.id" class="_panel" :note="note"/>
							</div>
						</FormSplit>
					</div>
				</FormSection>

				<FormSection>
					<template #label>実行確認</template>
					<template #description>処理はバックグラウンドで実行され、完了または一部失敗時に通知されます。</template>
					<div class="_gaps_m">
						<MkInput v-model="didInputText" type="text">
							<template #label>{{ i18n.ts.areYouSure }}</template>
							<template #caption><mfm :text="i18n.tsx._makePrivate.dangerTip({ text: shouldInputText })"/></template>
						</MkInput>
						<MkButton danger :disabled="!canSubmit" @click.prevent.stop="makePrivateMany">
							<i class="ti ti-eye-off"></i>{{ i18n.ts._makePrivate.textmany }}
						</MkButton>
					</div>
				</FormSection>
			</form>
		</div>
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
import FormSection from '@/components/form/section.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkNoteSimple from '@/components/MkNoteSimple.vue';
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
const previewReady = ref(false);
const submitting = ref(false);
let previewRequestId = 0;

const shouldInputText = computed(() => `これらの ${noteNumber.value} 件のノートを、${since.value} から ${until.value} まで非公開にします`);
const didInputText = ref('');
const canSubmit = computed(() => didInputText.value === shouldInputText.value && isValidRange.value && previewReady.value && previewError.value == null && noteNumber.value > 0 && noteNumber.value <= 500 && !submitting.value);

const $i = ensureSignin();
const canUseMakePrivate = computed(() => ($i.policies.canUseMakePrivate ?? false) || $i.isAdmin);

watch([since, until], () => {
	noteNumber.value = 0;
	newestNotes.value = [];
	oldestNotes.value = [];
	previewError.value = null;
	previewReady.value = false;
	debouncedUpdatePreview();
});

async function updatePreview() {
	const requestId = ++previewRequestId;
	const requestSince = since.value;
	const requestUntil = until.value;
	const requestSinceNumber = sinceNumber.value;
	const requestUntilNumber = untilNumber.value;

	if (!isValidRange.value) {
		noteNumber.value = 0;
		newestNotes.value = [];
		oldestNotes.value = [];
		previewError.value = '開始日時は終了日時より前にしてください。';
		return;
	}

	try {
		const preview = await misskeyApi('notes/make-private-many-preview', {
			untilDate: requestUntilNumber,
			sinceDate: requestSinceNumber,
		});
		if (requestId !== previewRequestId || requestSince !== since.value || requestUntil !== until.value) return;
		noteNumber.value = preview.count;
		newestNotes.value = preview.newest;
		oldestNotes.value = preview.oldest;
		previewError.value = null;
		previewReady.value = true;
	} catch (err) {
		if (requestId !== previewRequestId || requestSince !== since.value || requestUntil !== until.value) return;
		noteNumber.value = 0;
		newestNotes.value = [];
		oldestNotes.value = [];
		previewError.value = errorText(err);
		previewReady.value = true;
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
	if (!canSubmit.value) return;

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

<style lang="scss" module>
.summary {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 16px;
	padding: 16px;
}

.summaryLabel {
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.7);
}

.summaryCount {
	font-size: 1.6em;
	font-weight: bold;
}

.summaryLimit {
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.7);
	text-align: right;
}

.previewLabel {
	font-weight: bold;
	padding: 0 8px;
}

@media (max-width: 700px) {
	.summary {
		align-items: flex-start;
		flex-direction: column;
	}

	.summaryLimit {
		text-align: left;
	}
}
</style>
