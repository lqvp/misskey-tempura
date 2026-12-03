<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component :is="prefer.s.enablePullToRefresh ? MkPullToRefresh : 'div'" :refresher="() => reload()">
	<div class="_spacer" :style="{ '--MI_SPACER-w': narrow ? '800px' : '1100px' }">
		<div ref="rootEl" class="ftskorzw" :class="{ wide: !narrow }" style="container-type: inline-size;">
			<div class="main _gaps">
				<!-- TODO -->
				<!-- <div class="punished" v-if="user.isSuspended"><i class="ti ti-alert-triangle" style="margin-right: 8px;"></i> {{ i18n.ts.userSuspended }}</div> -->
				<!-- <div class="punished" v-if="user.isSilenced"><i class="ti ti-alert-triangle" style="margin-right: 8px;"></i> {{ i18n.ts.userSilenced }}</div> -->

				<XProfile :user="user" :narrow="narrow" @update:user="updateUser"/>
				<XOverview
					ref="overviewEl"
					:user="user"
					:narrow="narrow"
					:disableNotes="disableNotes"
					:listenbrainzUsername="listenbrainzUsername"
					@showMoreFiles="emit('showMoreFiles')"
				/>
			</div>
			<template v-if="$i || !user.requireSigninToViewContents">
				<XSidebar
					v-if="!narrow && !user.isBlocked"
					:user="user"
					:listenbrainzUsername="listenbrainzUsername"
					@showMoreFiles="emit('showMoreFiles')"
				/>
			</template>
		</div>
	</div>
</component>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue';
import XOverview from './home.overview.vue';
import XProfile from './home.profile.vue';
import XSidebar from './home.sidebar.vue';
import type { UserHomeUser } from './home.types.js';
import { $i } from '@/i.js';
import { confetti } from '@/utility/confetti.js';
import { prefer } from '@/preferences.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import { isBirthday } from '@/utility/is-birthday.js';

const props = withDefaults(defineProps<{
	user: UserHomeUser;
	/** Refetches the user in place. Supplied by the parent page. */
	refreshUser?: () => Promise<void>;
	/** Test only; MkNotesTimeline currently causes problems in vitest */
	disableNotes?: boolean;
}>(), {
	refreshUser: undefined,
	disableNotes: false,
});

const emit = defineEmits<{
	(ev: 'showMoreFiles'): void;
}>();

const user = ref<UserHomeUser>({ ...props.user, communityRoles: props.user.communityRoles ?? [] });
const narrow = ref<null | boolean>(null);
const rootEl = useTemplateRef('rootEl');
const overviewEl = useTemplateRef<{ reload: () => Promise<void> | undefined }>('overviewEl');
const listenbrainzUsername = computed(() => props.user.listenbrainz ?? null);

function normalizeUser(value: UserHomeUser): UserHomeUser {
	return { ...value, communityRoles: value.communityRoles ?? [] };
}

function updateUser(updatedUser: UserHomeUser) {
	user.value = normalizeUser(updatedUser);
}

watch(() => props.user, () => {
	user.value = normalizeUser(props.user);
});

// ここでは失敗は握りつぶす（Pull to Refreshがもどらなくなるので）
async function reload() {
	await Promise.allSettled([
		props.refreshUser?.(),
		overviewEl.value?.reload(),
	]);
}

onMounted(() => {
	narrow.value = rootEl.value!.clientWidth < 1000;

	if (isBirthday(user.value)) {
		confetti({
			duration: 1000 * 4,
		});
	}
});
</script>

<style lang="scss" scoped>
.ftskorzw {
	> .main {
		> .punished {
			font-size: 0.8em;
			padding: 16px;
		}

		> .contents {
			> .content {
				margin-bottom: var(--MI-margin);
			}
		}
	}

	&.wide {
		display: flex;
		width: 100%;

		> .main {
			width: 100%;
			min-width: 0;
		}

		> .sub {
			max-width: 350px;
			min-width: 350px;
			margin-left: var(--MI-margin);
		}
	}
}

@container (max-width: 500px) {
	.ftskorzw {
		> .main {
			> .contents {
				> .nav {
					font-size: 80%;
				}
			}
		}
	}
}
</style>
