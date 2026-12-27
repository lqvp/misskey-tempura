<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkInfo v-if="update?.status === 'outdated'" warn>
	<div>
		<div>{{ i18n.tsx._misskeyTempura.updateOutdated({ version: update.latestVersion ?? '?' }) }}</div>
		<div :class="$style.detail">
			{{ i18n.tsx._misskeyTempura.updateCurrentVersion({ version: currentVersion }) }}
			<a v-if="update.releaseUrl" :href="update.releaseUrl" target="_blank" rel="noopener noreferrer" class="_link">{{ i18n.ts._misskeyTempura.releases }} <i class="ti ti-external-link"></i></a>
		</div>
	</div>
</MkInfo>
<MkInfo v-else-if="update?.status === 'latest'" info>
	<div>
		<div>{{ i18n.ts._misskeyTempura.updateLatest }}</div>
		<div :class="$style.detail">{{ i18n.tsx._misskeyTempura.updateCurrentVersion({ version: currentVersion }) }}</div>
	</div>
</MkInfo>
<MkInfo v-else-if="update?.status === 'unknown'" info>
	{{ i18n.ts._misskeyTempura.updateUnknown }}
</MkInfo>
</template>

<script lang="ts" setup>
import { computed, onMounted } from 'vue';
import { version } from '@@/js/config.js';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import { fetchInstance, instance } from '@/instance.js';

function refreshInstance() {
	// 更新状態の表示時はキャッシュ (1時間) を無視して最新の meta を確認する
	void fetchInstance(true).catch(() => {});
}

onMounted(refreshInstance);

const update = computed(() => instance.tempuraUpdate);
const currentVersion = computed(() => update.value?.currentVersion ?? version);
</script>

<style lang="scss" module>
.detail {
	display: flex;
	flex-wrap: wrap;
	gap: 4px 12px;
	margin-top: 4px;
	font-size: 90%;
	opacity: 0.85;
}
</style>
