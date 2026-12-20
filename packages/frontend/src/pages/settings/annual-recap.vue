<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker path="/settings/annual-recap" :label="i18n.ts._annualRecap.title" :keywords="['recap', 'year', 'share']" icon="ti ti-gift">
	<div class="_gaps_m">
		<MkInfo>{{ i18n.ts._annualRecap.description }}</MkInfo>

		<div :class="$style.controls">
			<MkSwitch v-model="includeFollowers" :disabled="loading || regenerating || generating">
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
			<div v-else-if="generationFailed" class="_gaps_s">
				<MkInfo warn>{{ i18n.ts._annualRecap.generateFailed }}</MkInfo>
				<div><MkButton :disabled="loading || regenerating" @click="generateImage()">{{ i18n.ts._annualRecap.retry }}</MkButton></div>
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

		<div :class="$style.cardBody">
			<div :class="$style.cardTop">
				<aside :class="$style.sideColumn">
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
						<div :class="$style.metric">
							<div :class="$style.metricValue">{{ stats.totalReceivedReactions }}</div>
							<div :class="$style.metricLabel">{{ i18n.ts._annualRecap.reactionsReceived }}</div>
						</div>
					</section>

					<section :class="[$style.cardSection, $style.monthlySection]">
						<h2 :class="$style.sectionTitle">{{ i18n.ts._annualRecap.monthlyPosts }}</h2>
						<div :class="$style.chart">
							<div v-for="(count, index) in stats.months" :key="index" :class="$style.chartColumn">
								<div :class="$style.chartBarArea"><div :class="[$style.chartBar, { [$style.chartBarEmpty]: count === 0 }]" :style="{ height: `${(count / maxMonthCount) * 100}%` }"></div></div>
								<div :class="$style.chartMonth">{{ index + 1 }}</div>
							</div>
						</div>
					</section>
				</aside>

				<main :class="$style.activityColumn">
					<div v-if="stats.reactions.length > 0 || stats.receivedReactions.length > 0" :class="$style.reactionColumns">
						<section v-if="stats.reactions.length > 0" :class="[$style.cardSection, $style.reactionSection]">
							<h2 :class="$style.sectionTitle">{{ i18n.ts._annualRecap.reactionsGiven }}</h2>
							<div :class="$style.reactionList">
								<div v-for="reaction in stats.reactions" :key="reaction.name" :class="$style.reactionItem">
									<MkReactionIcon :reaction="reaction.name" :class="$style.reactionIcon"/>
									<span>×{{ reaction.count }}</span>
								</div>
							</div>
						</section>
						<section v-if="stats.receivedReactions.length > 0" :class="[$style.cardSection, $style.reactionSection]">
							<h2 :class="$style.sectionTitle">{{ i18n.ts._annualRecap.reactionsReceived }}</h2>
							<div :class="$style.reactionList">
								<div v-for="reaction in stats.receivedReactions" :key="reaction.name" :class="$style.reactionItem">
									<MkReactionIcon :reaction="reaction.name" :class="$style.reactionIcon"/>
									<span>×{{ reaction.count }}</span>
								</div>
							</div>
						</section>
					</div>

					<section :class="[$style.cardSection, $style.hourlySection]">
						<h2 :class="$style.sectionTitle">{{ i18n.ts._annualRecap.hourlyPosts }}</h2>
						<div :class="$style.hourlyChart">
							<div v-for="(count, index) in hourlyPosts" :key="index" :class="$style.hourlyColumn">
								<div :class="$style.hourlyBarArea"><div :class="[$style.hourlyBar, { [$style.hourlyBarEmpty]: count === 0 }]" :style="{ height: `${(count / maxHourlyCount) * 100}%` }"></div></div>
								<div :class="$style.hourLabel">{{ index % 6 === 0 || index === 23 ? index : '' }}</div>
							</div>
						</div>
					</section>

					<div v-if="stats.busiestDay || stats.tag || mostActiveHour" :class="$style.factList">
						<section v-if="stats.busiestDay" :class="[$style.cardSection, $style.fact]">
							<h2 :class="$style.factLabel">{{ i18n.ts._annualRecap.busiestDay }}</h2>
							<div :class="$style.factValue">{{ stats.busiestDay.month }}/{{ stats.busiestDay.day }} <span>×{{ stats.busiestDay.count }}</span></div>
						</section>
						<section v-if="mostActiveHour" :class="[$style.cardSection, $style.fact]">
							<h2 :class="$style.factLabel">{{ i18n.ts._annualRecap.mostActiveHour }}</h2>
							<div :class="$style.factValue">{{ i18n.tsx._annualRecap.mostActiveHourValue({ hour: mostActiveHour.hour, count: mostActiveHour.count }) }}</div>
						</section>
						<section v-if="stats.tag" :class="[$style.cardSection, $style.fact]">
							<h2 :class="$style.factLabel">{{ i18n.ts._annualRecap.topTag }}</h2>
							<div :class="[$style.factValue, $style.tagValue]">#{{ stats.tag.name }} <span>×{{ stats.tag.count }}</span></div>
						</section>
					</div>
				</main>
			</div>

			<div v-if="hasHighlights" :class="$style.highlights">
				<section v-if="stats.mostRenoted" :class="[$style.cardSection, $style.highlight]">
					<h2 :class="$style.sectionTitle">
						{{ i18n.ts._annualRecap.mostRenoted }}
						<span :class="$style.sectionCount">×{{ stats.mostRenoted.renoteCount }}</span>
					</h2>
					<AnnualRecapNote :note="stats.mostRenoted" compact :class="$style.highlightNote"/>
				</section>
				<section v-if="stats.mostReacted" :class="[$style.cardSection, $style.highlight]">
					<h2 :class="$style.sectionTitle">
						{{ i18n.ts._annualRecap.mostReacted }}
						<span :class="$style.sectionCount">×{{ stats.mostReacted.reactionCount }}</span>
					</h2>
					<AnnualRecapNote :note="stats.mostReacted" compact :class="$style.highlightNote"/>
				</section>
				<section v-if="stats.mostReplied" :class="[$style.cardSection, $style.highlight]">
					<h2 :class="$style.sectionTitle">
						{{ i18n.ts._annualRecap.mostReplied }}
						<span :class="$style.sectionCount">×{{ stats.mostReplied.repliesCount }}</span>
					</h2>
					<AnnualRecapNote :note="stats.mostReplied" compact :class="$style.highlightNote"/>
				</section>
			</div>
		</div>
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
const regenerating = ref(false);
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
const hourlyPosts = computed(() => stats.value?.hourlyPosts ?? Array<number>(24).fill(0));
const maxHourlyCount = computed(() => Math.max(1, ...hourlyPosts.value));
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
const hasHighlights = computed(() => stats.value != null && (stats.value.mostRenoted != null || stats.value.mostReacted != null || stats.value.mostReplied != null));
const fileName = computed(() => `annual-recap-${year.value}.png`);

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
		await nextTick();
		if (generation !== loadGeneration) return;
		const blob = await captureElementAsPng(captureTarget.value, 1280);
		if (generation !== loadGeneration) return;
		imageBlob.value = blob;
		imageUrl.value = URL.createObjectURL(blob);
	} catch {
		if (generation === loadGeneration) generationFailed.value = true;
	} finally {
		if (generation === loadGeneration) generating.value = false;
	}
}

async function load(regenerateStats = false) {
	const generation = ++loadGeneration;
	if (regenerateStats) {
		regenerating.value = true;
	} else {
		loading.value = true;
		clearImage();
	}
	failed.value = false;
	try {
		const res = await misskeyApi('i/annual-recap', {
			includeFollowers: includeFollowers.value,
			regenerate: regenerateStats,
			timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		});
		if (generation !== loadGeneration) return;
		clearImage();
		recap.value = res;
		generationFailed.value = false;
		if (res.available && res.stats != null && (res.stats.notesCount > 0 || res.stats.reactions.length > 0 || res.stats.totalReceivedReactions > 0)) {
			await nextTick();
			await generateImage(generation);
		}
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
.controls {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 12px;
}

.generatedAt {
	color: color-mix(in srgb, var(--MI_THEME-fg) 65%, transparent);
	font-size: 85%;
}

.state {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	padding: 32px;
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

.stage {
	position: fixed;
	top: 0;
	left: -10000px;
	width: 1280px;
	pointer-events: none;
}

.card {
	display: flex;
	flex-direction: column;
	box-sizing: border-box;
	width: 1280px;
	height: 720px;
	padding: 24px;
	overflow: hidden;
	background: var(--MI_THEME-bg);
	color: var(--MI_THEME-fg);
	border: solid 1px var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	font-family: inherit;
}

.cardHeader {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 18px;
	padding: 16px 18px;
	border-radius: var(--MI-radius);
	background: linear-gradient(135deg, var(--MI_THEME-accentedBg), color-mix(in srgb, var(--MI_THEME-accent) 22%, var(--MI_THEME-panel)));
	flex-shrink: 0;
}

.cardTitleRow {
	display: flex;
	align-items: center;
	gap: 12px;
	min-width: 0;
}

.cardIcon {
	flex-shrink: 0;
	color: var(--MI_THEME-accent);
	font-size: 190%;
}

.cardTitle {
	font-size: 118%;
	font-weight: bold;
}

.cardYear {
	font-size: 220%;
	font-weight: 900;
	line-height: 1.05;
}

.cardAccount {
	display: flex;
	align-items: center;
	gap: 10px;
	min-width: 0;
}

.cardAvatar {
	width: 46px;
	height: 46px;
	flex-shrink: 0;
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

.cardBody {
	display: flex;
	flex-direction: column;
	gap: 14px;
	flex: 1;
	min-height: 0;
	margin-top: 16px;
}

.cardTop {
	display: grid;
	grid-template-columns: 360px minmax(0, 1fr);
	gap: 16px;
	flex: 1;
	min-height: 0;
}

.sideColumn,
.activityColumn {
	display: flex;
	flex-direction: column;
	gap: 12px;
	min-width: 0;
	min-height: 0;
}

.monthlySection {
	display: flex;
	flex: 1;
	flex-direction: column;
	min-height: 0;
}

.metrics {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 8px;
	flex-shrink: 0;
}

.metric {
	padding: 10px 8px;
	text-align: center;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.metricValue {
	font-size: 150%;
	font-weight: 900;
	line-height: 1.15;
}

.metricLabel {
	margin-top: 2px;
	overflow: hidden;
	color: color-mix(in srgb, var(--MI_THEME-fg) 65%, transparent);
	font-size: 70%;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.cardSection {
	min-width: 0;
}

.sectionTitle {
	margin: 0 0 6px;
	overflow: hidden;
	font-size: 78%;
	text-overflow: ellipsis;
	white-space: nowrap;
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
	grid-template-columns: repeat(12, minmax(0, 1fr));
	align-items: end;
	gap: 5px;
	flex: 1;
	min-height: 120px;
	padding: 10px 10px 6px;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.chartColumn {
	display: flex;
	flex-direction: column;
	align-items: center;
	height: 100%;
	min-width: 0;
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

.factList {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
	gap: 8px;
	flex-shrink: 0;
}

.fact {
	padding: 9px 11px;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.factLabel {
	margin: 0 0 2px;
	color: color-mix(in srgb, var(--MI_THEME-fg) 65%, transparent);
	font-size: 70%;
	font-weight: normal;
}

.factValue {
	overflow: hidden;
	font-size: 105%;
	font-weight: bold;
	text-overflow: ellipsis;
	white-space: nowrap;

	span {
		color: var(--MI_THEME-accent);
	}
}

.tagValue {
	color: var(--MI_THEME-hashtag);
}

.reactionColumns {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
	gap: 12px;
	flex-shrink: 0;
}

.reactionSection {
	padding: 10px 11px;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.reactionList {
	display: flex;
	flex-wrap: wrap;
	gap: 5px;
}

.reactionItem {
	display: flex;
	align-items: center;
	gap: 5px;
	padding: 5px 7px;
	background: var(--MI_THEME-accentedBg);
	border-radius: var(--MI-radius);
	font-size: 80%;
}

.reactionIcon {
	font-size: 120%;
}

.hourlySection {
	display: flex;
	flex: 1;
	flex-direction: column;
	min-height: 0;
	padding: 10px 11px;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.hourlyChart {
	display: grid;
	grid-template-columns: repeat(24, minmax(0, 1fr));
	align-items: end;
	gap: 3px;
	flex: 1;
	min-height: 72px;
}

.hourlyColumn {
	display: flex;
	flex-direction: column;
	align-items: center;
	height: 100%;
	min-width: 0;
}

.hourlyBarArea {
	display: flex;
	align-items: end;
	width: 100%;
	flex: 1;
}

.hourlyBar {
	width: 100%;
	min-height: 3px;
	border-radius: 4px 4px 0 0;
	background: var(--MI_THEME-accent);
}

.hourlyBarEmpty {
	min-height: 0;
}

.hourLabel {
	margin-top: 4px;
	min-height: 1em;
	color: color-mix(in srgb, var(--MI_THEME-fg) 60%, transparent);
	font-size: 68%;
}

.highlights {
	display: flex;
	gap: 12px;
	height: 252px;
	flex-shrink: 0;
	min-height: 0;
}

.highlight {
	display: flex;
	flex: 1 1 0;
	flex-direction: column;
	min-width: 0;
	min-height: 0;
}

.highlightNote {
	flex: 1;
	min-height: 0;
	overflow: hidden;
}
</style>
