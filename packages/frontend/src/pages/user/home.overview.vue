<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="contents _gaps">
	<div v-if="!user.requireSigninToViewContents || $i" class="contents _gaps">
		<div v-if="user.pinnedNotes.length > 0 && !user.isBlocked" class="_gaps">
			<MkNote v-for="note in user.pinnedNotes" :key="note.id" class="note _panel" :note="note" :pinned="true"/>
		</div>
		<MkInfo v-else-if="$i && $i.id === user.id">{{ i18n.ts.userPagePinTip }}</MkInfo>
		<div>
			<template v-if="narrow && !user.isBlocked">
				<MkLazy>
					<XFiles :key="user.id" :user="user" @showMore="emit('showMoreFiles')"/>
				</MkLazy>
			</template>
		</div>
		<div>
			<template v-if="narrow && !user.isBlocked">
				<MkLazy>
					<XActivity v-if="!user.hideActivity" :key="user.id" :user="user"/>
				</MkLazy>
			</template>
		</div>
		<template v-if="narrow && !user.isBlocked">
			<MkLazy v-if="listenbrainzUsername">
				<XListenBrainz :key="user.id" :user="user" :collapsed="true"/>
			</MkLazy>
		</template>
		<div v-if="!disableNotes && !user.isBlocked && !user.hideNoteFromOverview">
			<MkLazy>
				<XTimeline ref="timelineEl" :user="user"/>
			</MkLazy>
		</div>
		<div v-if="user.isBlocked" class="_fullinfo">
			<MkResult type="blocked" :text="i18n.ts.youBlocked"/>
			<div style="opacity: 0.7">{{ i18n.tsx.youBlockedDescription({ user: `@${ user.username }` }) }}</div>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { defineAsyncComponent, useTemplateRef } from 'vue';
import type XTimeline_TypeReferenceOnly from './index.timeline.vue';
import MkNote from '@/components/MkNote.vue';
import MkInfo from '@/components/MkInfo.vue';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import type { UserHomeUser } from './home.types.js';

const XFiles = defineAsyncComponent(() => import('./index.files.vue'));
const XActivity = defineAsyncComponent(() => import('./index.activity.vue'));
const XTimeline = defineAsyncComponent(() => import('./index.timeline.vue'));
const XListenBrainz = defineAsyncComponent(() => import('./index.listenbrainz.vue'));

defineProps<{
	user: UserHomeUser;
	narrow: boolean | null;
	disableNotes: boolean;
	listenbrainzUsername: string | null;
}>();

const emit = defineEmits<{
	(ev: 'showMoreFiles'): void;
}>();

const timelineEl = useTemplateRef<InstanceType<typeof XTimeline_TypeReferenceOnly>>('timelineEl');

defineExpose({
	reload: () => timelineEl.value?.reload(),
});
</script>
