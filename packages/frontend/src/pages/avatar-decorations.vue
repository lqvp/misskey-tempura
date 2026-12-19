<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkStickyContainer>
	<template #header><MkPageHeader :actions="headerActions" :tabs="headerTabs"/></template>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<MkInput
				v-model="searchQuery"
				type="search"
				:placeholder="i18n.ts.search"
				@update:modelValue="onSearchInput"
			>
				<template #prefix><i class="ti ti-search"></i></template>
			</MkInput>

			<MkRadios
				v-model="searchOrigin"
				:options="originOptions"
				@update:modelValue="onOriginChange"
			/>

			<MkSelect v-model="sort" :items="sortOptions">
				<template #label>{{ i18n.ts.sort }}</template>
			</MkSelect>

			<MkLoading v-if="isSearching && avatarDecorations.length === 0"/>

			<template v-else>
				<div v-if="avatarDecorations.length === 0" class="_gaps_s">
					<template v-if="searchError">
						<MkInfo warn>{{ i18n.ts.searchFailed }}</MkInfo>
						<MkButton inline rounded style="margin: 0 auto;" @click="reload"><i class="ti ti-reload"></i> {{ i18n.ts.retry }}</MkButton>
					</template>
					<MkInfo v-else>{{ i18n.ts.noResults }}</MkInfo>
				</div>

				<template v-if="sort === 'default'">
					<MkFolder
						v-for="[category, decorations, isRemoteOnly, remoteHost] in groupedDecorations"
						:key="category"
						:defaultOpen="category === defaultCategory"
						:canPage="false"
					>
						<template #label>{{ category || i18n.ts._avatarDecoration.uncategorized }}</template>
						<template #caption><span v-if="isRemoteOnly">{{ remoteHost ? i18n.ts.remote + ': ' + remoteHost : i18n.ts.remote }}</span></template>
						<template #suffix>{{ decorations.length }}</template>
						<div :class="$style.decorations">
							<div
								v-for="avatarDecoration in decorations"
								:key="avatarDecoration.id"
								v-panel
								:class="$style.decoration"
								@click="edit(avatarDecoration)"
							>
								<div v-if="avatarDecoration.isRemote" v-tooltip="avatarDecoration.host ?? i18n.ts.remote" :class="$style.remoteLabel">{{ avatarDecoration.host ?? i18n.ts.remote }}</div>
								<div :class="$style.decorationName"><MkCondensedLine :minScale="0.5">{{ avatarDecoration.name }}</MkCondensedLine></div>
								<MkAvatar style="width: 60px; height: 60px;" :user="$i" :decorations="[{ url: avatarDecoration.url }]" forceShowDecoration/>
							</div>
						</div>
					</MkFolder>
				</template>
				<template v-else>
					<div v-if="categorizedItems.length > 0" :class="$style.decorations">
						<div
							v-for="avatarDecoration in categorizedItems"
							:key="avatarDecoration.id"
							v-panel
							:class="$style.decoration"
							@click="edit(avatarDecoration)"
						>
							<div v-if="avatarDecoration.isRemote" v-tooltip="avatarDecoration.host ?? i18n.ts.remote" :class="$style.remoteLabel">{{ avatarDecoration.host ?? i18n.ts.remote }}</div>
							<div :class="$style.decorationName"><MkCondensedLine :minScale="0.5">{{ avatarDecoration.name }}</MkCondensedLine></div>
							<MkAvatar style="width: 60px; height: 60px;" :user="$i" :decorations="[{ url: avatarDecoration.url }]" forceShowDecoration/>
						</div>
					</div>
					<MkFolder
						v-if="uncategorizedItems.length > 0"
						:defaultOpen="categorizedItems.length === 0"
						:canPage="false"
					>
						<template #label>{{ i18n.ts._avatarDecoration.uncategorized }}</template>
						<template #caption><span v-if="uncategorizedRemoteStatus.isRemoteOnly">{{ uncategorizedRemoteStatus.remoteHost ? i18n.ts.remote + ': ' + uncategorizedRemoteStatus.remoteHost : i18n.ts.remote }}</span></template>
						<template #suffix>{{ uncategorizedItems.length }}</template>
						<div :class="$style.decorations">
							<div
								v-for="avatarDecoration in uncategorizedItems"
								:key="avatarDecoration.id"
								v-panel
								:class="$style.decoration"
								@click="edit(avatarDecoration)"
							>
								<div v-if="avatarDecoration.isRemote" v-tooltip="avatarDecoration.host ?? i18n.ts.remote" :class="$style.remoteLabel">{{ avatarDecoration.host ?? i18n.ts.remote }}</div>
								<div :class="$style.decorationName"><MkCondensedLine :minScale="0.5">{{ avatarDecoration.name }}</MkCondensedLine></div>
								<MkAvatar style="width: 60px; height: 60px;" :user="$i" :decorations="[{ url: avatarDecoration.url }]" forceShowDecoration/>
							</div>
						</div>
					</MkFolder>
				</template>

				<div v-if="canLoadMore">
					<div v-if="enableInfiniteScroll" :key="loadMoreKey" v-appear="loadMore" :class="$style.loadingMore">
						<MkButton v-if="loadMoreError" inline rounded style="margin: 0 auto;" @click="retryLoadMore"><i class="ti ti-reload"></i> {{ i18n.ts.retry }}</MkButton>
						<MkLoading v-else-if="isSearching"/>
					</div>
					<MkButton v-else :disabled="isSearching" style="margin: 0 auto;" @click="retryLoadMore">{{ i18n.ts.loadMore }}</MkButton>
				</div>
			</template>
		</div>
	</div>
</MkStickyContainer>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import * as Misskey from 'misskey-js';
import MkInput from '@/components/MkInput.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import { ensureSignin } from '@/i.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { groupAvatarDecorations } from '@/utility/group-avatar-decorations.js';
import type { AvatarDecorationOrigin } from '@/composables/use-avatar-decoration-search.js';
import { useAvatarDecorationSearch } from '@/composables/use-avatar-decoration-search.js';

const $i = ensureSignin();

const {
	searchQuery,
	searchOrigin,
	sort,
	sortOptions,
	items: avatarDecorations,
	isSearching,
	searchError,
	loadMoreError,
	canLoadMore,
	loadMoreKey,
	groupedDecorations,
	defaultCategory,
	categorizedItems,
	uncategorizedItems,
	uncategorizedRemoteStatus,
	enableInfiniteScroll,
	onSearchInput,
	onOriginChange,
	loadMore,
	retryLoadMore,
	reload,
	removeItem,
} = useAvatarDecorationSearch<Misskey.entities.AdminAvatarDecorationsSearchResponse[number]>({
	initialOrigin: 'combined',
	fetchPage: params => misskeyApi('admin/avatar-decorations/search', params),
	onLoadMoreError: () => { os.toast(i18n.ts.searchFailed); },
});

// ダイアログのカテゴリ候補は、検索結果ではなく全件から作る (開いたときに一度だけ取得する)
let categoriesCache: string[] | null = null;

async function fetchCategories(): Promise<string[]> {
	if (categoriesCache != null) return categoriesCache;
	try {
		const all = await misskeyApi('admin/avatar-decorations/list');
		categoriesCache = Object.keys(groupAvatarDecorations(all)).filter(c => c !== '');
		return categoriesCache;
	} catch (err) {
		// 候補が出ないだけなのでダイアログは開けるようにする
		console.error(err);
		return [];
	}
}

const originOptions = computed<{ value: AvatarDecorationOrigin; label: string }[]>(() => [
	{ value: 'combined', label: i18n.ts.all },
	{ value: 'local', label: i18n.ts.local },
	{ value: 'remote', label: i18n.ts.remote },
]);

async function add(ev: PointerEvent) {
	const { dispose } = await os.popupAsyncWithDialog(import('./avatar-decoration-edit-dialog.vue').then(x => x.default), {
		categories: await fetchCategories(),
	}, {
		done: result => {
			if (result.created) {
				// 検索条件・並び順・ページ位置に合わせるため先頭から取り直す
				categoriesCache = null;
				reload();
			}
		},
		closed: () => dispose(),
	});
}

type AvatarDecorationEditable = Pick<
	Misskey.entities.AdminAvatarDecorationsSearchResponse[number],
	'id' | 'name' | 'url' | 'category' | 'roleIdsThatCanBeUsedThisDecoration' | 'host' | 'isRemote'
> & {
	description: string | null;
};

async function edit(decoration: AvatarDecorationEditable) {
	const { dispose } = await os.popupAsyncWithDialog(import('./avatar-decoration-edit-dialog.vue').then(x => x.default), {
		avatarDecoration: decoration,
		categories: await fetchCategories(),
	}, {
		done: result => {
			if (result.updated) {
				// 更新でソートキーが変わることがあるため、並び順とページ位置をサーバー側へ合わせ直す
				categoriesCache = null;
				reload();
			} else if (result.deleted) {
				categoriesCache = null;
				removeItem(decoration.id);
			}
		},
		closed: () => dispose(),
	});
}

const headerActions = computed(() => [{
	asFullButton: true,
	icon: 'ti ti-plus',
	text: i18n.ts.add,
	handler: add,
}]);

const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.avatarDecorations,
	icon: 'ti ti-sparkles',
}));
</script>

<style lang="scss" module>
.decorations {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
	grid-gap: 12px;
}

.decoration {
	position: relative;
	cursor: pointer;
	padding: 16px 16px 28px 16px;
	border-radius: 8px;
	text-align: center;
	font-size: 90%;
	overflow: clip;
	contain: content;
}

.remoteLabel {
	position: absolute;
	z-index: 11;
	top: 12px;
	left: -34px;
	width: 120px;
	padding: 2px 0;
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
	text-align: center;
	font-size: 75%;
	font-weight: bold;
	transform: rotate(-45deg);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.decorationName {
	position: relative;
	z-index: 10;
	font-weight: bold;
	margin-bottom: 20px;
}

.loadingMore {
	min-height: 1px;
}
</style>
