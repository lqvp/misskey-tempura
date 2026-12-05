<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
	<MkFolder>
		<template #icon><i class="ti ti-robot"></i></template>
		<template #label>{{ i18n.ts._llm.title }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>
		<template v-if="form.savedState.serverOpenAIEnabled" #suffix>Enabled</template>
		<template v-else #suffix>Disabled</template>
		<template v-if="form.modified.value" #footer>
			<MkFormFooter :form="form"/>
		</template>

		<div class="_gaps">
			<MkSwitch v-model="form.state.serverOpenAIEnabled">
				<template #label>{{ i18n.ts._llm._server.serverOpenAIEnabled }}</template>
				<template #caption>{{ i18n.ts._llm._server.serverOpenAIEnabledDescription }}</template>
			</MkSwitch>

			<MkInput v-model="form.state.serverOpenAIApiKey" type="text">
				<template #label>{{ i18n.ts._llm._server.serverOpenAIApiKey }}</template>
				<template #caption>{{ i18n.ts._llm._server.serverOpenAIApiKeyDescription }}</template>
			</MkInput>

			<MkInput v-model="form.state.serverOpenAIBaseURL" type="text">
				<template #label>{{ i18n.ts._llm._server.serverOpenAIBaseURL }}</template>
				<template #caption>{{ i18n.ts._llm._server.serverOpenAIBaseURLDescription }}</template>
			</MkInput>

			<MkInput v-model="form.state.llmUsageRetentionMonths" type="number" :min="0" :max="1200">
				<template #label>{{ i18n.ts._llmUsage.retentionSetting }}</template>
				<template #caption>{{ i18n.ts._llmUsage.retentionSettingDescription }}</template>
			</MkInput>

			<MkA to="/admin/llm-usage" class="_link">{{ i18n.ts._llmUsage.openUsage }}</MkA>

			<div class="_gaps_s">
				<MkSelect v-if="modelItems.length > 0" v-model="form.state.serverOpenAIModels" :items="modelItems">
					<template #label>{{ i18n.ts._llm._server.serverOpenAIModels }}</template>
					<template #caption>
						<span v-if="selectedModel?.imageInput === 'supported'">{{ i18n.ts._llm.modelImageSupported }}</span>
						<span v-else-if="selectedModel?.imageInput === 'unsupported'">{{ i18n.ts._llm.modelImageUnsupported }}</span>
						<span v-else-if="selectedModel?.imageInput === 'unknown'">{{ i18n.ts._llm.modelImageUnknown }}</span>
					</template>
				</MkSelect>
				<MkInput v-else v-model="form.state.serverOpenAIModels" type="text">
					<template #label>{{ i18n.ts._llm._server.serverOpenAIModels }}</template>
					<template #caption>{{ i18n.ts._llm._server.serverOpenAIModelsDescription }}</template>
				</MkInput>
				<div class="_buttons">
					<MkButton :disabled="fetchingModels" @click="fetchModels">{{ fetchingModels ? i18n.ts.loading : i18n.ts._llm.fetchModels }}</MkButton>
				</div>
				<div v-if="fetchError" class="_formCaption" style="color: var(--MI_THEME-warn);">{{ i18n.ts._llm._server.serverFetchModelsError }}</div>
			</div>

			<div class="_gaps_m">
				<div class="_formCaption">{{ i18n.ts._llm._server.serverOpenAIParamsDescription }}</div>

				<MkInput v-model="form.state.serverOpenAITemperature" type="number" nullableNumber>
					<template #label>{{ i18n.ts._llm.openaiTemperatureLabel }}</template>
				</MkInput>

				<MkInput v-model="form.state.serverOpenAIMaxTokens" type="number" nullableNumber>
					<template #label>{{ i18n.ts._llm.openaiMaxTokensLabel }}</template>
				</MkInput>

				<MkInput v-model="form.state.serverOpenAITopP" type="number" nullableNumber>
					<template #label>{{ i18n.ts._llm.openaiTopPLabel }}</template>
				</MkInput>

				<MkInput v-model="form.state.serverOpenAIReasoningEffort" type="text">
					<template #label>{{ i18n.ts._llm.openaiReasoningEffortLabel }}</template>
					<template #caption>
						<span v-if="selectedModel?.reasoningSupport === 'supported'">{{ i18n.ts._llm.modelReasoningSupported }}</span>
						<span v-else-if="selectedModel?.reasoningSupport === 'unsupported'" style="color: var(--MI_THEME-warn);">{{ i18n.ts._llm.modelReasoningUnsupported }}</span>
						<span v-else>{{ i18n.ts._llm.openaiReasoningEffortCaption }}</span>
					</template>
				</MkInput>

				<MkTextarea v-model="form.state.serverOpenAIExtraParams" code tall placeholder='{"response_format":{"type":"json_object"}}'>
					<template #label>{{ i18n.ts._llm._server.serverOpenAIExtraParams }}</template>
					<template #caption>{{ i18n.ts._llm._server.serverOpenAIExtraParamsDescription }}</template>
				</MkTextarea>
			</div>
		</div>
	</MkFolder>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { FormSaveCancel, useForm } from '@/composables/use-form.js';
import * as Misskey from 'misskey-js';
import MkSwitch from '@/components/MkSwitch.vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkFormFooter from '@/components/MkFormFooter.vue';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { fetchInstance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { isLlmUsageRetentionShortening } from '@tempura/frontend/utility/llm-usage.js';
import { toModelInfos } from '@tempura/frontend/utility/tempura-script/llm.js';
import type { LLMModelInfo } from '@tempura/frontend/utility/tempura-script/llm.js';

const props = defineProps<{ meta: Misskey.Endpoints['admin/meta']['res'] }>();

const form = useForm({
	serverOpenAIEnabled: props.meta.serverOpenAIEnabled,
	serverOpenAIApiKey: props.meta.serverOpenAIApiKey ?? '',
	serverOpenAIBaseURL: props.meta.serverOpenAIBaseURL ?? '',
	serverOpenAIModels: props.meta.serverOpenAIModels || 'gpt-4o-mini',
	serverOpenAITemperature: props.meta.serverOpenAITemperature,
	serverOpenAIMaxTokens: props.meta.serverOpenAIMaxTokens,
	serverOpenAITopP: props.meta.serverOpenAITopP,
	serverOpenAIReasoningEffort: props.meta.serverOpenAIReasoningEffort ?? '',
	serverOpenAIExtraParams: props.meta.serverOpenAIExtraParams ?? '',
	llmUsageRetentionMonths: props.meta.llmUsageRetentionMonths,
}, async (state) => {
	const retentionChanged = state.llmUsageRetentionMonths !== form.savedState.llmUsageRetentionMonths;
	const shortensRetention = isLlmUsageRetentionShortening(form.savedState.llmUsageRetentionMonths, state.llmUsageRetentionMonths);
	if (retentionChanged && shortensRetention) {
		const { canceled } = await os.confirm({
			type: 'warning',
			title: i18n.ts._llmUsage.shortenRetention,
			text: i18n.ts._llmUsage.shortenRetentionDescription,
		});
		if (canceled) throw new FormSaveCancel();
	}

	await os.apiWithDialog('admin/update-meta', {
		serverOpenAIEnabled: state.serverOpenAIEnabled,
		serverOpenAIApiKey: state.serverOpenAIApiKey,
		serverOpenAIBaseURL: state.serverOpenAIBaseURL,
		serverOpenAIModels: state.serverOpenAIModels,
		serverOpenAITemperature: state.serverOpenAITemperature,
		serverOpenAIMaxTokens: state.serverOpenAIMaxTokens,
		serverOpenAITopP: state.serverOpenAITopP,
		serverOpenAIReasoningEffort: state.serverOpenAIReasoningEffort,
		serverOpenAIExtraParams: state.serverOpenAIExtraParams,
		...(retentionChanged ? {
			llmUsageRetentionMonths: state.llmUsageRetentionMonths,
			expectedLlmUsageRetentionMonths: form.savedState.llmUsageRetentionMonths,
			expectedLlmUsageStartedAt: props.meta.llmUsageStartedAt,
		} : {}),
	});
	fetchInstance(true);
});

// モデル一覧 (保存済みのサーバー設定で notes/llm-models 経由で取得)
const models = ref<LLMModelInfo[]>([]);
const fetchingModels = ref(false);
const fetchError = ref(false);
const modelItems = computed(() => models.value.map((m) => ({ value: m.id, label: m.id })));
const selectedModel = computed(() => models.value.find((m) => m.id === form.state.serverOpenAIModels));

watch([() => form.state.serverOpenAIApiKey, () => form.state.serverOpenAIBaseURL], () => {
	// notes/llm-models は保存済みの接続先を使うため、接続先の編集中は以前の取得結果を表示しない
	models.value = [];
});

async function fetchModels(): Promise<void> {
	fetchingModels.value = true;
	fetchError.value = false;
	try {
		const res = await misskeyApi('notes/llm-models', {});
		if ((res.models ?? []).length === 0) {
			// 古い接続先の取得結果が残らないようにクリアする
			models.value = [];
			fetchError.value = true;
		} else {
			models.value = toModelInfos(res.models);
		}
	} catch {
		models.value = [];
		fetchError.value = true;
	} finally {
		fetchingModels.value = false;
	}
}
</script>
