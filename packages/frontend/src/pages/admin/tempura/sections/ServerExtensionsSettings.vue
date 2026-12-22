<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder>
	<template #icon><i class="ti ti-server-2"></i></template>
	<template #label>{{ i18n.ts._serverExtensions.title }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>

		<div class="_gaps">
			<MkInfo>{{ i18n.ts._serverExtensions.adminDescription }}</MkInfo>
			<MkInfo warn>{{ i18n.ts._serverExtensions.adminWarning }}</MkInfo>
			<MkInfo v-if="reloadFailed" warn>
				{{ i18n.ts._serverExtensions.reloadAfterSaveFailed }}
				<MkButton inline small :disabled="saving" @click="retryReload">{{ i18n.ts.retry }}</MkButton>
			</MkInfo>

			<div class="_buttons">
				<MkButton rounded :disabled="busy" @click="addCss"><i class="ti ti-plus"></i> {{ i18n.ts._serverExtensions.addCss }}</MkButton>
				<MkButton rounded :disabled="busy" @click="addPlugin"><i class="ti ti-plus"></i> {{ i18n.ts._serverExtensions.addPlugin }}</MkButton>
				<MkButton primary rounded :disabled="busy" @click="save"><i class="ti ti-device-floppy"></i> {{ i18n.ts.save }}</MkButton>
			</div>

		<MkInfo v-if="entries.length === 0">{{ i18n.ts._serverExtensions.noItems }}</MkInfo>

		<div v-for="entry in entries" :key="entry.id" class="_panel" :class="$style.item">
			<div :class="$style.itemHeader">
				<span :class="$style.typeBadge"><i :class="entry.type === 'css' ? 'ti ti-css3' : 'ti ti-plug'"></i> {{ entry.type === 'css' ? i18n.ts._serverExtensions.cssSection : i18n.ts._serverExtensions.pluginSection }}</span>
				<b>{{ entry.name }}</b>
					<MkButton iconOnly rounded small danger :class="$style.removeButton" :disabled="busy" @click="remove(entry.id)"><i class="ti ti-trash"></i></MkButton>
			</div>

			<MkInfo v-if="entry.type === 'plugin'">{{ i18n.ts._serverExtensions.pluginMetadataNote }}</MkInfo>

				<MkInput v-if="entry.type === 'css'" v-model="entry.name" :disabled="busy">
					<template #label>{{ i18n.ts.name }}</template>
				</MkInput>
				<MkInput v-if="entry.type === 'css'" v-model="entry.description" :disabled="busy">
					<template #label>{{ i18n.ts.description }}</template>
				</MkInput>
				<MkInput v-if="entry.type === 'css'" v-model="entry.author" :disabled="busy">
					<template #label>{{ i18n.ts.author }}</template>
				</MkInput>
				<MkInput v-if="entry.type === 'css'" v-model="entry.version" :disabled="busy">
					<template #label>{{ i18n.ts.version }}</template>
				</MkInput>

				<MkTextarea v-model="entry.source" tall :disabled="busy">
					<template #label>{{ i18n.ts._serverExtensions.source }}</template>
				</MkTextarea>

				<div class="_gaps_s">
					<MkSwitch v-model="entry.published" :disabled="busy">{{ i18n.ts._serverExtensions.published }}</MkSwitch>
					<MkSwitch v-model="entry.featured" :disabled="busy">{{ i18n.ts._serverExtensions.featuredItem }}</MkSwitch>
				</div>

			<div v-if="entry.updatedAt" :class="$style.updatedAt">{{ i18n.ts.updatedAt }}: <MkTime :time="entry.updatedAt" mode="detail"/></div>
		</div>

		<div v-if="entries.length > 0" class="_buttons">
			<MkButton primary rounded :disabled="busy" @click="save"><i class="ti ti-device-floppy"></i> {{ i18n.ts.save }}</MkButton>
		</div>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkInput from '@/components/MkInput.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import { i18n } from '@/i18n.js';
import { fetchInstance } from '@/instance.js';
import * as os from '@/os.js';
import { parsePluginMeta } from '@/plugin.js';
import { genId } from '@/utility/id.js';
import { deepClone } from '@/utility/clone.js';
import { misskeyApi } from '@/utility/misskey-api.js';

type Entry = Misskey.Endpoints['admin/meta']['res']['providedClientExtensions'][number];

const props = defineProps<{ meta: Misskey.Endpoints['admin/meta']['res'] }>();

const entries = ref<Entry[]>(deepClone(props.meta.providedClientExtensions ?? []));
const revision = ref<string>(props.meta.providedClientExtensionsRevision);
const saving = ref(false);
const reloadFailed = ref(false);
const busy = computed(() => saving.value || reloadFailed.value);

function makeId(): string {
	return `ext-${genId()}`;
}

function addCss() {
	entries.value.push({
		id: makeId(),
		type: 'css',
		name: i18n.ts._serverExtensions.defaultCssName,
		description: null,
		author: null,
		version: '1.0.0',
		source: '/* Write server CSS here */\n',
		featured: false,
		published: false,
		updatedAt: new Date().toISOString(),
	});
}

function addPlugin() {
	entries.value.push({
		id: makeId(),
		type: 'plugin',
		name: i18n.ts._serverExtensions.defaultPluginName,
		description: null,
		author: null,
		version: '1.0.0',
		source: `/// @ 1.0.0

### {
	name: "Server plugin"
	version: "1.0.0"
	author: "server"
}
`,
		featured: false,
		published: false,
		updatedAt: new Date().toISOString(),
	});
}

function remove(id: string) {
	entries.value = entries.value.filter(x => x.id !== id);
}

async function normalizeEntries(): Promise<Entry[] | null> {
	const normalized: Entry[] = [];

	for (const entry of entries.value) {
		const next: Entry = {
			...entry,
			description: entry.description?.trim() ? entry.description.trim() : null,
			author: entry.author?.trim() ? entry.author.trim() : null,
			source: entry.source,
		};

		if (next.type === 'plugin') {
			try {
				const meta = await parsePluginMeta(next.source);
				next.name = meta.name.trim();
				next.description = meta.description?.trim() ? meta.description.trim() : null;
				next.author = meta.author.trim();
				next.version = meta.version.trim();
			} catch (error) {
				console.error(error);
				os.alert({
					type: 'error',
					text: i18n.ts._serverExtensions.invalidPlugin,
				});
				return null;
			}
		} else {
			next.name = entry.name.trim();
			next.version = entry.version.trim();
		}

		if (next.name.length === 0 || next.version.length === 0 || next.source.trim().length === 0) {
			os.alert({
				type: 'error',
				text: i18n.ts._serverExtensions.invalidItems,
			});
			return null;
		}

		normalized.push(next);
	}

	return normalized;
}

async function reloadMeta(): Promise<void> {
	const meta = await misskeyApi('admin/meta');
	entries.value = deepClone(meta.providedClientExtensions ?? []);
	revision.value = meta.providedClientExtensionsRevision;
	reloadFailed.value = false;
}

async function retryReload(): Promise<void> {
	if (saving.value) return;
	saving.value = true;
	try {
		await reloadMeta();
		fetchInstance(true);
	} catch (error) {
		console.error(error);
		reloadFailed.value = true;
	} finally {
		saving.value = false;
	}
}

async function save() {
	if (busy.value) return;
	saving.value = true;
	try {
		const normalized = await normalizeEntries();
		if (normalized == null) return;

		try {
			await os.apiWithDialog('admin/update-meta', {
				providedClientExtensions: normalized,
				expectedProvidedClientExtensionsRevision: revision.value,
			}, undefined);
		} catch (error) {
			// エラー表示は apiWithDialog が行う
			console.error(error);
			return;
		}

		entries.value = normalized;
		try {
			await reloadMeta();
			fetchInstance(true);
		} catch (error) {
			console.error(error);
			reloadFailed.value = true;
		}
	} finally {
		saving.value = false;
	}
}
</script>

<style lang="scss" module>
.item {
	display: flex;
	flex-direction: column;
	gap: 14px;
	padding: 16px;
}

.itemHeader {
	display: flex;
	align-items: center;
	gap: 8px;
}

.typeBadge {
	padding: 2px 7px;
	border-radius: 999px;
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-size: 0.85em;
	white-space: nowrap;
}

.removeButton {
	margin-left: auto;
}

.updatedAt {
	font-size: 85%;
	opacity: 0.7;
}
</style>
