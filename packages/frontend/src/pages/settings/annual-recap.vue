<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker path="/settings/annual-recap" :label="i18n.ts._annualRecap.title" :keywords="['recap', 'year', 'share']" icon="ti ti-gift">
	<div class="_gaps_m">
		<MkInfo>{{ i18n.ts._annualRecap.description }}</MkInfo>

		<div :class="$style.controls">
			<MkSwitch v-model="includeFollowers" :disabled="loading || regenerating || generating || sharing">
				<template #label>{{ i18n.ts._annualRecap.includeFollowers }}</template>
			</MkSwitch>
			<MkButton :disabled="loading || regenerating || generating || !available" @click="regenerate">
				<i class="ti ti-refresh"></i> {{ regenerating ? i18n.ts._annualRecap.regenerating : i18n.ts._annualRecap.regenerate }}
			</MkButton>
		</div>
		<MkInfo v-if="includeFollowers" warn>{{ i18n.ts._annualRecap.includeFollowersWarning }}</MkInfo>
		<div v-if="recap && stats" :class="$style.generatedAt">
			{{ i18n.ts._annualRecap.generatedAt }}: <MkTime :time="recap.asOf" mode="absolute"/>
		</div>

		<div v-if="loading" :class="$style.state">
			<MkLoading/>
			<div>{{ i18n.ts._annualRecap.loading }}</div>
		</div>

		<div v-else-if="failed" class="_gaps_s">
			<MkInfo warn>{{ i18n.ts._annualRecap.loadFailed }}</MkInfo>
			<div><MkButton @click="load()">{{ i18n.ts._annualRecap.retry }}</MkButton></div>
		</div>

		<MkResult v-else-if="!available" type="empty" :text="i18n.ts._annualRecap.unavailable"/>
		<MkResult v-else-if="stats == null || !hasActivity" type="empty" :text="i18n.ts._annualRecap.empty"/>

		<div v-else class="_gaps_m">
			<div v-if="generating" :class="$style.state">
				<MkLoading/>
				<div>{{ i18n.ts._annualRecap.generating }}</div>
			</div>

			<div v-if="generationFailed" class="_gaps_s">
				<MkInfo warn>{{ i18n.ts._annualRecap.generateFailed }}</MkInfo>
				<div><MkButton :disabled="loading || regenerating || generating" @click="generateServerImage(imageRegenerateRequested)">{{ i18n.ts._annualRecap.retry }}</MkButton></div>
			</div>

			<template v-if="image">
				<MkInfo v-if="image.stale" warn>{{ i18n.ts._annualRecap.imageOutdated }}</MkInfo>
				<img :class="$style.preview" :src="imagePreviewUrl" :alt="imageAlt">
				<div :class="$style.generatedAt">
					{{ i18n.ts._annualRecap.imageGeneratedAt }}: <MkTime :time="image.generatedAt" mode="absolute"/>
				</div>
				<div :class="$style.actions">
					<MkButton primary :disabled="sharing || generating || image.stale" @click="share">
						<i class="ti ti-share"></i> {{ i18n.ts._annualRecap.share }}
					</MkButton>
					<a class="_button" :class="$style.download" :href="downloadHref" :download="fileName">
						<i class="ti ti-download"></i> {{ i18n.ts._annualRecap.download }}
					</a>
					<MkButton :disabled="generating || sharing" @click="generateServerImage(true)">
						<i class="ti ti-refresh"></i> {{ i18n.ts._annualRecap.regenerateImage }}
					</MkButton>
				</div>
			</template>
			<div v-else-if="!generationFailed" :class="$style.generateFirst">
				<MkButton primary :disabled="generating || loading || regenerating || sharing" @click="generateServerImage()">
					<i class="ti ti-photo-plus"></i> {{ i18n.ts._annualRecap.generateImage }}
				</MkButton>
			</div>

			<details v-if="stats" :class="$style.textSummary">
				<summary>{{ i18n.ts._annualRecap.textSummary }}</summary>
				<div :class="$style.textSummaryBody">
					<div>{{ i18n.ts._annualRecap.posts }}: {{ stats.notesCount }}</div>
					<div>{{ i18n.ts._annualRecap.activeDays }}: {{ stats.activeDays }}</div>
					<div>{{ i18n.ts._annualRecap.longestStreak }}: {{ stats.longestStreak }}</div>
					<div>{{ i18n.ts._annualRecap.monthlyPosts }}: {{ monthlyPostsText }}</div>
					<div>{{ i18n.ts._annualRecap.hourlyPosts }}: {{ hourlyPostsText }}</div>
					<div v-if="stats.busiestDay">{{ i18n.ts._annualRecap.busiestDay }}: {{ stats.busiestDay.month }}/{{ stats.busiestDay.day }} ×{{ stats.busiestDay.count }}</div>
					<div v-if="mostActiveHour">{{ i18n.ts._annualRecap.mostActiveHour }}: {{ i18n.tsx._annualRecap.mostActiveHourValue({ hour: mostActiveHour.hour, count: mostActiveHour.count }) }}</div>
					<div v-if="stats.tag">{{ i18n.ts._annualRecap.topTag }}: #{{ stats.tag.name }} ×{{ stats.tag.count }}</div>
					<div v-if="stats.reactions.length > 0">{{ i18n.ts._annualRecap.reactionsGiven }}: {{ reactionsText }}</div>
					<div>{{ i18n.ts._annualRecap.totalReceivedReactions }}: {{ stats.totalReceivedReactions }}</div>
					<div v-if="stats.receivedReactions.length > 0">{{ i18n.ts._annualRecap.reactionsReceived }}: {{ receivedReactionsText }}</div>
					<div v-if="stats.mostRenoted">{{ i18n.ts._annualRecap.mostRenoted }}: {{ noteAccessibleText(stats.mostRenoted) }} ×{{ stats.mostRenoted.renoteCount }}</div>
					<div v-if="stats.mostReacted">{{ i18n.ts._annualRecap.mostReacted }}: {{ noteAccessibleText(stats.mostReacted) }} ×{{ stats.mostReacted.reactionCount }}</div>
					<div v-if="stats.mostReplied">{{ i18n.ts._annualRecap.mostReplied }}: {{ noteAccessibleText(stats.mostReplied) }} ×{{ stats.mostReplied.repliesCount }}</div>
				</div>
			</details>
		</div>
	</div>
</SearchMarker>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { miLocalStorage } from '@/local-storage.js';
import { definePage } from '@/page.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const includeFollowersKey = `annualRecapIncludeFollowers:${$i?.id ?? 'unknown'}` as const;
const includeFollowers = ref(miLocalStorage.getItem(includeFollowersKey) === 'true');
const loading = ref(true);
const regenerating = ref(false);
const failed = ref(false);
const generating = ref(false);
const generationFailed = ref(false);
const imageRegenerateRequested = ref(false);
const sharing = ref(false);
const recap = ref<Misskey.entities.IAnnualRecapResponse | null>(null);
let loadGeneration = 0;

onBeforeUnmount(() => {
	loadGeneration += 1;
});

const stats = computed(() => recap.value?.stats ?? null);
const image = computed(() => recap.value?.image ?? null);
const available = computed(() => recap.value?.available ?? false);
const year = computed(() => recap.value == null ? new Date().getUTCFullYear() : new Date(recap.value.asOf).getUTCFullYear());
const hourlyPosts = computed(() => stats.value?.hourlyPosts ?? Array<number>(24).fill(0));
const mostActiveHour = computed(() => {
	let hour = -1;
	let count = 0;
	for (const [index, value] of hourlyPosts.value.entries()) {
		if (value > count) {
			hour = index;
			count = value;
		}
	}
	return hour < 0 ? null : { hour, count };
});
const hasActivity = computed(() => stats.value != null && (stats.value.notesCount > 0 || stats.value.reactions.length > 0 || stats.value.totalReceivedReactions > 0));
const fileName = computed(() => `annual-recap-${year.value}.png`);
const imagePreviewUrl = computed(() => image.value?.file?.url ?? image.value?.previewDataUrl ?? '');
const downloadHref = computed(() => image.value?.downloadUrl ?? image.value?.previewDataUrl ?? '');

type RecapStats = NonNullable<Misskey.entities.IAnnualRecapResponse['stats']>;
type RecapNote = NonNullable<RecapStats['mostRenoted']>;

const monthlyPostsText = computed(() => stats.value?.months.map((count, index) => `${index + 1}: ${count}`).join(', ') ?? '');
const hourlyPostsText = computed(() => stats.value?.hourlyPosts.map((count, index) => `${index}: ${count}`).join(', ') ?? '');
const reactionsText = computed(() => stats.value?.reactions.map(reaction => `${reaction.name} ×${reaction.count}`).join(', ') ?? '');
const receivedReactionsText = computed(() => stats.value?.receivedReactions.map(reaction => `${reaction.name} ×${reaction.count}`).join(', ') ?? '');
const imageAlt = computed(() => {
	if (stats.value == null) return i18n.ts._annualRecap.title;
	return `${i18n.ts._annualRecap.title} ${year.value}: ${i18n.ts._annualRecap.posts} ${stats.value.notesCount}, ${i18n.ts._annualRecap.activeDays} ${stats.value.activeDays}, ${i18n.ts._annualRecap.longestStreak} ${stats.value.longestStreak}`;
});

function noteAccessibleText(note: RecapNote): string {
	const source = note.cw ?? note.text ?? '';
	const text = source.replace(/\s+/g, ' ').trim();
	return text === '' ? i18n.ts._annualRecap.noTextContent : text;
}

async function load(regenerateStats = false) {
	const generation = ++loadGeneration;
	if (regenerateStats) {
		regenerating.value = true;
	} else {
		loading.value = true;
	}
	failed.value = false;
	try {
		const res = await misskeyApi('i/annual-recap', {
			includeFollowers: includeFollowers.value,
			regenerate: regenerateStats,
			timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		});
		if (generation !== loadGeneration) return;
		recap.value = res;
		generationFailed.value = false;
	} catch (err) {
		if (generation === loadGeneration) {
			if (regenerateStats && recap.value != null) {
				const generationInProgress = err != null && typeof err === 'object' && (err as { code?: unknown }).code === 'ANNUAL_RECAP_GENERATION_IN_PROGRESS';
				await os.alert({
					type: 'error',
					text: generationInProgress ? i18n.ts._annualRecap.generationInProgress : i18n.ts._annualRecap.loadFailed,
				});
			} else {
				failed.value = true;
			}
		}
	} finally {
		if (generation === loadGeneration) {
			loading.value = false;
			regenerating.value = false;
		}
	}
}

async function regenerate() {
	if (loading.value || regenerating.value || generating.value) return;
	await load(true);
}

async function generateServerImage(regenerateImage = false) {
	if (loading.value || regenerating.value || generating.value) return;
	const generation = loadGeneration;
	imageRegenerateRequested.value = regenerateImage;
	generating.value = true;
	generationFailed.value = false;
	try {
		const res = await misskeyApi('i/annual-recap', {
			includeFollowers: includeFollowers.value,
			generateImage: true,
			regenerateImage,
			timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		});
		if (generation !== loadGeneration) return;
		recap.value = res;
	} catch (err) {
		if (generation === loadGeneration) {
			generationFailed.value = true;
			const generationInProgress = err != null && typeof err === 'object' && (err as { code?: unknown }).code === 'ANNUAL_RECAP_IMAGE_GENERATION_IN_PROGRESS';
			await os.alert({
				type: 'error',
				text: generationInProgress ? i18n.ts._annualRecap.imageGenerationInProgress : i18n.ts._annualRecap.generateFailed,
			});
		}
	} finally {
		if (generation === loadGeneration) generating.value = false;
	}
}

async function share() {
	const recapImage = image.value;
	if (recapImage == null || recapImage.stale || sharing.value) return;
	const shareGeneration = loadGeneration;
	sharing.value = true;
	try {
		let file = recapImage.file;
		if (file == null) {
			// 生成直後の画像はまだドライブに保存されていないため、共有時に保存する
			const res = await misskeyApi('i/annual-recap', {
				includeFollowers: includeFollowers.value,
				commitImage: true,
				previewHash: recapImage.previewHash,
				timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			});
			if (shareGeneration !== loadGeneration) {
				if (res.image?.file != null) {
					await misskeyApi('drive/files/delete', { fileId: res.image.file.id }).catch(() => undefined);
				}
				return;
			}
			recap.value = res;
			if (res.image == null || res.image.file == null) return;
			if (res.image.stale) {
				await os.alert({
					type: 'warning',
					text: i18n.ts._annualRecap.imageOutdated,
				});
				return;
			}
			file = res.image.file;
		}
		await os.post({
			initialText: i18n.tsx._annualRecap.shareText({ year: year.value }),
			initialFiles: [file],
			instant: true,
		});
	} catch (err) {
		if (shareGeneration === loadGeneration) {
			const previewOutdated = err != null && typeof err === 'object' && (err as { code?: unknown }).code === 'ANNUAL_RECAP_IMAGE_PREVIEW_OUTDATED';
			await os.alert({
				type: 'error',
				text: previewOutdated ? i18n.ts._annualRecap.imageOutdated : i18n.ts._annualRecap.shareFailed,
			});
			if (previewOutdated) await load();
		}
	} finally {
		sharing.value = false;
	}
}

watch(includeFollowers, value => {
	try {
		miLocalStorage.setItem(includeFollowersKey, value ? 'true' : 'false');
	} catch {
		// 保存に失敗しても現在の画面だけは切り替える
	}
	load();
});

load();

definePage(() => ({
	title: i18n.ts._annualRecap.title,
	icon: 'ti ti-gift',
}));
</script>

<style lang="scss" module>
.controls {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
}

.generatedAt {
	color: var(--MI_THEME-fgTransparentWeak);
	font-size: 90%;
}

.state {
	display: grid;
	place-items: center;
	gap: 10px;
	padding: 32px 0;
	color: var(--MI_THEME-fgTransparentWeak);
}

.preview {
	display: block;
	width: min(100%, 960px);
	height: auto;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
}

.actions {
	display: flex;
	flex-wrap: wrap;
	gap: 10px;
}

.download {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 8px 16px;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-buttonBg);
	color: var(--MI_THEME-fg);
	text-decoration: none;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.generateFirst {
	display: flex;
	padding: 24px 0;
}

.textSummary {
	max-width: 960px;
	padding: 10px 12px;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.textSummaryBody {
	display: grid;
	gap: 6px;
	margin-top: 8px;
	overflow-wrap: anywhere;
	font-size: 90%;
}
</style>
