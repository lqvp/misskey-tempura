<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :actions="headerActions" :tabs="headerTabs">
	<div class="_spacer" style="--MI_SPACER-w: 760px; --MI_SPACER-min: 20px;">
		<div class="_gaps">
			<MkInfo>
				{{ i18n.ts._reactionStats.reactionStatsDescription }}
			</MkInfo>

			<div v-if="fetching && stats == null" class="_panel" :class="$style.statePanel">
				<MkLoading/>
			</div>

			<MkResult v-else-if="fetchError" type="error" :text="i18n.ts._reactionStats.failedToLoad">
				<MkButton inline primary @click="fetchStats"><i class="ti ti-reload"></i> {{ i18n.ts.retry }}</MkButton>
			</MkResult>

			<MkResult v-else-if="stats != null && stats.items.length === 0" type="empty" :text="i18n.ts._reactionStats.noReactions"/>

			<template v-else-if="stats != null">
				<section class="_panel" :class="$style.summaryPanel" :aria-label="i18n.ts._reactionStats.summary">
					<div :class="$style.summaryHeader">
						<h2 :class="$style.sectionTitle">{{ i18n.ts._reactionStats.summary }}</h2>
						<div :class="$style.updatedAt">
							{{ i18n.ts._reactionStats.lastUpdated }}: <MkTime :time="stats.generatedAt" mode="detail"/>
						</div>
					</div>
					<dl :class="$style.summaryGrid">
						<div :class="$style.metric">
							<dt>{{ i18n.ts._reactionStats.totalReactions }}</dt>
							<dd>{{ formatNumber(stats.totalCount) }}</dd>
						</div>
						<div :class="$style.metric">
							<dt>{{ i18n.ts._reactionStats.uniqueReactions }}</dt>
							<dd>{{ formatNumber(stats.uniqueCount) }}</dd>
						</div>
						<div v-if="stats.items[0]" :class="$style.metric">
							<dt>{{ i18n.ts._reactionStats.mostUsedReaction }}</dt>
							<dd :class="$style.mostUsed">
								<MkReactionIcon :reaction="stats.items[0].reaction" :emojiUrl="getEmojiUrl(stats.items[0].reaction)" :noStyle="true" :withTooltip="true"/>
								<span>{{ formatNumber(stats.items[0].count) }}</span>
							</dd>
						</div>
					</dl>
				</section>

				<section class="_panel" :class="$style.rankingPanel" :aria-label="viewMode === 'ranking' ? i18n.ts._reactionStats.topReactions : i18n.ts._reactionStats.reactionBreakdown">
					<div :class="$style.viewModeSwitcher" role="group" :aria-label="i18n.ts._reactionStats.displayMode">
						<MkTab v-model="viewMode" :tabs="viewModeTabs"/>
					</div>

					<div :class="$style.rankingHeader">
						<h2 :class="$style.sectionTitle">{{ viewMode === 'ranking' ? i18n.ts._reactionStats.topReactions : i18n.ts._reactionStats.reactionBreakdown }}</h2>
						<div v-if="viewMode === 'ranking' && stats.hiddenTypesCount > 0" :class="$style.hiddenTypes">
							{{ i18n.tsx._reactionStats.hiddenTypes({ count: stats.hiddenTypesCount }) }}
						</div>
					</div>

					<div v-if="viewMode === 'chart'" :class="$style.chartLayout">
						<div :class="$style.chartWrap">
							<canvas ref="chartEl" role="img" :aria-label="i18n.ts._reactionStats.reactionBreakdown"></canvas>
							<div :class="$style.chartCenter" aria-hidden="true">
								<b>{{ formatNumber(stats.totalCount) }}</b>
								<span>{{ i18n.ts._reactionStats.totalReactions }}</span>
							</div>
						</div>
						<ul :class="$style.chartLegend">
							<li v-for="slice in chartSlices" :key="slice.key" :class="$style.chartLegendItem">
								<span :class="$style.chartColor" :style="{ backgroundColor: chartColor(slice) }"></span>
								<span :class="$style.chartLegendIcon">
									<MkReactionIcon v-if="slice.reaction != null" :reaction="slice.reaction" :emojiUrl="getEmojiUrl(slice.reaction)" :noStyle="true" :withTooltip="true"/>
									<i v-else class="ti ti-dots"></i>
								</span>
								<span :class="$style.chartLegendLabel">{{ chartItemLabel(slice) }}</span>
								<span :class="$style.chartLegendNumbers">
									<b>{{ formatNumber(slice.count) }}</b>
									<span>{{ formatNumber(slice.percentage) }}%</span>
								</span>
							</li>
						</ul>
					</div>

					<template v-else>
						<ol :class="$style.rankingList">
							<li v-for="item in stats.items" :key="item.reaction" :class="$style.rankingItem">
								<div :class="$style.rank">{{ item.rank }}</div>
								<div :class="$style.reactionIcon">
									<MkReactionIcon :reaction="item.reaction" :emojiUrl="getEmojiUrl(item.reaction)" :noStyle="true" :withTooltip="true"/>
								</div>
								<div :class="$style.reactionBody">
									<div :class="$style.reactionMeta">
										<span v-if="reactionLabel(item.reaction)" :class="$style.reactionName">{{ reactionLabel(item.reaction) }}</span>
										<span :class="$style.reactionNumbers">
											<b>{{ formatNumber(item.count) }}</b>
											<span>{{ formatNumber(item.percentage) }}%</span>
										</span>
									</div>
									<div :class="$style.bar" aria-hidden="true">
										<div :class="$style.barFill" :style="{ width: `${Math.max(item.percentage, 1)}%` }"></div>
									</div>
								</div>
							</li>
						</ol>

						<div v-if="stats.hiddenTypesCount > 0" :class="$style.loadMore">
							<MkButton inline :wait="fetchingMore" @click="loadMore"><i class="ti ti-chevron-down"></i> {{ i18n.ts.showMore }}</MkButton>
						</div>
					</template>
				</section>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import { Chart } from 'chart.js';
import tinycolor from 'tinycolor2';
import * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { ensureSignin } from '@/i.js';
import { numberFormat } from '@@/js/intl-const.js';
import MkInfo from '@/components/MkInfo.vue';
import MkButton from '@/components/MkButton.vue';
import MkReactionIcon from '@/components/MkReactionIcon.vue';
import MkTab from '@/components/MkTab.vue';
import * as os from '@/os.js';
import { customEmojisMap } from '@/custom-emojis.js';
import { initChart } from '@/utility/init-chart.js';
import { themeManager } from '@/theme.js';
import { store } from '@/store.js';

initChart();

type ReactionChartSlice = {
	key: string;
	index: number;
	reaction: string | null;
	label: string;
	count: number;
	percentage: number;
};

const $i = ensureSignin();

const tab = ref<'user' | 'site'>('user');
const viewMode = ref<'ranking' | 'chart'>('ranking');
const stats = ref<Misskey.entities.ReactionStatsResponse | null>(null);
const fetching = ref(false);
const fetchingMore = ref(false);
const fetchError = ref(false);
const chartEl = useTemplateRef('chartEl');
let chart: Chart | null = null;
let fetchSequence = 0;

const headerActions = computed(() => []);

const headerTabs = computed(() => [{
	key: 'user',
	title: $i.username,
	icon: 'ti ti-user',
}, {
	key: 'site',
	title: i18n.ts.instance,
	icon: 'ti ti-planet',
}]);

const viewModeTabs = computed(() => [{
	key: 'ranking',
	label: i18n.ts._reactionStats.ranking,
	icon: 'ti ti-list-numbers',
}, {
	key: 'chart',
	label: i18n.ts._reactionStats.chart,
	icon: 'ti ti-chart-line',
}]);

const chartSlices = computed<ReactionChartSlice[]>(() => {
	const currentStats = stats.value;
	if (currentStats == null || currentStats.totalCount === 0) return [];

	const slices: ReactionChartSlice[] = currentStats.items.slice(0, 8).map((item, index) => ({
		key: item.reaction,
		index,
		reaction: item.reaction,
		label: reactionLabel(item.reaction) ?? item.reaction,
		count: item.count,
		percentage: Math.round((item.count / currentStats.totalCount) * 1000) / 10,
	}));
	const otherCount = Math.max(currentStats.totalCount - slices.reduce((total, item) => total + item.count, 0), 0);

	if (otherCount > 0) {
		slices.push({
			key: '__other',
			index: slices.length,
			reaction: null,
			label: i18n.ts._reactionStats.otherReactions,
			count: otherCount,
			percentage: Math.round((otherCount / currentStats.totalCount) * 1000) / 10,
		});
	}

	return slices;
});

definePage(() => ({
	title: i18n.ts._reactionStats.reactionStats,
	icon: 'ti ti-chart-bar',
}));

function formatNumber(value: number): string {
	return numberFormat.format(value);
}

function getEmojiUrl(reaction: string): string | undefined {
	if (!reaction.startsWith(':') || !reaction.endsWith(':')) return undefined;
	const [name, host] = reaction.slice(1, -1).split('@');
	if (host != null && host !== '.') return undefined;
	return customEmojisMap.get(name)?.url;
}

function reactionLabel(reaction: string): string | null {
	if (!reaction.startsWith(':') || !reaction.endsWith(':')) return null;
	const [name, host] = reaction.slice(1, -1).split('@');
	return host == null || host === '.' ? `:${name}:` : `:${name}@${host}:`;
}

function chartItemLabel(slice: ReactionChartSlice): string {
	if (slice.reaction == null) return slice.label;
	return reactionLabel(slice.reaction) ?? '';
}

function fetchStatsPage(offset: number) {
	return misskeyApi('reaction-stats', {
		scope: tab.value,
		limit: 30,
		offset,
	});
}

async function fetchStats() {
	const sequence = ++fetchSequence;
	fetching.value = true;
	fetchingMore.value = false;
	fetchError.value = false;
	stats.value = null;

	try {
		const res = await fetchStatsPage(0);
		if (sequence !== fetchSequence) return;
		stats.value = res;
	} catch (error) {
		if (sequence !== fetchSequence) return;
		console.error('Failed to fetch reaction stats:', error);
		fetchError.value = true;
	} finally {
		if (sequence === fetchSequence) fetching.value = false;
	}
}

async function loadMore() {
	const currentStats = stats.value;
	if (currentStats == null || fetchingMore.value) return;

	const sequence = fetchSequence;
	fetchingMore.value = true;

	try {
		const res = await fetchStatsPage(currentStats.items.length);
		if (sequence !== fetchSequence || stats.value == null) return;
		if (res.generatedAt !== currentStats.generatedAt) {
			await fetchStats();
			return;
		}
		stats.value = {
			...res,
			items: [...currentStats.items, ...res.items],
		};
	} catch (error) {
		if (sequence !== fetchSequence) return;
		console.error('Failed to fetch additional reaction stats:', error);
		await os.alert({
			type: 'error',
			text: i18n.ts.somethingHappened,
		});
	} finally {
		if (sequence === fetchSequence) fetchingMore.value = false;
	}
}

function chartColor(slice: ReactionChartSlice): string {
	const theme = themeManager.currentCompiledTheme!;
	if (slice.reaction == null) {
		return tinycolor(theme.fg).setAlpha(store.s.darkMode ? 0.42 : 0.32).toRgbString();
	}

	const accent = tinycolor(theme.accent).toHsl();
	return tinycolor({
		h: (accent.h + slice.index * 36) % 360,
		s: Math.max(accent.s, 0.55),
		l: store.s.darkMode ? 0.64 : 0.52,
	}).toHexString();
}

async function renderChart() {
	chart?.destroy();
	chart = null;

	if (viewMode.value !== 'chart' || stats.value == null || chartSlices.value.length === 0) return;

	await nextTick();
	if (chartEl.value == null) return;

	const theme = themeManager.currentCompiledTheme!;
	chart = new Chart(chartEl.value, {
		type: 'doughnut',
		data: {
			labels: chartSlices.value.map(slice => slice.label),
			datasets: [{
				data: chartSlices.value.map(slice => slice.count),
				backgroundColor: chartSlices.value.map(slice => chartColor(slice)),
				borderColor: theme.panel,
				borderWidth: 3,
				hoverOffset: 8,
			}],
		},
		options: {
			aspectRatio: 1,
			cutout: '68%',
			plugins: {
				legend: {
					display: false,
				},
				tooltip: {
					callbacks: {
						label: (context) => {
							const slice = chartSlices.value[context.dataIndex];
							if (slice == null) return '';
							return ` ${slice.label}: ${formatNumber(slice.count)} (${formatNumber(slice.percentage)}%)`;
						},
					},
				},
			},
		},
	});
}

watch([stats, viewMode], () => {
	void renderChart();
}, {
	flush: 'post',
});

watch(tab, fetchStats, {
	immediate: true,
});

onUnmounted(() => {
	chart?.destroy();
});
</script>

<style lang="scss" module>
.statePanel {
	display: flex;
	justify-content: center;
	align-items: center;
	min-height: 220px;
}

.summaryPanel,
.rankingPanel {
	padding: 20px;
}

.summaryHeader,
.rankingHeader {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 12px;
	margin-bottom: 16px;
}

.sectionTitle {
	margin: 0;
	font-size: 1em;
	font-weight: bold;
}

.updatedAt,
.hiddenTypes {
	color: var(--MI_THEME-fg);
	font-size: 0.85em;
	opacity: 0.7;
}

.viewModeSwitcher {
	margin-bottom: 16px;
}

.chartLayout {
	display: grid;
	grid-template-columns: minmax(180px, 240px) minmax(0, 1fr);
	align-items: center;
	gap: 24px;
}

.chartWrap {
	position: relative;
	width: 100%;
	max-width: 240px;
	margin: 0 auto;
}

.chartCenter {
	position: absolute;
	top: 50%;
	left: 50%;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	width: 58%;
	transform: translate(-50%, -50%);
	pointer-events: none;
	text-align: center;

	> b {
		font-size: 1.7em;
		font-variant-numeric: tabular-nums;
		line-height: 1.1;
	}

	> span {
		margin-top: 4px;
		color: var(--MI_THEME-fg);
		font-size: 0.75em;
		opacity: 0.7;
	}
}

.chartLegend {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.chartLegendItem {
	display: grid;
	grid-template-columns: 10px 30px minmax(0, 1fr) auto;
	align-items: center;
	gap: 10px;
	min-width: 0;
	padding: 8px 10px;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panelHighlight);
}

.chartColor {
	width: 10px;
	height: 10px;
	border-radius: 50%;
}

.chartLegendIcon {
	display: flex;
	justify-content: center;
	align-items: center;
	width: 30px;
	height: 30px;
	flex-shrink: 0;
	overflow: hidden;
	font-size: 20px;

	:deep(.custom-emoji),
	:deep(img) {
		height: 24px;
		max-height: 24px;
		width: auto;
		max-width: 30px;
		object-fit: contain;
	}
}

.chartLegendLabel {
	min-width: 0;
	overflow: hidden;
	font-weight: bold;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.chartLegendNumbers {
	display: flex;
	align-items: baseline;
	gap: 8px;
	font-variant-numeric: tabular-nums;

	> span {
		color: var(--MI_THEME-fg);
		font-size: 0.85em;
		opacity: 0.75;
	}
}

.summaryGrid {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 12px;
	margin: 0;
}

.metric {
	min-width: 0;
	padding: 14px;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panelHighlight);

	> dt {
		margin-bottom: 6px;
		color: var(--MI_THEME-fg);
		font-size: 0.85em;
		opacity: 0.75;
	}

	> dd {
		margin: 0;
		font-size: 1.45em;
		font-weight: bold;
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
	}
}

.mostUsed {
	display: flex;
	align-items: center;
	gap: 8px;

	:deep(.custom-emoji),
	:deep(img) {
		height: 1.2em;
		max-height: 1.2em;
		width: auto;
		max-width: 2em;
		object-fit: contain;
	}
}

.rankingList {
	display: flex;
	flex-direction: column;
	gap: 10px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.rankingItem {
	display: grid;
	grid-template-columns: 36px 44px minmax(0, 1fr);
	align-items: center;
	gap: 12px;
	padding: 12px;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panelHighlight);
}

.rank {
	color: var(--MI_THEME-fg);
	font-size: 0.95em;
	font-weight: bold;
	font-variant-numeric: tabular-nums;
	text-align: right;
	opacity: 0.7;
}

.reactionIcon {
	display: flex;
	justify-content: center;
	align-items: center;
	width: 44px;
	height: 44px;
	flex-shrink: 0;
	overflow: hidden;
	font-size: 30px;

	:deep(.custom-emoji),
	:deep(img) {
		height: 34px;
		max-height: 34px;
		width: auto;
		max-width: 44px;
		object-fit: contain;
	}
}

.reactionBody {
	min-width: 0;
}

.reactionMeta {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 12px;
	margin-bottom: 8px;
}

.reactionName {
	min-width: 0;
	overflow-wrap: anywhere;
	font-weight: bold;
}

.reactionNumbers {
	display: flex;
	flex-shrink: 0;
	align-items: baseline;
	gap: 8px;
	margin-left: auto;
	font-variant-numeric: tabular-nums;

	> span {
		color: var(--MI_THEME-fg);
		font-size: 0.9em;
		opacity: 0.75;
	}
}

.bar {
	height: 8px;
	overflow: hidden;
	border-radius: 999px;
	background: var(--MI_THEME-divider);
}

.barFill {
	height: 100%;
	border-radius: inherit;
	background: var(--MI_THEME-accent);
}

.loadMore {
	display: flex;
	justify-content: center;
	margin-top: 16px;
}

@media (max-width: 600px) {
	.summaryPanel,
	.rankingPanel {
		padding: 14px;
	}

	.summaryHeader,
	.rankingHeader {
		align-items: flex-start;
		flex-direction: column;
		gap: 4px;
	}

	.summaryGrid {
		grid-template-columns: 1fr;
	}

	.chartLayout {
		grid-template-columns: 1fr;
		gap: 18px;
	}

	.chartLegendItem {
		grid-template-columns: 10px 28px minmax(0, 1fr) auto;
		gap: 8px;
	}

	.rankingItem {
		grid-template-columns: 28px 38px minmax(0, 1fr);
		gap: 8px;
		padding: 10px;
	}

	.reactionIcon {
		width: 38px;
		height: 38px;
		font-size: 26px;

		:deep(.custom-emoji),
		:deep(img) {
			height: 30px;
			max-height: 30px;
			max-width: 38px;
		}
	}

	.reactionMeta {
		align-items: flex-start;
		flex-direction: column;
		gap: 2px;
	}

	.reactionNumbers {
		margin-left: 0;
	}
}
</style>
