<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer v-if="hasData" :foldable="true">
	<template #header>
		<i
			class="ti ti-headphones"
			style="margin-right: 0.5em"
		></i>{{ i18n.ts._widgets._listenBrainz.profileTitle }}
	</template>

	<div style="padding: 8px">
		<div class="flex">
			<a :href="listenbrainz.musicbrainzurl">
				<img class="image" :src="listenbrainz.img" :alt="listenbrainz.title"/>
				<div class="flex flex-col items-start">
					<p class="text-sm font-bold">{{ i18n.ts._widgets._listenBrainz.nowPlaying }}: {{ listenbrainz.title }}</p>
					<p class="text-xs font-medium">{{ listenbrainz.artist }}</p>
				</div>
			</a>
			<a :href="listenbrainz.listenbrainzurl" :aria-label="listenbrainz.title">
				<div class="playicon">
					<i class="ti ti-player-play-filled"></i>
				</div>
			</a>
		</div>
	</div>
</MkContainer>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { i18n } from '@/i18n.js';
import * as misskey from 'misskey-js';
import MkContainer from '@/components/MkContainer.vue';
import { useListenBrainzProfile } from '@tempura/frontend/composables/use-listenbrainz.js';

const props = withDefaults(
	defineProps<{
		user: misskey.entities.User & { listenbrainz?: string | null };
	}>(),
	{},
);

const listenbrainzUsername = computed(() => props.user.listenbrainz ?? null);
const { profile: listenbrainz, hasData } = useListenBrainzProfile(listenbrainzUsername);
</script>

<style lang="scss" scoped>
.flex {
	display: flex;
	align-items: center;
}
.flex a {
  display: flex;
  align-items: center;
  text-decoration: none;
}
.image {
	height: 4.8rem;
	margin-right: 0.7rem;
}
.items-start {
	align-items: flex-start;
}
.flex-col {
	display: flex;
	flex-direction: column;
}
.text-sm {
	font-size: 0.875rem;
	margin: 0;
	margin-bottom: 0.3rem;
}
.font-bold {
	font-weight: 700;
}
.text-xs {
	font-size: 0.75rem;
	margin: 0;
}
.font-medium {
	font-weight: 500;
}
.playicon {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 3rem;
	height: 3rem;
	font-size: 1.7rem;
	padding-left: 3rem;
}
</style>
