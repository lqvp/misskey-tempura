<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker path="/settings/annual-recap" :label="i18n.ts._annualRecap.title" :keywords="['recap', 'year', 'share']" icon="ti ti-gift">
	<div class="_gaps_m">
		<MkInfo>{{ i18n.ts._annualRecap.description }}</MkInfo>

		<MkSwitch v-model="includeFollowers" :disabled="loading">
			<template #label>{{ i18n.ts._annualRecap.includeFollowers }}</template>
		</MkSwitch>
		<MkInfo v-if="includeFollowers" warn>{{ i18n.ts._annualRecap.includeFollowersWarning }}</MkInfo>

		<div v-if="loading" :class="$style.state">
			<MkLoading/>
			<div>{{ i18n.ts._annualRecap.loading }}</div>
		</div>

		<div v-else-if="failed" class="_gaps_s">
			<MkInfo warn>{{ i18n.ts._annualRecap.loadFailed }}</MkInfo>
			<div><MkButton @click="load">{{ i18n.ts._annualRecap.retry }}</MkButton></div>
		</div>

		<MkResult v-else-if="!available" type="empty" :text="i18n.ts._annualRecap.unavailable"/>
		<MkResult v-else-if="stats == null || !hasActivity" type="empty" :text="i18n.ts._annualRecap.empty"/>

		<div v-else class="_gaps_m">
			<div v-if="generating" :class="$style.state">
				<MkLoading/>
				<div>{{ i18n.ts._annualRecap.generating }}</div>
			</div>
			<div v-else-if="generationFailed" class="_gaps_s">
				<MkInfo warn>{{ i18n.ts._annualRecap.generateFailed }}</MkInfo>
				<div><MkButton @click="generateImage()">{{ i18n.ts._annualRecap.retry }}</MkButton></div>
			</div>
			<template v-else-if="imageUrl">
				<img :class="$style.preview" :src="imageUrl" :alt="imageAlt">
				<div :class="$style.actions">
					<MkButton primary :disabled="sharing" @click="share">
						<i class="ti ti-share"></i> {{ sharing ? i18n.ts.uploading : i18n.ts._annualRecap.share }}
					</MkButton>
					<a class="_button" :class="$style.download" :href="imageUrl" :download="fileName">
						<i class="ti ti-download"></i> {{ i18n.ts._annualRecap.download }}
					</a>
				</div>
			</template>
			<details v-if="stats" :class="$style.textSummary">
				<summary>{{ i18n.ts._annualRecap.textSummary }}</summary>
				<div :class="$style.textSummaryBody">
					<div>{{ i18n.ts._annualRecap.posts }}: {{ stats.notesCount }}</div>
					<div>{{ i18n.ts._annualRecap.activeDays }}: {{ stats.activeDays }}</div>
					<div>{{ i18n.ts._annualRecap.longestStreak }}: {{ stats.longestStreak }}</div>
					<div>{{ i18n.ts._annualRecap.monthlyPosts }}: {{ monthlyPostsText }}</div>
					<div v-if="stats.tag">{{ i18n.ts._annualRecap.topTag }}: #{{ stats.tag.name }} ×{{ stats.tag.count }}</div>
					<div v-if="stats.reactions.length > 0">{{ i18n.ts._annualRecap.reactionsGiven }}: {{ reactionsText }}</div>
					<div v-if="stats.mostRenoted">{{ i18n.ts._annualRecap.mostRenoted }}: {{ noteAccessibleText(stats.mostRenoted) }} ×{{ stats.mostRenoted.renoteCount }}</div>
					<div v-if="stats.mostReacted">{{ i18n.ts._annualRecap.mostReacted }}: {{ noteAccessibleText(stats.mostReacted) }} ×{{ stats.mostReacted.reactionCount }}</div>
				</div>
			</details>
		</div>
	</div>
</SearchMarker>

<div v-if="stats && hasActivity && $i" :class="$style.stage" aria-hidden="true" :inert="true">
	<div ref="captureTarget" :class="$style.card">
		<header :class="$style.cardHeader">
			<div :class="$style.cardTitleRow">
				<i class="ti ti-gift" :class="$style.cardIcon"></i>
				<div>
					<div :class="$style.cardTitle">{{ i18n.ts._annualRecap.title }}</div>
					<div :class="$style.cardYear">{{ year }}</div>
				</div>
			</div>
			<div :class="$style.cardAccount">
				<MkAvatar :class="$style.cardAvatar" :user="$i" :link="false" :preview="false"/>
				<div :class="$style.cardAccountText">
					<MkUserName :user="$i" :class="$style.cardName"/>
					<MkAcct :user="$i" :class="$style.cardAcct"/>
				</div>
			</div>
		</header>

		<section :class="$style.metrics">
			<div :class="$style.metric">
				<div :class="$style.metricValue">{{ stats.notesCount }}</div>
				<div :class="$style.metricLabel">{{ i18n.ts._annualRecap.posts }}</div>
			</div>
			<div :class="$style.metric">
				<div :class="$style.metricValue">{{ stats.activeDays }}</div>
				<div :class="$style.metricLabel">{{ i18n.ts._annualRecap.activeDays }}</div>
			</div>
			<div :class="$style.metric">
				<div :class="$style.metricValue">{{ stats.longestStreak }}</div>
				<div :class="$style.metricLabel">{{ i18n.ts._annualRecap.longestStreak }}</div>
			</div>
		</section>

		<section :class="$style.cardSection">
			<h2 :class="$style.sectionTitle">{{ i18n.ts._annualRecap.monthlyPosts }}</h2>
			<div :class="$style.chart">
				<div v-for="(count, index) in stats.months" :key="index" :class="$style.chartColumn">
					<div :class="$style.chartBarArea"><div :class="[$style.chartBar, { [$style.chartBarEmpty]: count === 0 }]" :style="{ height: `${(count / maxMonthCount) * 100}%` }"></div></div>
					<div :class="$style.chartMonth">{{ index + 1 }}</div>
				</div>
			</div>
		</section>

		<div :class="$style.rankings">
			<section v-if="stats.tag" :class="$style.cardSection">
				<h2 :class="$style.sectionTitle">{{ i18n.ts._annualRecap.topTag }}</h2>
				<div :class="$style.tag">#{{ stats.tag.name }}</div>
			</section>
			<section v-if="stats.reactions.length > 0" :class="$style.cardSection">
				<h2 :class="$style.sectionTitle">{{ i18n.ts._annualRecap.reactionsGiven }}</h2>
				<div :class="$style.reactionList">
					<div v-for="reaction in stats.reactions" :key="reaction.name" :class="$style.reactionItem">
						<MkReactionIcon :reaction="reaction.name" :class="$style.reactionIcon"/>
						<span>×{{ reaction.count }}</span>
					</div>
				</div>
			</section>
		</div>

		<section v-if="stats.mostRenoted" :class="$style.cardSection">
			<h2 :class="$style.sectionTitle">
				{{ i18n.ts._annualRecap.mostRenoted }}
				<span :class="$style.sectionCount">×{{ stats.mostRenoted.renoteCount }}</span>
			</h2>
			<AnnualRecapNote :note="stats.mostRenoted"/>
		</section>
		<section v-if="stats.mostReacted" :class="$style.cardSection">
			<h2 :class="$style.sectionTitle">
				{{ i18n.ts._annualRecap.mostReacted }}
				<span :class="$style.sectionCount">×{{ stats.mostReacted.reactionCount }}</span>
			</h2>
			<AnnualRecapNote :note="stats.mostReacted"/>
		</section>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import AnnualRecapNote from './annual-recap-note.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkReactionIcon from '@/components/MkReactionIcon.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { miLocalStorage } from '@/local-storage.js';
import { definePage } from '@/page.js';
import * as os from '@/os.js';
import { captureElementAsPng } from '@/utility/capture-element.js';
import { uploadFile } from '@/utility/drive.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const includeFollowersKey = `annualRecapIncludeFollowers:${$i?.id ?? 'unknown'}` as const;
const includeFollowers = ref(miLocalStorage.getItem(includeFollowersKey) === 'true');
const loading = ref(true);
const failed = ref(false);
const generating = ref(false);
const generationFailed = ref(false);
const sharing = ref(false);
const recap = ref<Misskey.entities.IAnnualRecapResponse | null>(null);
const imageUrl = ref<string | null>(null);
const imageBlob = ref<Blob | null>(null);
const captureTarget = useTemplateRef('captureTarget');
let loadGeneration = 0;

const stats = computed(() => recap.value?.stats ?? null);
const available = computed(() => recap.value?.available ?? false);
const year = computed(() => recap.value == null ? new Date().getUTCFullYear() : new Date(recap.value.asOf).getUTCFullYear());
const maxMonthCount = computed(() => Math.max(1, ...(stats.value?.months ?? [1])));
const hasActivity = computed(() => stats.value != null && (stats.value.notesCount > 0 || stats.value.reactions.length > 0));
const fileName = computed(() => `annual-recap-${year.value}.png`);

type RecapStats = NonNullable<Misskey.entities.IAnnualRecapResponse['stats']>;
type RecapNote = NonNullable<RecapStats['mostRenoted']>;

const monthlyPostsText = computed(() => stats.value?.months.map((count, index) => `${index + 1}: ${count}`).join(', ') ?? '');
const reactionsText = computed(() => stats.value?.reactions.map(reaction => `${reaction.name} ×${reaction.count}`).join(', ') ?? '');
const imageAlt = computed(() => {
	if (stats.value == null) return i18n.ts._annualRecap.title;
	return `${i18n.ts._annualRecap.title} ${year.value}: ${i18n.ts._annualRecap.posts} ${stats.value.notesCount}, ${i18n.ts._annualRecap.activeDays} ${stats.value.activeDays}, ${i18n.ts._annualRecap.longestStreak} ${stats.value.longestStreak}`;
});

function noteAccessibleText(note: RecapNote): string {
	const source = note.cw ?? note.text ?? '';
	const text = source.replace(/\s+/g, ' ').trim();
	return text === '' ? i18n.ts._annualRecap.noTextContent : text;
}

function clearImage() {
	if (imageUrl.value != null) URL.revokeObjectURL(imageUrl.value);
	imageUrl.value = null;
	imageBlob.value = null;
}

async function generateImage(generation = loadGeneration) {
	if (captureTarget.value == null) return;
	generating.value = true;
	generationFailed.value = false;
	clearImage();
	try {
		await nextTick();
		await window.document.fonts.ready;
		if (generation !== loadGeneration) return;
		const blob = await captureElementAsPng(captureTarget.value);
		if (generation !== loadGeneration) return;
		imageBlob.value = blob;
		imageUrl.value = URL.createObjectURL(blob);
	} catch {
		if (generation === loadGeneration) generationFailed.value = true;
	} finally {
		if (generation === loadGeneration) generating.value = false;
	}
}

async function load() {
	const generation = ++loadGeneration;
	loading.value = true;
	failed.value = false;
	generationFailed.value = false;
	clearImage();
	try {
		const res = await misskeyApi('i/annual-recap', {
			includeFollowers: includeFollowers.value,
		});
		if (generation !== loadGeneration) return;
		recap.value = res;
		loading.value = false;
		if (res.available && res.stats != null && (res.stats.notesCount > 0 || res.stats.reactions.length > 0)) {
			await nextTick();
			await generateImage(generation);
		}
	} catch {
		if (generation === loadGeneration) {
			loading.value = false;
			failed.value = true;
		}
	}
}

async function share() {
	if (imageBlob.value == null || sharing.value) return;
	const shareGeneration = loadGeneration;
	sharing.value = true;
	try {
		const caption = i18n.tsx._annualRecap.imageCaption({ year: year.value }).slice(0, 512);
		const upload = uploadFile(imageBlob.value, {
			name: fileName.value,
			caption,
			isSensitive: includeFollowers.value,
		});
		const file = await upload.filePromise;
		if (shareGeneration !== loadGeneration) {
			await misskeyApi('drive/files/delete', { fileId: file.id }).catch(() => undefined);
			return;
		}
		await os.post({
			initialText: i18n.tsx._annualRecap.shareText({ year: year.value }),
			initialFiles: [file],
			instant: true,
		});
	} catch {
		if (shareGeneration === loadGeneration) {
			await os.alert({
				type: 'error',
				text: i18n.ts._annualRecap.shareFailed,
			});
		}
	} finally {
		sharing.value = false;
	}
}

watch(includeFollowers, value => {
	try {
		miLocalStorage.setItem(includeFollowersKey, value ? 'true' : 'false');
	} catch {
		// 保存に失敗しても、現在の画面に残る限定公開画像は必ず破棄する
	}
	load();
});

onBeforeUnmount(() => {
	loadGeneration++;
	clearImage();
});

load();

definePage(() => ({
	title: i18n.ts._annualRecap.title,
	icon: 'ti ti-gift',
}));
</script>

<style lang="scss" module>
.state {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	padding: 32px;
}

.preview {
	display: block;
	width: min(100%, 540px);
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

.textSummary {
	max-width: 540px;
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

.stage {
	position: fixed;
	top: 0;
	left: -10000px;
	width: 540px;
	pointer-events: none;
}

.card {
	width: 540px;
	padding: 22px;
	background: var(--MI_THEME-bg);
	color: var(--MI_THEME-fg);
	border: solid 1px var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	font-family: inherit;
}

.cardHeader {
	padding: 18px;
	border-radius: var(--MI-radius);
	background: linear-gradient(135deg, var(--MI_THEME-accentedBg), color-mix(in srgb, var(--MI_THEME-accent) 22%, var(--MI_THEME-panel)));
}

.cardTitleRow {
	display: flex;
	align-items: center;
	gap: 12px;
}

.cardIcon {
	color: var(--MI_THEME-accent);
	font-size: 190%;
}

.cardTitle {
	font-size: 130%;
	font-weight: bold;
}

.cardYear {
	font-size: 240%;
	font-weight: 900;
	line-height: 1.1;
}

.cardAccount {
	display: flex;
	align-items: center;
	gap: 10px;
	margin-top: 18px;
}

.cardAvatar {
	width: 46px;
	height: 46px;
}

.cardAccountText {
	min-width: 0;
}

.cardName {
	display: block;
	font-weight: bold;
}

.cardAcct {
	display: block;
	overflow: hidden;
	color: color-mix(in srgb, var(--MI_THEME-fg) 65%, transparent);
	font-size: 84%;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.metrics {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 10px;
	margin-top: 14px;
}

.metric {
	padding: 14px 10px;
	text-align: center;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.metricValue {
	font-size: 180%;
	font-weight: 900;
}

.metricLabel {
	margin-top: 2px;
	color: color-mix(in srgb, var(--MI_THEME-fg) 65%, transparent);
	font-size: 78%;
}

.cardSection {
	margin-top: 16px;
}

.sectionTitle {
	margin: 0 0 8px;
	font-size: 90%;
}

.sectionCount {
	margin-left: 6px;
	padding: 2px 7px;
	color: var(--MI_THEME-accent);
	font-size: 82%;
	font-weight: bold;
	background: var(--MI_THEME-accentedBg);
	border-radius: 999px;
	vertical-align: 1px;
}

.chart {
	display: grid;
	grid-template-columns: repeat(12, 1fr);
	align-items: end;
	gap: 5px;
	height: 105px;
	padding: 10px 10px 6px;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.chartColumn {
	display: flex;
	flex-direction: column;
	align-items: center;
	height: 100%;
}

.chartBarArea {
	display: flex;
	align-items: end;
	width: 100%;
	flex: 1;
}

.chartBar {
	width: 100%;
	min-height: 3px;
	border-radius: 4px 4px 0 0;
	background: var(--MI_THEME-accent);
}

.chartBarEmpty {
	min-height: 0;
}

.chartMonth {
	margin-top: 4px;
	color: color-mix(in srgb, var(--MI_THEME-fg) 60%, transparent);
	font-size: 68%;
}

.rankings {
	display: grid;
	grid-template-columns: 1fr 1.4fr;
	gap: 12px;
}

.tag {
	padding: 12px;
	overflow: hidden;
	color: var(--MI_THEME-hashtag);
	font-weight: bold;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
	text-overflow: ellipsis;
	white-space: nowrap;
}

.reactionList {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.reactionItem {
	display: flex;
	align-items: center;
	gap: 5px;
	padding: 6px 9px;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
	font-size: 84%;
}

.reactionIcon {
	font-size: 125%;
}
</style>
