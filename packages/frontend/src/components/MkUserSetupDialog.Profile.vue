<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps">
	<MkInfo>{{ i18n.ts._initialAccountSetting.theseSettingsCanEditLater }}</MkInfo>

	<FormSlot>
		<template #label>{{ i18n.ts.avatar }}</template>
		<div v-adaptive-bg :class="$style.avatarSection" class="_panel">
			<template v-if="forceMonoIcon === true">
				<div :class="$style.monoIcon">
					<MkMonoIconPicker
						:modelValue="draftColor"
						:applying="applyingMonoIcon"
						:showApplyButton="false"
						@update:modelValue="onDraftColorUpdate"
						@userSelect="onUserSelect"
						@textValidityChange="onColorTextValidityChange"
					/>
					<div v-if="autoApplyFailed" :class="$style.retry">
						<MkButton rounded inline :disabled="applyingMonoIcon" @click="emit('retryAuto')">{{ i18n.ts._monoIcon.retryAuto }}</MkButton>
					</div>
				</div>
			</template>
			<template v-else-if="forceMonoIcon === false">
				<MkAvatar :class="$style.avatar" :user="$i" @click="setAvatar"/>
				<div style="margin-top: 16px;">
					<MkButton primary rounded inline @click="setAvatar">{{ i18n.ts._profile.changeAvatar }}</MkButton>
				</div>
			</template>
			<div v-else :class="$style.loading">
				<i class="ti ti-loader-2" :class="$style.spinner"></i>
				<div :class="$style.retry">
					<MkButton rounded inline :disabled="applyingMonoIcon" @click="emit('retryPolicy')">{{ i18n.ts.retry }}</MkButton>
				</div>
			</div>
		</div>
	</FormSlot>

	<MkInput v-model="name" :max="30" manualSave data-testid="user-setup-user-name">
		<template #label>{{ i18n.ts._profile.name }}</template>
	</MkInput>

	<MkTextarea v-model="description" :max="500" tall manualSave data-testid="user-setup-user-description">
		<template #label>{{ i18n.ts._profile.description }}</template>
	</MkTextarea>

	<MkInfo>{{ i18n.ts._initialAccountSetting.youCanEditMoreSettingsInSettingsPageLater }}</MkInfo>
</div>
</template>

<script lang="ts" setup>
import { ref, watch } from 'vue';
import { i18n } from '@/i18n.js';
import MkButton from '@/components/MkButton.vue';
import MkMonoIconPicker from '@/components/MkMonoIconPicker.vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import FormSlot from '@/components/form/slot.vue';
import MkInfo from '@/components/MkInfo.vue';
import * as os from '@/os.js';
import { ensureSignin } from '@/i.js';

const $i = ensureSignin();

defineProps<{
	forceMonoIcon: boolean | null;
	draftColor: string | null;
	applyingMonoIcon?: boolean;
	autoApplyFailed?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'update:draftColor', value: string): void;
	(ev: 'userSelect', value: string): void;
	(ev: 'retryAuto'): void;
	(ev: 'retryPolicy'): void;
	(ev: 'textValidityChange', valid: boolean): void;
}>();

const name = ref($i.name ?? '');
const description = ref($i.description ?? '');

function onDraftColorUpdate(value: string): void {
	emit('update:draftColor', value);
}

function onUserSelect(value: string): void {
	emit('userSelect', value);
}

function onColorTextValidityChange(valid: boolean): void {
	emit('textValidityChange', valid);
}

watch(name, () => {
	os.apiWithDialog('i/update', {
		// 空文字列をnullにしたいので??は使うな

		name: name.value || null,
	}, undefined, {
		'0b3f9f6a-2f4d-4b1f-9fb4-49d3a2fd7191': {
			title: i18n.ts.yourNameContainsProhibitedWords,
			text: i18n.ts.yourNameContainsProhibitedWordsDescription,
		},
	});
});

watch(description, () => {
	os.apiWithDialog('i/update', {
		// 空文字列をnullにしたいので??は使うな

		description: description.value || null,
	});
});

async function setAvatar(ev: PointerEvent) {
	const files = await os.chooseFileFromPc({ multiple: false });
	const file = files[0];

	let originalOrCropped = file;

	const { canceled } = await os.confirm({
		type: 'question',
		text: i18n.ts.cropImageAsk,
		okText: i18n.ts.cropYes,
		cancelText: i18n.ts.cropNo,
	});

	if (!canceled) {
		originalOrCropped = await os.cropImageFile(file, {
			aspectRatio: 1,
		});
	}

	const driveFile = (await os.launchUploader([originalOrCropped], { multiple: false }))[0];

	const i = await os.apiWithDialog('i/update', {
		avatarId: driveFile.id,
	});
	$i.avatarId = i.avatarId;
	$i.avatarUrl = i.avatarUrl;
}
</script>

<style lang="scss" module>
.avatarSection {
	text-align: center;
	padding: 20px;
}

.avatar {
	width: 100px;
	height: 100px;
}

.monoIcon {
	text-align: initial;
}

.retry {
	margin-top: 12px;
}

.loading {
	padding: 16px;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}

.spinner {
	animation: spin 1s linear infinite;
}

@keyframes spin {
	from { transform: rotate(0deg); }
	to { transform: rotate(360deg); }
}
</style>
