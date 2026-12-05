<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkStickyContainer v-if="$i?.policies.canReadFollowHistory">
	<template #header>
		<MkPageHeader v-model:tab="tab" :actions="headerActions" :tabs="headerTabs"/>
	</template>
	<div class="_spacer" :style="`--MI_SPACER-w: ${spacerWidth}`">
		<MkSwiper v-model:tab="tab" :tabs="headerTabs">
			<div :key="tab" class="_gaps">
				<MkPagination :paginator="paginator">
					<template #empty>
						<div class="_fullinfo">
							<MkResult type="empty" :text="i18nScope === '_followHistory' ? i18n.ts._followHistory.empty : i18n.ts._followRequestHistory.empty"/>
						</div>
					</template>
					<template #default="{ items }: { items: HistoryItem[] }">
						<!-- 以下、共通のリスト表示テンプレート... -->
						<div class="mk-follow-requests _gaps">
							<div v-for="history in items" :key="history.id" class="history _panel" :class="getActionConfig(history.type).className">
								<MkAvatar
									v-if="hasUserProps(history[getActionConfig(history.type).avatarUser])"
									class="avatar"
									:user="ensureUser(history[getActionConfig(history.type).avatarUser])"
									indicator
									link
									preview
								/>
								<div v-else class="unknown-user">
									<span>?</span>
								</div>
								<div class="body">
									<div class="content">
										<div class="users">
											<MkA
												v-if="hasUserProps(history.fromUser)"
												v-user-preview="ensureUser(history.fromUser).id"
												class="name"
												:to="userPage(ensureUser(history.fromUser))"
											>
												<MkUserName v-if="hasUserProps(history.fromUser)" :user="ensureUser(history.fromUser)"/>
												<span v-else>unknown user</span>
											</MkA>
											<span v-else>unknown user</span>
											<i class="ti ti-arrow-right"></i>
											<MkA
												v-if="hasUserProps(history.toUser)"
												v-user-preview="ensureUser(history.toUser).id"
												class="name"
												:to="userPage(ensureUser(history.toUser))"
											>
												<MkUserName v-if="hasUserProps(history.toUser)" :user="ensureUser(history.toUser)"/>
												<span v-else>unknown user</span>
											</MkA>
											<span v-else>unknown user</span>
										</div>
										<p class="action">
											<i :class="getActionConfig(history.type).icon"></i>
											<span v-if="history.type === 'follow'">{{ i18n.tsx._followHistory.follow({ user: history.toUser?.name ?? history.toUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'unFollow'">{{ i18n.tsx._followHistory.unFollow({ user: history.toUser?.name ?? history.toUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'wasFollow'">{{ i18n.tsx._followHistory.wasFollow({ user: history.fromUser?.name ?? history.fromUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'wasUnFollow'">{{ i18n.tsx._followHistory.wasUnFollow({ user: history.fromUser?.name ?? history.fromUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'blocked'">{{ i18n.tsx._followHistory.blocked({ user: history.toUser?.name ?? history.toUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'unBlocked'">{{ i18n.tsx._followHistory.unBlocked({ user: history.toUser?.name ?? history.toUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'wasBlocked'">{{ i18n.tsx._followHistory.wasBlocked({ user: history.fromUser?.name ?? history.fromUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'wasUnBlocked'">{{ i18n.tsx._followHistory.wasUnBlocked({ user: history.fromUser?.name ?? history.fromUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'sent'">{{ i18n.tsx._followRequestHistory.sent({ user: history.toUser?.name ?? history.toUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'received'">{{ i18n.tsx._followRequestHistory.received({ user: history.fromUser?.name ?? history.fromUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'approved'">{{ i18n.tsx._followRequestHistory.approved({ user: history.toUser?.name ?? history.toUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'rejected'">{{ i18n.tsx._followRequestHistory.rejected({ user: history.toUser?.name ?? history.toUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'wasApproved'">{{ i18n.tsx._followRequestHistory.wasApproved({ user: history.fromUser?.name ?? history.fromUser?.username ?? i18n.ts.unknown }) }}</span>
											<span v-else-if="history.type === 'wasRejected'">{{ i18n.tsx._followRequestHistory.wasRejected({ user: history.fromUser?.name ?? history.fromUser?.username ?? i18n.ts.unknown }) }}</span>
										</p>
									</div>
									<div class="info">
										<time class="timestamp" :datetime="history.timestamp">{{ dateString(history.timestamp) }}</time>
									</div>
								</div>
							</div>
						</div>
					</template>
				</MkPagination>
			</div>
		</MkSwiper>
	</div>
</MkStickyContainer>
<div v-else>
	<XNotFound/>
</div>
</template>

<script lang="ts" setup>
import type { Endpoints } from 'misskey-js';
import type * as Misskey from 'misskey-js';
import { userPage } from '@tempura/frontend/filters/user.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { $i } from '@/i.js';
import MkSwiper from '@/components/MkSwiper.vue';
import { dateString } from '@/filters/date.js';
import XNotFound from '@/pages/not-found.vue';
import MkPagination from '@/components/MkPagination.vue';
import { useHistoryPage } from '@tempura/frontend/composables/useHistoryPage.js';

type HistoryEndpoint = 'following/history' | 'following/requests/history';
type HistoryItem = Endpoints[HistoryEndpoint]['res'][number];
const dummyUser: Misskey.entities.UserLite = {
	id: 'unknown',
	name: null,
	username: 'unknown',
	host: null,
	approved: true,
	emojis: {},
	avatarDecorations: [],
	avatarUrl: '',
	avatarBlurhash: null,
	onlineStatus: 'unknown',
};

const props = withDefaults(defineProps<{
	endpoint: HistoryEndpoint;
	actionConfig: Record<string, any>;
	i18nScope: string;
	pageTitle: string;
	pageIcon: string;
	spacerWidth?: string;
}>(), {
	spacerWidth: '900px',
});

const {
	tab,
	paginator,
	getActionConfig,
	headerActions,
	headerTabs,
} = useHistoryPage(props.endpoint, props.actionConfig, props.i18nScope);

function hasUserProps(user: any): boolean {
	return !!(user && (user.id || user.username || user.avatarUrl));
}

function ensureUser(user?: HistoryItem['fromUser'] | HistoryItem['toUser'] | null): Misskey.entities.UserLite {
	return (user ?? dummyUser) as Misskey.entities.UserLite;
}

definePage(() => ({
	title: props.pageTitle,
	icon: props.pageIcon,
}));
</script>

<style lang="scss" scoped>
.unknown-user {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 42px;
	height: 42px;
	border-radius: 8px;
	background: var(--panel);
	color: var(--fg);
	font-size: 1.2em;
	opacity: 0.5;
}

.mk-follow-requests {
	> .history {
		display: flex;
		padding: 16px;
		border: 2px solid transparent;
		transition: border-color 0.2s ease;

		&.history--follow {
			border-color: var(--MI_THEME-link);
		}

		&.history--unfollow {
			border-color: var(--MI_THEME-error);
		}

		&.history--wasfollow {
			border-color: var(--MI_THEME-success);
		}

		&.history--wasunfollow {
			border-color: var(--MI_THEME-error);
		}

		&.history--blocked {
			border-color: var(--MI_THEME-warn);
		}

		&.history--unblocked {
			border-color: var(--MI_THEME-renote);
		}

		&.history--wasblocked {
			border-color: var(--MI_THEME-warn);
		}

		&.history--wasunblocked {
			border-color: var(--MI_THEME-renote);
		}

		&.history--sent {
			border-color: var(--MI_THEME-link);
		}

		&.history--received {
			border-color: var(--MI_THEME-hashtag);
		}

		&.history--approved {
			border-color: var(--MI_THEME-success);
		}

		&.history--rejected {
			border-color: var(--MI_THEME-error);
		}

		> .avatar {
			display: block;
			flex-shrink: 0;
			margin: 0 12px 0 0;
			width: 42px;
			height: 42px;
			border-radius: 8px;
		}

		> .body {
			display: flex;
			flex-direction: column;
			flex: 1;
			gap: 4px;

			> .content {
				> .users {
					display: flex;
					align-items: center;
					gap: 8px;
					font-size: 15px;

					> .ti {
						opacity: 0.7;
					}
				}

				> .action {
					margin: 4px 0 0 0;
					opacity: 0.7;
					font-size: 14px;

					> .ti {
						margin-right: 4px;
					}
				}
			}

			> .info {
				font-size: 0.9em;
				opacity: 0.7;

				> .timestamp {
					margin-right: 8px;
				}
			}
		}
	}
}
</style>
