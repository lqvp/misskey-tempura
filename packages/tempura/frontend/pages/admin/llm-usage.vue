<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader :actions="headerActions" :tabs="headerTabs">
	<div class="_spacer" style="--MI_SPACER-w: 1000px;">
		<div class="_gaps">
			<MkInfo info>{{ i18n.ts._llmUsage.description }}</MkInfo>

			<div class="_panel" :class="$style.controls">
				<MkInput v-model="selectedMonth" type="month" required>
					<template #label>{{ i18n.ts._llmUsage.month }}</template>
				</MkInput>
				<MkSelect v-model="userSort" :items="sortDef">
					<template #label>{{ i18n.ts._llmUsage.userSort }}</template>
				</MkSelect>
			</div>

			<MkLoading v-if="fetching"/>
			<MkError v-else-if="fetchError" @retry="fetchAll"/>

			<template v-else-if="overview">
				<div class="_panel" :class="$style.section">
					<div :class="$style.sectionHeader">
						<div :class="$style.sectionTitle">{{ i18n.ts._llmUsage.overview }}</div>
						<div :class="$style.muted">{{ i18n.ts._llmUsage.utcNote }}</div>
					</div>
					<MkLlmUsageCounters :counters="overview.summary"/>
					<div :class="$style.muted">
						{{ i18n.tsx._llmUsage.uniqueUsers({ count: formatUsageCount(overview.uniqueUsers) }) }}
						/
						{{ i18n.tsx._llmUsage.retentionMonths({ count: overview.retentionMonths }) }}
					</div>
				</div>

				<MkFolder :defaultOpen="true">
					<template #label>{{ i18n.ts._llmUsage.dailyChart }}</template>
					<MkLlmUsageChart :daily="overview.daily"/>
				</MkFolder>

				<MkFolder :defaultOpen="false">
					<template #label>{{ i18n.ts._llmUsage.byPurpose }}</template>
					<div class="_panel" :class="$style.breakdowns">
						<div v-for="row in overview.byPurpose" :key="row.purpose" :class="$style.breakdown">
							<div :class="$style.breakdownTitle">{{ purposeLabel(row.purpose) }}</div>
							<MkLlmUsageCounters compact :counters="row.counters"/>
						</div>
						<MkInfo v-if="overview.byPurpose.length === 0">{{ i18n.ts._llmUsage.noData }}</MkInfo>
					</div>
				</MkFolder>

				<MkFolder :defaultOpen="false">
					<template #label>{{ i18n.ts._llmUsage.byModel }}</template>
					<div class="_panel" :class="$style.breakdowns">
						<div v-for="row in overview.byModel" :key="row.model" :class="$style.breakdown">
							<div :class="$style.breakdownTitle">{{ row.model }}</div>
							<MkLlmUsageCounters compact :counters="row.counters"/>
						</div>
						<MkInfo v-if="overview.byModel.length === 0">{{ i18n.ts._llmUsage.noData }}</MkInfo>
					</div>
				</MkFolder>

				<div class="_panel" :class="$style.section">
					<div :class="$style.sectionHeader">
						<div :class="$style.sectionTitle">{{ i18n.ts._llmUsage.byUser }}</div>
					</div>
					<div v-if="users.length === 0" :class="$style.muted">{{ i18n.ts._llmUsage.noData }}</div>
					<div v-for="item in users" :key="item.userId" :class="$style.userRow">
						<MkA v-if="item.user" :to="`/admin/user/${item.user.id}`" :class="$style.user">
							<MkAvatar :user="item.user" :class="$style.avatar"/>
							<MkUserName :user="item.user"/>
						</MkA>
						<div v-else :class="$style.user">{{ item.userId }}</div>
						<MkLlmUsageCounters compact :counters="item.counters"/>
					</div>
					<MkButton v-if="hasMoreUsers" :disabled="usersFetching" @click="fetchUsers(true)">{{ i18n.ts.more }}</MkButton>
				</div>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import type { Endpoints } from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkLlmUsageChart from '@tempura/frontend/components/MkLlmUsageChart.vue';
import MkLlmUsageCounters from '@tempura/frontend/components/MkLlmUsageCounters.vue';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { currentUsageMonth, formatUsageCount } from '@tempura/frontend/utility/llm-usage.js';
import { useMkSelect } from '@/composables/use-mkselect.js';

type Overview = Endpoints['admin/llm-usage/overview']['res'];
type UsersResponse = Endpoints['admin/llm-usage/users']['res'];
type UsageUser = UsersResponse['items'][number];

const selectedMonth = ref(currentUsageMonth());
const overview = ref<Overview | null>(null);
const users = ref<UsageUser[]>([]);
const fetching = ref(false);
const usersFetching = ref(false);
const hasMoreUsers = ref(false);
const fetchError = ref(false);
let fetchGeneration = 0;

const {
	model: userSort,
	def: sortDef,
} = useMkSelect({
	items: [
		{ label: i18n.ts._llmUsage.sortTotalTokens, value: 'totalTokens' },
		{ label: i18n.ts._llmUsage.sortRequests, value: 'requests' },
	],
	initialValue: 'totalTokens',
});

function validMonthParts(): { year: number; month: number } | null {
	const match = /^(\d{4})-(\d{2})$/.exec(selectedMonth.value);
	if (match == null) return null;
	const year = Number(match[1]);
	const month = Number(match[2]);
	if (year < 1 || year > 9998 || month < 1 || month > 12) return null;
	return { year, month };
}

function purposeLabel(purpose: string) {
	return i18n.ts._llmUsage.purposes[purpose as keyof typeof i18n.ts._llmUsage.purposes] ?? purpose;
}

async function fetchUsers(append = false, generation = fetchGeneration, params = validMonthParts(), sort = userSort.value): Promise<void> {
	if (params == null || generation !== fetchGeneration) return;

	usersFetching.value = true;
	try {
		const result = await misskeyApi('admin/llm-usage/users', {
			...params,
			sort,
			offset: append ? users.value.length : 0,
			limit: 30,
		});
		if (generation !== fetchGeneration) return;
		users.value = append ? [...users.value, ...result.items] : result.items;
		hasMoreUsers.value = result.hasMore;
	} catch {
		if (generation === fetchGeneration) {
			fetchError.value = true;
			users.value = [];
		}
	} finally {
		if (generation === fetchGeneration) {
			usersFetching.value = false;
		}
	}
}

async function fetchAll() {
	const generation = ++fetchGeneration;
	const params = validMonthParts();
	const sort = userSort.value;
	overview.value = null;
	users.value = [];
	hasMoreUsers.value = false;
	fetchError.value = false;
	fetching.value = false;
	usersFetching.value = false;
	if (params == null) return;

	fetching.value = true;
	try {
		const result = await misskeyApi('admin/llm-usage/overview', params);
		if (generation !== fetchGeneration) return;
		overview.value = result;
		await fetchUsers(false, generation, params, sort);
	} catch {
		if (generation === fetchGeneration) {
			fetchError.value = true;
			overview.value = null;
			users.value = [];
		}
	} finally {
		if (generation === fetchGeneration) {
			fetching.value = false;
		}
	}
}

watch([selectedMonth, userSort], fetchAll, { immediate: true });

const headerActions = computed(() => []);
const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts._llmUsage.title,
	icon: 'ti ti-chart-histogram',
}));
</script>

<style module lang="scss">
.controls {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
	gap: 16px;
	padding: 16px;
}

.section {
	padding: 20px;
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.sectionHeader {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 12px;
	flex-wrap: wrap;
}

.sectionTitle {
	font-weight: bold;
}

.muted {
	opacity: 0.75;
	font-size: 0.9em;
}

.breakdowns {
	padding: 16px;
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.breakdown {
	border-bottom: solid 1px var(--MI_THEME-divider);
	padding-bottom: 16px;

	&:last-child {
		border-bottom: 0;
		padding-bottom: 0;
	}
}

.breakdownTitle {
	font-weight: bold;
	margin-bottom: 8px;
	word-break: break-all;
}

.userRow {
	display: flex;
	flex-direction: column;
	gap: 10px;
	border-top: solid 1px var(--MI_THEME-divider);
	padding: 14px 0;
}

.user {
	display: flex;
	align-items: center;
	gap: 8px;
	font-weight: bold;
}

.avatar {
	width: 28px;
	height: 28px;
}
</style>
