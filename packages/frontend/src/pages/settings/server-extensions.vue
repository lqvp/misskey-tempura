<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker markerId="server-extensions" path="/settings/server-extensions" :label="i18n.ts._serverExtensions.title" :keywords="['server', 'extension', 'css', 'plugin']" icon="ti ti-server-2">
	<div class="_gaps_m">
		<MkFeatureBanner icon="/fluent-emoji/1f9e9.png" color="#7a9efb">
			<SearchText>{{ i18n.ts._serverExtensions.description }}</SearchText>
		</MkFeatureBanner>

		<MkInfo v-if="isSafeMode" warn>{{ i18n.ts.safeModeEnabled }}</MkInfo>
		<MkInfo v-else-if="loadFailed" warn>{{ i18n.ts._serverExtensions.loadFailed }}</MkInfo>
		<MkInfo v-else-if="!loading && serverExtensions.length === 0">{{ i18n.ts._serverExtensions.noItems }}</MkInfo>

		<FormSection v-if="cssExtensions.length > 0" first>
			<template #label>{{ i18n.ts._serverExtensions.cssSection }}</template>
			<div class="_gaps_m">
				<MkInfo>{{ i18n.ts._serverExtensions.cssAutoUpdateDescription }}</MkInfo>
				<MkFolder v-for="extension in cssExtensions" :key="extension.id">
					<template #icon><i class="ti ti-css3"></i></template>
					<template #label>{{ extension.name }}</template>
					<template #caption>{{ extension.description ?? '' }}</template>
					<template #suffix>
						<span v-if="extension.featured" :class="$style.badge">{{ i18n.ts.featured }}</span>
					</template>

					<div class="_gaps_m">
						<div v-if="extension.description">{{ extension.description }}</div>
						<div :class="$style.meta">
							<span>{{ i18n.ts.version }}: {{ extension.version }}</span>
							<span v-if="extension.author">{{ i18n.ts.author }}: {{ extension.author }}</span>
							<span>{{ i18n.ts.updatedAt }}: <MkTime :time="extension.updatedAt" mode="detail"/></span>
						</div>
						<MkSwitch
							:modelValue="isServerExtensionCssEnabled(extension.id)"
							:disabled="isSafeMode"
							@update:modelValue="setServerExtensionCssEnabled(extension.id, $event)"
						>
							{{ i18n.ts._serverExtensions.enableCss }}
						</MkSwitch>
						<MkFolder>
							<template #label>{{ i18n.ts._serverExtensions.source }}</template>
							<pre :class="$style.source"><code>{{ extension.source }}</code></pre>
						</MkFolder>
					</div>
				</MkFolder>
			</div>
		</FormSection>

		<FormSection v-if="pluginExtensions.length > 0">
			<template #label>{{ i18n.ts._serverExtensions.pluginSection }}</template>
			<div class="_gaps_m">
				<MkInfo>{{ i18n.ts._serverExtensions.pluginManualUpdateDescription }}</MkInfo>
				<MkFolder v-for="extension in pluginExtensions" :key="extension.id">
					<template #icon><i class="ti ti-plug"></i></template>
					<template #label>{{ extension.name }}</template>
					<template #caption>{{ extension.description ?? '' }}</template>
					<template #suffix>
						<span v-if="extension.featured" :class="$style.badge">{{ i18n.ts.featured }}</span>
					</template>

					<div class="_gaps_m">
						<div v-if="extension.description">{{ extension.description }}</div>
						<div :class="$style.meta">
							<span>{{ i18n.ts.version }}: {{ extension.version }}</span>
							<span v-if="extension.author">{{ i18n.ts.author }}: {{ extension.author }}</span>
							<span>{{ i18n.ts.updatedAt }}: <MkTime :time="extension.updatedAt" mode="detail"/></span>
						</div>
						<div class="_buttons">
							<MkButton v-if="findServerExtensionPluginInstall(extension.id) == null" primary rounded :disabled="isSafeMode || workingPluginIds.includes(extension.id)" @click="showPluginInstaller(extension)">
								<i class="ti ti-download"></i> {{ i18n.ts.install }}
							</MkButton>
							<MkButton v-else-if="hasServerExtensionPluginUpdate(extension)" primary rounded :disabled="isSafeMode || workingPluginIds.includes(extension.id)" @click="updatePlugin(extension)">
								<i class="ti ti-refresh"></i> {{ i18n.ts.update }}
							</MkButton>
							<MkButton v-else rounded disabled>
								<i class="ti ti-check"></i> {{ i18n.ts.installed }}
							</MkButton>
						</div>
						<MkInfo v-if="hasServerExtensionPluginUpdate(extension)">{{ i18n.ts._serverExtensions.updateAvailable }}: {{ findServerExtensionPluginInstall(extension.id)?.version }} → {{ extension.version }}</MkInfo>
						<MkFolder>
							<template #label>{{ i18n.ts._serverExtensions.source }}</template>
							<pre :class="$style.source"><code>{{ extension.source }}</code></pre>
						</MkFolder>
					</div>
				</MkFolder>
			</div>
		</FormSection>
	</div>
</SearchMarker>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { isSafeMode } from '@@/js/config.js';
import MkButton from '@/components/MkButton.vue';
import MkFeatureBanner from '@/components/MkFeatureBanner.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import FormSection from '@/components/form/section.vue';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import * as os from '@/os.js';
import { installPlugin, parsePluginMeta, PluginAuthorizationCanceledError, updateServerProvidedPlugin } from '@/plugin.js';
import type { AiScriptPluginMeta } from '@/plugin.js';
import {
	findServerExtensionPluginInstall,
	hasServerExtensionPluginUpdate,
	isServerExtensionCssEnabled,
	refreshServerExtensions,
	serverExtensions,
	setServerExtensionCssEnabled,
} from '@/utility/server-extensions.js';
import type { ServerExtension } from '@/utility/server-extensions.js';

const loading = ref(true);
const loadFailed = ref(false);
const workingPluginIds = ref<string[]>([]);

const cssExtensions = computed(() => serverExtensions.value.filter(x => x.type === 'css'));
const pluginExtensions = computed(() => serverExtensions.value.filter(x => x.type === 'plugin'));

onMounted(async () => {
	loading.value = true;
	loadFailed.value = false;
	try {
		await refreshServerExtensions();
	} catch (error) {
		console.error(error);
		loadFailed.value = true;
	} finally {
		loading.value = false;
	}
});

async function installServerPlugin(extension: ServerExtension, meta: AiScriptPluginMeta) {
	workingPluginIds.value = workingPluginIds.value.concat(extension.id);
	try {
		await installPlugin(extension.source, meta, {
			id: extension.id,
			version: extension.version,
			updatedAt: extension.updatedAt,
		});
		os.toast(i18n.ts.installed);
	} catch (error) {
		if (error instanceof PluginAuthorizationCanceledError) return;
		console.error(error);
		os.alert({
			type: 'error',
			text: i18n.ts._serverExtensions.installFailed,
		});
	} finally {
		workingPluginIds.value = workingPluginIds.value.filter(x => x !== extension.id);
	}
}

async function showPluginInstaller(extension: ServerExtension) {
	let meta: AiScriptPluginMeta;
	try {
		meta = await parsePluginMeta(extension.source);
	} catch (error) {
		console.error(error);
		os.alert({
			type: 'error',
			text: i18n.ts._serverExtensions.installFailed,
		});
		return;
	}

	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkServerExtensionInstallDialog.vue').then(x => x.default), {
		extension: {
			type: 'plugin',
			raw: extension.source,
			meta,
		},
	}, {
		confirm: () => {
			void installServerPlugin(extension, meta);
		},
		closed: () => dispose(),
	});
}

async function updatePlugin(extension: ServerExtension) {
	const installed = findServerExtensionPluginInstall(extension.id);
	if (installed == null) return;

	const { canceled } = await os.confirm({
		type: 'question',
		text: i18n.ts._serverExtensions.updatePluginConfirm,
	});
	if (canceled) return;

	workingPluginIds.value = workingPluginIds.value.concat(extension.id);
	try {
		const { revocationPending } = await updateServerProvidedPlugin(installed, extension);
		if (revocationPending) {
			os.toast(i18n.ts._serverExtensions.tokenRevocationPending, { type: 'warning', duration: 8000 });
		} else {
			os.toast(i18n.ts._serverExtensions.pluginUpdated);
		}
	} catch (error) {
		if (error instanceof PluginAuthorizationCanceledError) return;
		console.error(error);
		os.alert({
			type: 'error',
			text: i18n.ts._serverExtensions.updateFailed,
		});
	} finally {
		workingPluginIds.value = workingPluginIds.value.filter(x => x !== extension.id);
	}
}

const headerActions = computed(() => []);
const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts._serverExtensions.title,
	icon: 'ti ti-server-2',
}));
</script>

<style lang="scss" module>
.badge {
	padding: 2px 6px;
	border-radius: 999px;
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-size: 0.85em;
	white-space: nowrap;
}

.meta {
	display: flex;
	flex-wrap: wrap;
	gap: 6px 14px;
	font-size: 85%;
	opacity: 0.75;
}

.source {
	max-height: 240px;
	margin: 0;
	padding: 12px;
	overflow: auto;
	border-radius: var(--MI_THEME-radius);
	background: var(--MI_THEME-bg);
	font-size: 0.85em;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}
</style>
