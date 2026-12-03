<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="profile _gaps">
	<MkAccountMoved v-if="user.movedTo" :movedTo="user.movedTo"/>
	<MkRemoteCaution v-if="user.host != null" :href="user.url ?? user.uri!"/>
	<MkInfo v-if="user.host == null && user.username.includes('.')">{{ i18n.ts.isSystemAccount }}</MkInfo>

	<div :key="user.id" :class="$style.profileMain" class="_panel">
		<div ref="bannerEl" :class="$style.bannerContainer">
			<div :class="$style.banner" :style="style"></div>
			<div :class="$style.fade"></div>
			<div :class="$style.title">
				<div :class="$style.name">
					<MkUserName :user="user" :nowrap="true" @click="editNickname(props.user)"/>
				</div>
				<div :class="$style.bottom">
					<span :class="$style.username"><MkAcct :user="user" :detail="true"/></span>
					<span v-if="user.isLocked"><i class="ti ti-lock"></i></span>
					<span v-if="user.isBot"><i class="ti ti-robot"></i></span>
					<button v-if="$i && !isEditingMemo && !memoDraft" class="_button" :class="$style.addNoteButton" @click="showMemoTextarea">
						<i class="ti ti-edit"></i> {{ i18n.ts.addMemo }}
					</button>
				</div>
			</div>
			<span v-if="$i && $i.id != user.id && user.isFollowed" :class="$style.followed">{{ i18n.ts.followsYou }}</span>
			<template v-if="$i || !user.requireSigninToViewContents">
				<div :class="$style.actions">
					<button class="_button" :class="$style.menu" @click="menu"><i class="ti ti-dots"></i></button>
					<MkFollowButton v-if="$i?.id != user.id" :user="user" :inline="true" :transparent="false" :full="true" :class="$style.koudoku" @update:user="emitUserUpdate"/>
				</div>
			</template>
		</div>
		<MkAvatar :class="$style.avatar" :user="user" indicator/>
		<div :class="$style.title">
			<MkUserName :user="user" :nowrap="false" :class="$style.name" @click="editNickname(props.user)"/>
			<div :class="$style.bottom">
				<span :class="$style.username"><MkAcct :user="user" :detail="true"/></span>
				<span v-if="user.isLocked"><i class="ti ti-lock"></i></span>
				<span v-if="user.isBot"><i class="ti ti-robot"></i></span>
			</div>
		</div>

		<template v-if="$i || !user.requireSigninToViewContents">
			<div v-if="user.followedMessage != null" :class="$style.followedMessage">
				<MkFukidashi :class="$style.fukidashi" :tail="narrow ? 'none' : 'left'" negativeMargin>
					<div :class="$style.messageHeader">{{ i18n.ts.messageToFollower }}</div>
					<div><MkSparkle><Mfm :plain="true" :text="user.followedMessage" :author="user" class="_selectable"/></MkSparkle></div>
				</MkFukidashi>
			</div>
			<MkFoldableSection v-if="user.roles.length > 0" :class="$style.roleFolder" :expanded="user.roles.length < 5">
				<template #header>{{ i18n.ts.roles }}</template>
				<div :class="$style.roles">
					<span
						v-for="role in user.roles"
						:key="role.id"
						v-tooltip="role.description"
						:class="[$style.role, { [$style.rainbow]: role.isRainbow }]"
						:style="role.isRainbow || !role.color ? {} : { '--color': role.color }"
					>
						<MkA v-adaptive-bg :to="`/roles/${role.id}`">
							<img v-if="role.iconUrl" style="height: 1.3em; vertical-align: -22%;" :src="role.iconUrl"/>
							{{ role.name }}
						</MkA>
					</span>
				</div>
			</MkFoldableSection>
			<MkFoldableSection v-if="communityRoles.length > 0" :class="$style.roleFolder" :expanded="communityRoles.length < 5">
				<template #header>{{ i18n.ts.community + " " + i18n.ts.roles }}</template>
				<div :class="$style.roles">
					<span
						v-for="role in communityRoles"
						:key="role.id"
						v-tooltip="role.description"
						:class="[$style.role, { [$style.rainbow]: role.isRainbow }]"
						:style="role.isRainbow || !role.color ? {} : { '--color': role.color }"
					>
						<MkA v-adaptive-bg :to="`/roles/${role.id}`">
							<img v-if="role.iconUrl" style="height: 1.3em; vertical-align: -22%;" :src="role.iconUrl"/>
							{{ role.name }}
						</MkA>
					</span>
				</div>
			</MkFoldableSection>
			<div v-if="iAmModerator" :class="$style.moderationNote">
				<MkTextarea v-if="editModerationNote || (moderationNote != null && moderationNote !== '')" v-model="moderationNote" manualSave @savingStateChange="(changed) => { isModerationNoteDirty = changed; }">
					<template #label>{{ i18n.ts.moderationNote }}</template>
					<template #caption>{{ i18n.ts.moderationNoteDescription }}</template>
				</MkTextarea>
				<div v-else>
					<MkButton small @click="editModerationNote = true">{{ i18n.ts.addModerationNote }}</MkButton>
				</div>
			</div>
			<div v-if="isEditingMemo || memoDraft" :class="[$style.memo, { [$style.noMemo]: !memoDraft }]">
				<div :class="$style.heading">{{ i18n.ts.memo }}</div>
				<textarea
					ref="memoTextareaEl"
					v-model="memoDraft"
					v-autosize
					rows="1"
					@focus="isEditingMemo = true"
					@blur="updateMemo"
					@input="adjustMemoTextarea"
				></textarea>
			</div>
			<div :class="$style.description">
				<MkOmit>
					<Mfm v-if="user.description" :text="user.description" :isNote="false" :author="user" class="_selectable"/>
					<p v-else :class="$style.empty">{{ i18n.ts.noAccountDescription }}</p>
					<div v-if="user.description && isForeignLanguage">
						<MkButton v-if="!(translating || translation)" :class="$style.translateButton" small @click="translate"><i class="ti ti-language-hiragana"></i> {{ i18n.ts.translateProfile }}</MkButton>
						<MkButton v-else :class="$style.translateButton" small @click="translation = null"><i class="ti ti-x"></i> {{ i18n.ts.close }}</MkButton>
					</div>
				</MkOmit>
			</div>
			<div :class="[$style.fields, $style.system]">
				<dl v-if="user.location" :class="$style.field">
					<dt :class="$style.name"><i class="ti ti-map-pin ti-fw"></i> {{ i18n.ts.location }}</dt>
					<dd :class="$style.value">{{ user.location }}</dd>
				</dl>
				<dl v-if="user.birthday" :class="$style.field">
					<dt :class="$style.name"><i class="ti ti-cake ti-fw"></i> {{ i18n.ts.birthday }}</dt>
					<dd :class="$style.value">{{ user.birthday.replace('-', '/').replace('-', '/') }} ({{ i18n.tsx.yearsOld({ age }) }})</dd>
				</dl>
				<dl :class="$style.field">
					<dt :class="$style.name"><i class="ti ti-calendar ti-fw"></i> {{ i18n.ts.registeredDate }}</dt>
					<dd :class="$style.value">{{ dateString(user.createdAt) }} (<MkTime :time="user.createdAt"/>)</dd>
				</dl>
			</div>
			<div v-if="user.fields.length > 0" :class="$style.fields">
				<dl v-for="(field, i) in user.fields" :key="i" :class="$style.field">
					<dt :class="$style.name">
						<Mfm :text="field.name" :author="user" :plain="true" :colored="false" class="_selectable"/>
					</dt>
					<dd :class="$style.value">
						<Mfm :text="field.value" :author="user" :colored="false" class="_selectable"/>
						<i v-if="user.verifiedLinks.includes(field.value)" v-tooltip:dialog="i18n.ts.verifiedLink" class="ti ti-circle-check" :class="$style.verifiedLink"></i>
					</dd>
				</dl>
			</div>
			<div :class="$style.status">
				<MkA :to="userPage(user, 'notes')">
					<b>{{ number(user.notesCount) }}</b>
					<span>{{ i18n.ts.notes }}</span>
				</MkA>
				<MkA v-if="isFollowingVisibleForMe(user)" :to="userPage(user, 'following')">
					<b>{{ number(user.followingCount) }}</b>
					<span>{{ i18n.ts.following }}</span>
				</MkA>
				<MkA v-if="isFollowersVisibleForMe(user)" :to="userPage(user, 'followers')">
					<b>{{ number(user.followersCount) }}</b>
					<span>{{ i18n.ts.followers }}</span>
				</MkA>
			</div>
		</template>
		<div v-else>
			<MkResult type="empty" :text="i18n.ts.pleaseLoginToViewProfile">
				<MkButton primary rounded :class="$style.loginButton" @click="showLogin">
					<i class="ti ti-login-2"></i> {{ i18n.ts.login }}
				</MkButton>
			</MkResult>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue';
import MkFollowButton from '@/components/MkFollowButton.vue';
import MkAccountMoved from '@/components/MkAccountMoved.vue';
import MkFukidashi from '@/components/MkFukidashi.vue';
import MkRemoteCaution from '@/components/MkRemoteCaution.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkOmit from '@/components/MkOmit.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkButton from '@/components/MkButton.vue';
import MkFoldableSection from '@/components/MkFoldableSection.vue';
import { getUserMenu } from '@/utility/get-user-menu.js';
import number from '@/filters/number.js';
import { userPage } from '@@/js/user.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i, iAmModerator } from '@/i.js';
import { dateString } from '@/filters/date.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { isFollowingVisibleForMe, isFollowersVisibleForMe } from '@/utility/isFfVisibleForMe.js';
import { useRouter } from '@/router.js';
import { getStaticImageUrl, rewriteProxiedImageUrl } from '@/utility/media-proxy.js';
import { editNickname } from '@/utility/edit-nickname';
import MkSparkle from '@/components/MkSparkle.vue';
import { prefer } from '@/preferences.js';
import { pleaseLogin } from '@/utility/please-login.js';
import { useBannerParallax } from '@/composables/use-banner-parallax.js';
import type { UserHomeUser, UserHomeUserPatch } from './home.types.js';

function calcAge(birthdate: string): number {
	const date = new Date(birthdate);
	const now = new Date();

	let yearDiff = now.getFullYear() - date.getFullYear();
	const monthDiff = now.getMonth() - date.getMonth();
	const pastDate = now.getDate() < date.getDate();

	if (monthDiff < 0 || (monthDiff === 0 && pastDate)) {
		yearDiff--;
	}

	return yearDiff;
}

const props = defineProps<{
	user: UserHomeUser;
	narrow: boolean | null;
}>();

const emit = defineEmits<{
	(ev: 'update:user', value: UserHomeUser): void;
}>();

const router = useRouter();

const communityRoles = computed(() => props.user.communityRoles ?? []);
const bannerEl = useTemplateRef<HTMLElement>('bannerEl');
const memoTextareaEl = useTemplateRef<HTMLTextAreaElement>('memoTextareaEl');
const memoDraft = ref(props.user.memo);
const isEditingMemo = ref(false);
const moderationNote = ref(props.user.moderationNote ?? '');
const editModerationNote = ref(false);
const isModerationNoteDirty = ref(false);
const translation = ref<string | null>(null);
const translating = ref(false);
// TODO: Enable translation detection once the service is implemented; keep false to avoid exposing unfinished UI.
const isForeignLanguage = computed(() => false);

useBannerParallax(bannerEl);

function emitUserUpdate(patch: UserHomeUserPatch) {
	emit('update:user', {
		...props.user,
		...patch,
		communityRoles: patch.communityRoles ?? props.user.communityRoles ?? [],
	});
}

watch(moderationNote, async (newValue) => {
	// 再取得した値を同期しただけの場合は保存しない
	if (newValue === (props.user.moderationNote ?? '')) return;
	await misskeyApi('admin/update-user-note', { userId: props.user.id, text: newValue });
	emitUserUpdate({ id: props.user.id, moderationNote: newValue });
});

const style = computed(() => {
	if (props.user.bannerUrl == null) return {};
	if (prefer.s.disableShowingAnimatedImages) {
		return {
			backgroundImage: `url(${JSON.stringify(getStaticImageUrl(props.user.bannerUrl))})`,
		};
	} else {
		return {
			backgroundImage: `url(${JSON.stringify(rewriteProxiedImageUrl(props.user.bannerUrl))})`,
		};
	};
});

const age = computed(() => {
	return props.user.birthday ? calcAge(props.user.birthday) : NaN;
});

function menu(ev: PointerEvent) {
	const { menu, cleanup } = getUserMenu(props.user, router);
	os.popupMenu(menu, ev.currentTarget ?? ev.target).finally(cleanup);
}

function showMemoTextarea() {
	isEditingMemo.value = true;
	nextTick(() => {
		memoTextareaEl.value?.focus();
	});
}

function adjustMemoTextarea() {
	if (!memoTextareaEl.value) return;
	memoTextareaEl.value.style.height = '0px';
	memoTextareaEl.value.style.height = `${memoTextareaEl.value.scrollHeight}px`;
}

async function translate() {
	if (translating.value) return;
	translating.value = true;
	try {
		// Translation service not implemented yet; keep UI responsive.
		translation.value = null;
	} finally {
		translating.value = false;
	}
}

async function updateMemo() {
	await misskeyApi('users/update-memo', {
		memo: memoDraft.value,
		userId: props.user.id,
	});
	isEditingMemo.value = false;
}

watch(() => props.user, () => {
	// 編集中は上書きしない (入力中の内容を消してしまう)
	if (!isModerationNoteDirty.value) moderationNote.value = props.user.moderationNote ?? '';
	if (isEditingMemo.value) return;
	memoDraft.value = props.user.memo;
});

function showLogin() {
	pleaseLogin();
}

onMounted(() => {
	nextTick(() => {
		adjustMemoTextarea();
	});
});
</script>

<style lang="scss" module>
.profileMain {
	position: relative;
	overflow: clip;

	> .bannerContainer {
		position: relative;
		--bannerHeight: 250px;
		height: var(--bannerHeight);
		overflow: clip;

		> .banner {
			width: 100%;
			height: 100%;
			background-size: cover;
			background-color: #4c5e6d;
			background-repeat: repeat-y;
			background-position-x: center;
			background-position-y: 50%;
			will-change: background-position-y;
		}

		> .fade {
			position: absolute;
			bottom: 0;
			left: 0;
			width: 100%;
			height: 78px;
			background: linear-gradient(transparent, rgba(#000, 0.7));
		}

		> .followed {
			position: absolute;
			top: 12px;
			left: 12px;
			padding: 4px 8px;
			color: #fff;
			background: rgba(0, 0, 0, 0.7);
			font-size: 0.7em;
			border-radius: 6px;
		}

		> .actions {
			position: absolute;
			top: 12px;
			right: 12px;
			-webkit-backdrop-filter: var(--MI-blur, blur(8px));
			backdrop-filter: var(--MI-blur, blur(8px));
			background: rgba(0, 0, 0, 0.2);
			padding: 8px;
			border-radius: 24px;

			> .menu {
				vertical-align: bottom;
				height: 31px;
				width: 31px;
				color: #fff;
				text-shadow: 0 0 8px #000;
				font-size: 16px;
			}

			> .koudoku {
				margin-left: 4px;
				vertical-align: bottom;
			}
		}

		> .title {
			position: absolute;
			bottom: 0;
			left: 0;
			width: 100%;
			padding: 0 0 8px 154px;
			box-sizing: border-box;
			color: #fff;

			> .name {
				display: flex;
				gap: 8px;
				margin: -10px;
				padding: 10px;
				line-height: 32px;
				font-weight: bold;
				font-size: 1.8em;
				filter: drop-shadow(0 0 4px #000);

				> .nickname-button {
					-webkit-backdrop-filter: var(--blur, blur(8px));
					backdrop-filter: var(--blur, blur(8px));
					background: rgba(0, 0, 0, 0.2);
					color: #ccc;
					font-size: 0.7em;
					line-height: 1;
					width: 1.8em;
					height: 1.8em;
					border-radius: 100%;
				}
			}

			> .bottom {
				> * {
					display: inline-block;
					margin-right: 16px;
					line-height: 20px;
					opacity: 0.8;

					&.username {
						font-weight: bold;
					}
				}

				> .addNoteButton {
					background: rgba(0, 0, 0, 0.2);
					color: #fff;
					-webkit-backdrop-filter: var(--MI-blur, blur(8px));
					backdrop-filter: var(--MI-blur, blur(8px));
					border-radius: 24px;
					padding: 4px 8px;
					font-size: 80%;
				}
			}
		}
	}

	> .title {
		display: none;
		text-align: center;
		padding: 50px 8px 16px 8px;
		font-weight: bold;
		border-bottom: solid 0.5px var(--MI_THEME-divider);

		> .bottom {
			> * {
				display: inline-block;
				margin-right: 8px;
				opacity: 0.8;
			}
		}

		> .nickname-button {
			margin-left: 8px;
		}
	}

	> .avatar {
		display: block;
		position: absolute;
		top: 170px;
		left: 16px;
		z-index: 2;
		width: 120px;
		height: 120px;
		box-shadow: 1px 1px 3px rgba(#000, 0.2);
	}

	> .followedMessage {
		padding: 24px 24px 0 154px;

		> .fukidashi {
			display: block;
			--fukidashi-bg: color-mix(in srgb, var(--MI_THEME-accent), var(--MI_THEME-panel) 85%);
			--fukidashi-radius: 16px;
			font-size: 0.9em;

			.messageHeader {
				opacity: 0.7;
				font-size: 0.85em;
			}
		}
	}

	> .roleFolder {
		padding: 12px 12px 0 154px;

		.roles {
			padding: 10px 0px 0 8px;
			font-size: 0.95em;
			display: flex;
			flex-wrap: wrap;
			gap: 8px;

			> .role {
				border: solid 1px var(--color, var(--divider));
				border-radius: 999px;
				margin-right: 4px;
				padding: 3px 8px;

				&.rainbow {
					position: relative;
					border: none;

					&::before {
						content: '';
						position: absolute;
						top: 0;
						left: 0;
						right: 0;
						bottom: 0;
						border-radius: 999px;
						background: linear-gradient(
							to right,
							#ff0000, /* Red */
							#ff7f00, /* Orange */
							#ffff00, /* Yellow */
							#00ff00, /* Green */
							#00ffff, /* Cyan */
							#0000ff, /* Blue */
							#8b00ff  /* Violet */
						);
						padding: 1px;
						-webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
						-webkit-mask-composite: xor;
						mask-composite: exclude;
						animation: rainbowSpin 5s linear infinite;
						opacity: 0.7;
					}

					a {
						background-image: linear-gradient(
							to right,
							#ff0000, /* Red */
							#ff7f00, /* Orange */
							#ffff00, /* Yellow */
							#00ff00, /* Green */
							#00ffff, /* Cyan */
							#0000ff, /* Blue */
							#8b00ff  /* Violet */
						);
						background-size: 200% auto;
						color: transparent !important;
						-webkit-background-clip: text;
						background-clip: text;
						animation: rainbowTextSpin 5s linear infinite;
						opacity: 0.7;
					}
				}
			}
		}
	}

	@keyframes rainbowSpin {
		0% {
			background-position: 0% 50%;
		}
		100% {
			background-position: 100% 50%;
		}
	}

	@keyframes rainbowTextSpin {
		0% {
			background-position: 0% 50%;
		}
		100% {
			background-position: 200% 50%;
		}
	}

	> .moderationNote {
		margin: 12px 24px 0 154px;
	}

	> .memo {
		margin: 12px 24px 0 154px;
		background: transparent;
		color: var(--MI_THEME-fg);
		border: 1px solid var(--MI_THEME-divider);
		border-radius: 8px;
		padding: 8px;
		line-height: 0;

		> .heading {
			text-align: left;
			color: color(from var(--MI_THEME-fg) srgb r g b / 0.5);
			line-height: 1.5;
			font-size: 85%;
		}

		textarea {
			margin: 0;
			padding: 0;
			resize: none;
			border: none;
			outline: none;
			width: 100%;
			height: auto;
			min-height: 0;
			line-height: 1.5;
			color: var(--MI_THEME-fg);
			overflow: hidden;
			background: transparent;
			font-family: inherit;
		}
	}

	> .description {
		padding: 24px 24px 24px 154px;
		font-size: 0.95em;

		> .empty {
			margin: 0;
			opacity: 0.5;
		}
	}

	> .fields {
		padding: 24px;
		font-size: 0.9em;
		border-top: solid 0.5px var(--MI_THEME-divider);

		> .field {
			display: flex;
			padding: 0;
			margin: 0;
			align-items: center;

			&:not(:last-child) {
				margin-bottom: 8px;
			}

			> .name {
				width: 30%;
				overflow: hidden;
				white-space: nowrap;
				text-overflow: ellipsis;
				font-weight: bold;
				text-align: center;
			}

			> .value {
				width: 70%;
				overflow: hidden;
				white-space: nowrap;
				text-overflow: ellipsis;
				margin: 0;
			}
		}

		&.system > .field > .name {
		}
	}

	> .status {
		display: flex;
		padding: 24px;
		border-top: solid 0.5px var(--MI_THEME-divider);

		> a {
			flex: 1;
			text-align: center;

			&.active {
				color: var(--MI_THEME-accent);
			}

			&:hover {
				text-decoration: none;
			}

			> b {
				display: block;
				line-height: 16px;
			}

			> span {
				font-size: 70%;
			}
		}
	}
}

@container (max-width: 500px) {
	.profileMain {
		> .bannerContainer {
			--bannerHeight: 140px;
			height: var(--bannerHeight);

			> .fade {
				display: none;
			}

			> .title {
				display: none;
			}
		}

		> .title {
			display: block;
		}

		> .avatar {
			top: 90px;
			left: 0;
			right: 0;
			width: 92px;
			height: 92px;
			margin: auto;
		}

		> .followedMessage {
			padding: 16px 16px 0 16px;
		}

		> .roleFolder {
			padding: 8px 16px 0 16px;

			.roles {
				padding: 8px 8px 0 8px;
				justify-content: center;
			}
		}

		> .moderationNote {
			margin: 16px 16px 0 16px;
		}

		> .memo {
			margin: 16px 16px 0 16px;
		}

		> .description {
			padding: 16px;
			text-align: center;
		}

		> .fields {
			padding: 16px;
		}

		> .status {
			padding: 16px;
		}
	}
}

@supports (view-timeline-name: --name) {
	.profileMain {
		> .bannerContainer {
			view-timeline-name: --bannerParallax;
			view-timeline-inset: var(--bannerParallaxInset, auto);
			view-timeline-axis: block;

			> .banner {
				animation: bannerParallaxKeyframes linear both;
				animation-timeline: --bannerParallax;
				animation-range: cover;
			}
		}
	}
}

@keyframes bannerParallaxKeyframes {
	from {
		background-position-y: 50%;
	}
	to {
		background-position-y: calc(50% + var(--bannerHeight, 250px) / 3);
	}
}

.verifiedLink {
	margin-left: 4px;
	color: var(--MI_THEME-success);
}

.loginButton {
	margin-left: auto;
	margin-right: auto;
	justify-content: center;
	align-items: center;
	display: flex;
}
</style>
