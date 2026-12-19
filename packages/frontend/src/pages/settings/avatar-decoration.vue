<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker path="/settings/avatar-decoration" :label="i18n.ts.avatarDecorations" :keywords="['avatar', 'icon', 'decoration']" icon="ti ti-sparkles">
	<div>
		<div v-if="!loading" class="_gaps">
			<MkInfo>{{ i18n.tsx._profile.avatarDecorationMax({ max: $i.policies.avatarDecorationLimit }) }} ({{ i18n.tsx.remainingN({ n: $i.policies.avatarDecorationLimit - $i.avatarDecorations.length }) }})</MkInfo>

			<MkAvatar :class="$style.avatar" :user="$i" forceShowDecoration/>

			<div v-if="$i.avatarDecorations.length > 0" v-panel :class="$style.current" class="_gaps_s">
				<div>{{ i18n.ts.inUse }}</div>
				<div :class="$style.decorations">
					<XDecoration
						v-for="(avatarDecoration, i) in $i.avatarDecorations"
						:key="avatarDecoration.id"
						:decoration="avatarDecorations.find(d => d.id === avatarDecoration.id) ?? { id: '', url: '', name: '?', roleIdsThatCanBeUsedThisDecoration: [] }"
						:angle="avatarDecoration.angle"
						:flipH="avatarDecoration.flipH"
						:offsetX="avatarDecoration.offsetX"
						:offsetY="avatarDecoration.offsetY"
						:showBehind="avatarDecoration.showBehind"
						:active="true"
						@click="openAttachedDecoration(i)"
					/>
				</div>

				<MkButton danger @click="detachAllDecorations">{{ i18n.ts.detachAll }}</MkButton>
			</div>

			<MkInput
				v-model="searchQuery"
				type="search"
				:placeholder="i18n.ts.search"
				@update:modelValue="onSearchInput"
			>
				<template #prefix><i class="ti ti-search"></i></template>
			</MkInput>

			<MkRadios
				v-if="canUseRemote"
				v-model="searchOrigin"
				:options="originOptions"
				@update:modelValue="onOriginChange"
			/>

			<MkSelect v-model="sort" :items="sortOptions">
				<template #label>{{ i18n.ts.sort }}</template>
			</MkSelect>

			<template v-if="isSearching && searchResults.length === 0">
				<MkLoading/>
			</template>

			<template v-else>
				<div v-if="searchResults.length === 0">
					<MkInfo v-if="searchError" warn>{{ i18n.ts.searchFailed }}</MkInfo>
					<MkButton v-if="searchError" inline rounded style="margin: 0 auto;" @click="reload"><i class="ti ti-reload"></i> {{ i18n.ts.retry }}</MkButton>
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
							<XDecoration
								v-for="avatarDecoration in decorations"
								:key="avatarDecoration.id"
								:decoration="avatarDecoration"
								@click="openDecoration(avatarDecoration)"
							/>
						</div>
					</MkFolder>
				</template>
				<template v-else>
					<div v-if="categorizedItems.length > 0" :class="$style.decorations">
						<XDecoration
							v-for="avatarDecoration in categorizedItems"
							:key="avatarDecoration.id"
							:decoration="avatarDecoration"
							@click="openDecoration(avatarDecoration)"
						/>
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
							<XDecoration
								v-for="avatarDecoration in uncategorizedItems"
								:key="avatarDecoration.id"
								:decoration="avatarDecoration"
								@click="openDecoration(avatarDecoration)"
							/>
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
		<div v-else>
			<MkLoading/>
		</div>
	</div>
</SearchMarker>
</template>

<script lang="ts" setup>
import { ref, computed } from 'vue';
import * as Misskey from 'misskey-js';
import XDecoration from './avatar-decoration.decoration.vue';
import XDialog from './avatar-decoration.dialog.vue';
import MkButton from '@/components/MkButton.vue';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import MkInfo from '@/components/MkInfo.vue';
import MkInput from '@/components/MkInput.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkFolder from '@/components/MkFolder.vue';
import { definePage } from '@/page.js';
import type { AvatarDecorationOrigin } from '@/composables/use-avatar-decoration-search.js';
import { useAvatarDecorationSearch } from '@/composables/use-avatar-decoration-search.js';

const $i = ensureSignin();

const loading = ref(true);
const avatarDecorations = ref<Misskey.entities.GetAvatarDecorationsResponse>([]);

const canUseRemote = $i.policies.canUseRemoteIconDecorations === true;

const {
	searchQuery,
	searchOrigin,
	sort,
	sortOptions,
	items: searchResults,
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
} = useAvatarDecorationSearch({
	initialOrigin: canUseRemote ? 'combined' : 'local',
	fetchPage: params => misskeyApi('search-avatar-decorations', params),
});

const originOptions = computed(() => {
	const options: { value: AvatarDecorationOrigin; label: string }[] = [
		{ value: 'local', label: i18n.ts.local },
	];
	if (canUseRemote) {
		options.push(
			{ value: 'remote', label: i18n.ts.remote },
			{ value: 'combined', label: i18n.ts.all },
		);
	}
	return options;
});

// Initial data loading
misskeyApi('get-avatar-decorations').then(_avatarDecorations => {
	avatarDecorations.value = _avatarDecorations;
	loading.value = false;
});

function openAttachedDecoration(index: number) {
	openDecoration(avatarDecorations.value.find(d => d.id === $i.avatarDecorations[index].id) ?? { id: '', url: '', name: '?', roleIdsThatCanBeUsedThisDecoration: [] }, index);
}

async function openDecoration(avatarDecoration: {
	id: string;
	url: string;
	name: string;
	roleIdsThatCanBeUsedThisDecoration: string[];
}, index?: number) {
	const { dispose } = os.popup(XDialog, {
		decoration: avatarDecoration,
		usingIndex: index ?? null,
	}, {
		'attach': async (payload) => {
			const newDecoration = {
				id: avatarDecoration.id,
				url: avatarDecoration.url,
				angle: payload.angle,
				flipH: payload.flipH,
				offsetX: payload.offsetX,
				offsetY: payload.offsetY,
				showBehind: payload.showBehind,
			};
			const update = [...$i.avatarDecorations, newDecoration];
			await os.apiWithDialog('i/update', {
				avatarDecorations: update,
			});
			$i.avatarDecorations = update;
		},
		'update': async (payload) => {
			if (index === undefined) return;
			const newDecoration = {
				id: avatarDecoration.id,
				url: avatarDecoration.url,
				angle: payload.angle,
				flipH: payload.flipH,
				offsetX: payload.offsetX,
				offsetY: payload.offsetY,
				showBehind: payload.showBehind,
			};
			const update = [...$i.avatarDecorations];
			update[index!] = newDecoration;
			await os.apiWithDialog('i/update', {
				avatarDecorations: update,
			});
			$i.avatarDecorations = update;
		},
		'detach': async () => {
			if (index === undefined) return;
			const update = [...$i.avatarDecorations];
			update.splice(index!, 1);
			await os.apiWithDialog('i/update', {
				avatarDecorations: update,
			});
			$i.avatarDecorations = update;
		},
		closed: () => dispose(),
	});
}

function detachAllDecorations() {
	os.confirm({
		type: 'warning',
		text: i18n.ts.areYouSure,
	}).then(async ({ canceled }) => {
		if (canceled) return;
		await os.apiWithDialog('i/update', {
			avatarDecorations: [],
		});
		$i.avatarDecorations = [];
	});
}

const headerActions = computed(() => []);
const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.avatarDecorations,
	icon: 'ti ti-sparkles',
}));
</script>

<style lang="scss" module>
.avatar {
	display: inline-block;
	width: 72px;
	height: 72px;
	margin: 16px auto;
}

.current {
	padding: 16px;
	border-radius: var(--MI-radius);
}

.decorations {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
	grid-gap: 12px;
}

.loadingMore {
	min-height: 1px;
}
</style>
