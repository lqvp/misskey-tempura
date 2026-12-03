<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="sub _gaps" style="container-type: inline-size;">
	<XFiles :key="user.id" :user="user" @showMore="emit('showMoreFiles')"/>
	<XActivity v-if="!user.hideActivity" :key="user.id" :user="user"/>
	<XListenBrainz v-if="listenbrainzUsername" :key="user.id" :user="user"/>
</div>
</template>

<script lang="ts" setup>
import { defineAsyncComponent } from 'vue';
import type { UserHomeUser } from './home.types.js';

const XFiles = defineAsyncComponent(() => import('./index.files.vue'));
const XActivity = defineAsyncComponent(() => import('./index.activity.vue'));
const XListenBrainz = defineAsyncComponent(() => import('./index.listenbrainz.vue'));

defineProps<{
	user: UserHomeUser;
	listenbrainzUsername: string | null;
}>();

const emit = defineEmits<{
	(ev: 'showMoreFiles'): void;
}>();
</script>
