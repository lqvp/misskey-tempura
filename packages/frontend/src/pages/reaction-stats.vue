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

				<section class="_panel" :class="$style.rankingPanel" :aria-label="i18n.ts._reactionStats.topReactions">
					<div :class="$style.rankingHeader">
						<h2 :class="$style.sectionTitle">{{ i18n.ts._reactionStats.topReactions }}</h2>
						<div v-if="stats.hiddenTypesCount > 0" :class="$style.hiddenTypes">
							{{ i18n.tsx._reactionStats.hiddenTypes({ count: stats.hiddenTypesCount }) }}
						</div>
					</div>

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
				</section>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { ensureSignin } from '@/i.js';
import { numberFormat } from '@@/js/intl-const.js';
import MkInfo from '@/components/MkInfo.vue';
import MkButton from '@/components/MkButton.vue';
import MkReactionIcon from '@/components/MkReactionIcon.vue';
import * as os from '@/os.js';
import { customEmojisMap } from '@/custom-emojis.js';

const $i = ensureSignin();

const tab = ref<'user' | 'site'>('user');
const stats = ref<Misskey.entities.ReactionStatsResponse | null>(null);
const fetching = ref(false);
const fetchingMore = ref(false);
const fetchError = ref(false);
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

definePage(() => ({
	title: i18n.ts._reactionStats.reactionStats,
	icon: 'ti ti-chart-bar',
}));

function formatNumber(value: number): string {
	return numberFormat.format(value);
}

function getEmojiUrl(reaction: string): string | undefined {
	if (!reaction.startsWith(':')) return undefined;
	const name = reaction.slice(1, -1).split('@')[0];
	return customEmojisMap.get(name)?.url;
}

function reactionLabel(reaction: string): string | null {
	if (!reaction.startsWith(':') || !reaction.endsWith(':')) return null;
	const [name, host] = reaction.slice(1, -1).split('@');
	return host == null || host === '.' ? `:${name}:` : `:${name}@${host}:`;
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
		stats.value = {
			...res,
			items: [...currentStats.items, ...res.items],
		};
	} catch (error) {
		console.error('Failed to fetch additional reaction stats:', error);
		await os.alert({
			type: 'error',
			text: i18n.ts.somethingHappened,
		});
	} finally {
		if (sequence === fetchSequence) fetchingMore.value = false;
	}
}

watch(tab, fetchStats, {
	immediate: true,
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
