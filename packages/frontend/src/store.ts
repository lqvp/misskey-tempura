/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { markRaw } from 'vue';
import * as Misskey from 'misskey-js';
import { prefersReducedMotion } from '@@/js/config.js';
import { hemisphere } from '@@/js/intl-const.js';
import type { DeviceKind } from '@/utility/device-kind.js';
import type { TIPS } from '@/tips.js';
import { Pizzax } from '@/lib/pizzax.js';
import { DEFAULT_DEVICE_KIND } from '@/utility/device-kind.js';

/**
 * 「状態」を管理するストア(not「設定」)
 */
export const store = markRaw(
	new Pizzax('base', {
		accountSetupWizard: {
			where: 'account',
			default: 0,
		},
		tips: {
			where: 'device',
			default: {} as Partial<Record<(typeof TIPS)[number], boolean>>, // true = 既読
		},
		defaultScheduledNoteDelete: {
			where: 'account',
			default: false,
		},
		defaultScheduledNoteDeleteTime: {
			where: 'account',
			default: 86400000,
		},
		pastedFileName: {
			where: 'account',
			default: 'yyyy-MM-dd HH-mm-ss [{{number}}]',
		},
		memo: {
			where: 'account',
			default: null as string | null,
		},
		reactionAcceptance: {
			where: 'account',
			default: null as
				| 'likeOnly'
				| 'likeOnlyForRemote'
				| 'nonSensitiveOnly'
				| 'nonSensitiveOnlyForLocalLikeOnlyForRemote'
				| null,
		},
		mutedAds: {
			where: 'account',
			default: [] as string[],
		},
		postFormActions: {
			where: 'deviceAccount',
			default: [
				'attachFileUpload',
				'attachFileFromDrive',
				'poll',
				'scheduledNoteDelete',
				'useCw',
				'mention',
				'hashtags',
				'plugins',
				'addMfmFunction',
			],
		},
		visibility: {
			where: 'deviceAccount',
			default: 'public' as (typeof Misskey.noteVisibilities)[number],
		},
		localOnly: {
			where: 'deviceAccount',
			default: false,
		},
		showPreview: {
			where: 'device',
			default: false,
		},
		tl: {
			where: 'deviceAccount',
			default: {
				src: 'home' as
					| 'home'
					| 'local'
					| 'social'
					| 'global'
					| `list:${string}`
					| `custom:${string}`,
				userList: null as Misskey.entities.UserList | null,
				filter: {
					withReplies: true,
					withRenotes: true,
					withSensitive: true,
					onlyFiles: false,
				},
			},
		},
		darkMode: {
			where: 'device',
			default: false,
		},
		realtimeMode: {
			where: 'device',
			default: true,
		},
		recentlyUsedEmojis: {
			where: 'device',
			default: [] as string[],
		},
		recentlyUsedUsers: {
			where: 'device',
			default: [] as string[],
		},
		menuDisplay: {
			where: 'device',
			default: 'sideFull' as 'sideFull' | 'sideIcon' /* | 'top' */,
		},
		postFormWithHashtags: {
			where: 'device',
			default: false,
		},
		postFormHashtags: {
			where: 'device',
			default: '',
		},
		additionalUnicodeEmojiIndexes: {
			where: 'device',
			default: {} as Record<string, Record<string, string[]>>,
		},
		pluginTokens: {
			where: 'deviceAccount',
			default: {} as Record<string, string>, // plugin id, token
		},
		pluginTokenPermissions: {
			where: 'deviceAccount',
			default: {} as Record<string, (typeof Misskey.permissions)[number][]>, // plugin id, permissions approved for the token
		},
		pluginTokenApprovedVersions: {
			where: 'deviceAccount',
			default: {} as Record<string, string>, // plugin id, server extension updatedAt approved for the token
		},
		pendingTokenRevocations: {
			where: 'deviceAccount',
			default: [] as string[], // tokens whose revocation failed and must be retried
		},
		accountTokens: {
			where: 'device',
			default: {} as Record<string, string>, // host/userId, token
		},
		accountInfos: {
			where: 'device',
			default: {} as Record<string, Misskey.entities.MeDetailed>, // host/userId, user
		},

		enablePreferencesAutoCloudBackup: {
			where: 'device',
			default: false,
		},
		showPreferencesAutoCloudBackupSuggestion: {
			where: 'device',
			default: true,
		},
		showStoragePersistenceSuggestion: {
			where: 'device',
			default: true,
		},
		showPwaInstallSuggestion: {
			where: 'device',
			default: true,
		},

		// tempura 独自のキー (upstream の prefer 移行に伴い store.ts から消えたものを復元)
		rememberNoteVisibility: {
			where: 'account',
			default: false,
		},
		defaultNoteVisibility: {
			where: 'account',
			default: 'public' as (typeof Misskey.noteVisibilities)[number],
		},
		defaultNoteLocalOnly: {
			where: 'account',
			default: false,
		},
		nicknameMap: {
			where: 'account',
			default: {} as Record<string, string>,
		},
	}),
);

// TODO: 他のタブと永続化されたstateを同期

const PREFIX = 'miux:' as const;

interface Watcher {
	key: string;
	callback: (value: unknown) => void;
}
