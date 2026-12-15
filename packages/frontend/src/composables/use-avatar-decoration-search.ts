/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, onUnmounted, ref, shallowRef } from 'vue';
import { getSortedAvatarDecorationGroups } from '@/utility/group-avatar-decorations.js';

export type AvatarDecorationOrigin = 'local' | 'remote' | 'combined';

type SearchableDecoration = {
	id: string;
	category?: string | null | undefined;
	host?: string | null | undefined;
	isRemote?: boolean | null | undefined;
};

type UseAvatarDecorationSearchOptions<T extends SearchableDecoration> = {
	initialOrigin: AvatarDecorationOrigin;
	pageSize?: number;
	fetchPage: (params: {
		query: string;
		origin: AvatarDecorationOrigin;
		limit: number;
		offset: number;
	}) => Promise<T[]>;
	onLoadMoreError?: (err: unknown) => void;
};

export function useAvatarDecorationSearch<T extends SearchableDecoration>(
	options: UseAvatarDecorationSearchOptions<T>,
) {
	const pageSize = options.pageSize ?? 50;
	let searchRequestId = 0;
	let searchTimeout: number | null = null;
	// サーバーから受け取った件数。表示件数は重複除外や削除で変わるので offset にはこちらを使う
	let fetchedCount = 0;

	const searchQuery = ref('');
	const searchOrigin = ref<AvatarDecorationOrigin>(options.initialOrigin);
	const items = shallowRef<T[]>([]);
	const isSearching = ref(false);
	const searchError = ref(false);
	const canLoadMore = ref(false);

	// リモート装飾でカテゴリ数が増えても見通しを保てるよう、未分類を末尾にしたカテゴリ単位でたたむ
	const groupedDecorations = computed(() => getSortedAvatarDecorationGroups(items.value));
	const defaultCategory = computed(() => groupedDecorations.value[0]?.[0] ?? '');

	async function fetchDecorations(offset = fetchedCount): Promise<void> {
		const id = ++searchRequestId;
		isSearching.value = true;
		if (offset === 0) searchError.value = false;
		try {
			const results = await options.fetchPage({
				query: searchQuery.value,
				origin: searchOrigin.value,
				limit: pageSize,
				offset,
			});
			if (id !== searchRequestId) return; // 途中で検索条件が変わった場合は破棄
			fetchedCount = offset + results.length;
			if (offset === 0) {
				items.value = results;
			} else {
				// 編集で並び順が変わった場合などにページ境界で重複しうるので id で除外する
				const loadedIds = new Set(items.value.map(d => d.id));
				items.value = [...items.value, ...results.filter(d => !loadedIds.has(d.id))];
			}
			canLoadMore.value = results.length === pageSize;
		} catch (err) {
			if (id === searchRequestId) {
				// 最初のページの失敗は「結果なし」と区別できるようエラー状態を保持する
				if (offset === 0) {
					searchError.value = true;
				} else {
					options.onLoadMoreError?.(err);
				}
				console.error(err);
			}
		} finally {
			if (id === searchRequestId) isSearching.value = false;
		}
	}

	function resetResults() {
		searchRequestId++;
		if (searchTimeout != null) {
			window.clearTimeout(searchTimeout);
			searchTimeout = null;
		}
		items.value = [];
		fetchedCount = 0;
		canLoadMore.value = false;
	}

	function reload() {
		resetResults();
		void fetchDecorations(0);
	}

	function onSearchInput() {
		resetResults();
		isSearching.value = true;
		searchTimeout = window.setTimeout(() => { void fetchDecorations(0); }, 300);
	}

	function onOriginChange() {
		reload();
	}

	function loadMore() {
		if (isSearching.value) return;
		void fetchDecorations();
	}

	function updateItem(id: string, patch: Partial<T>) {
		const index = items.value.findIndex(x => x.id === id);
		if (index === -1) {
			console.warn('avatar decoration not found', id);
			return;
		}
		const next = [...items.value];
		next[index] = { ...next[index], ...patch };
		items.value = next;
	}

	function removeItem(id: string) {
		// サーバー側の一覧も 1 件詰まるので、次ページの offset も 1 つ戻す
		fetchedCount = Math.max(0, fetchedCount - 1);
		items.value = items.value.filter(x => x.id !== id);
	}

	void fetchDecorations(0);

	onUnmounted(() => {
		if (searchTimeout != null) window.clearTimeout(searchTimeout);
		searchRequestId++;
	});

	return {
		searchQuery,
		searchOrigin,
		items,
		isSearching,
		searchError,
		canLoadMore,
		groupedDecorations,
		defaultCategory,
		onSearchInput,
		onOriginChange,
		loadMore,
		reload,
		updateItem,
		removeItem,
	};
}
