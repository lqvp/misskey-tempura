/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, ref } from 'vue';
import type { Ref } from 'vue';
import * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import { miLocalStorage } from '@/local-storage.js';
import * as os from '@/os.js';
import { ensureSignin } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { store } from '@/store.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import type { PostFormProps, PostFormVisibility } from '@/types/post-form.js';

type ValueContainer<T> = {
	value: T;
};

type PostFormChannel = NonNullable<PostFormProps['channel']>;

export function usePostFormVisibility(options: {
	initialVisibility?: PostFormVisibility;
	initialLocalOnly?: boolean;
	initialVisibleUsers?: Misskey.entities.UserLite[];
	specified?: Misskey.entities.UserLite;
	replyTargetNote: ValueContainer<Misskey.entities.Note | null | undefined>;
	targetChannel: ValueContainer<PostFormChannel | null | undefined>;
	visibilityButton: ValueContainer<HTMLElement | null>;
	text: Ref<string>;
	mock: boolean;
}) {
	const $i = ensureSignin();
	const localOnly = ref(options.initialLocalOnly ?? (prefer.s.rememberNoteVisibility ? store.s.localOnly : prefer.s.defaultNoteLocalOnly));
	const visibility = ref<PostFormVisibility>(options.initialVisibility ?? (prefer.s.rememberNoteVisibility ? store.s.visibility : prefer.s.defaultNoteVisibility));
	const visibleUsers = ref<Misskey.entities.UserLite[]>([]);

	if (options.initialVisibleUsers) {
		options.initialVisibleUsers.forEach(user => pushVisibleUser(user));
	}

	function pushVisibleUser(user: Misskey.entities.UserLite) {
		if (!visibleUsers.value.some(u => u.username === user.username && u.host === user.host)) {
			visibleUsers.value.push(user);
		}
	}

	function addVisibleUser() {
		os.selectUser().then(user => {
			pushVisibleUser(user);

			if (!options.text.value.toLowerCase().includes(`@${user.username.toLowerCase()}`)) {
				options.text.value = `@${Misskey.acct.toString(user)} ${options.text.value}`;
			}
		});
	}

	function removeVisibleUser(id: string) {
		visibleUsers.value = visibleUsers.value.filter(u => u.id !== id);
	}

	function applyInitialVisibilityContext() {
		if ($i.isSilenced && visibility.value === 'public') {
			visibility.value = 'home';
		}

		if (options.targetChannel.value) {
			visibility.value = 'public';
			localOnly.value = true; // TODO: チャンネルが連合するようになった折には消す
		}

		const reply = options.replyTargetNote.value;

		// 公開以外へのリプライ時は元の公開範囲を引き継ぐ
		if (reply && ['home', 'followers', 'specified'].includes(reply.visibility)) {
			if (reply.visibility === 'home' && visibility.value === 'followers') {
				visibility.value = 'followers';
			} else if (['home', 'followers'].includes(reply.visibility) && visibility.value === 'specified') {
				visibility.value = 'specified';
			} else {
				visibility.value = reply.visibility;
			}

			if (visibility.value === 'specified') {
				if (reply.visibleUserIds) {
					misskeyApi('users/show', {
						userIds: reply.visibleUserIds.filter(userId => userId !== $i.id && userId !== reply.userId),
					}).then(users => {
						users.forEach(user => pushVisibleUser(user));
					});
				}

				if (reply.userId !== $i.id) {
					pushVisibleUser(reply.user);
				}
			}
		}

		// #region semi-public note
		// セミパブリックノートへのリプライは元の公開範囲を引き継ぐ
		if (reply && reply.dontShowOnLtl === true && $i.policies.canPublicNonLtlNote) {
			visibility.value = 'public_non_ltl';
		}

		// 自身のセミパブリックノートへのリプライである場合かつパブリック投稿へのリプライでセミパブリック投稿にする
		if (reply && reply.visibility === 'public' && reply.reply?.userId === $i.id && reply.reply.dontShowOnLtl === true) {
			visibility.value = 'public_non_ltl';
		}
		// #endregion

		if (options.specified) {
			visibility.value = 'specified';
			pushVisibleUser(options.specified);
		}
	}

	function setVisibility() {
		if (options.targetChannel.value) {
			visibility.value = 'public';
			localOnly.value = true; // TODO: チャンネルが連合するようになった折には消す
			return;
		}

		const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkVisibilityPicker.vue')), {
			currentVisibility: visibility.value,
			isSilenced: $i.isSilenced,
			anchorElement: options.visibilityButton.value,
			isPublicNonLtlRestrected: $i.policies.canPublicNonLtlNote !== true || options.mock,
			...(options.replyTargetNote.value ? { isReplyVisibilitySpecified: options.replyTargetNote.value.visibility === 'specified' } : {}),
		}, {
			changeVisibility: value => {
				visibility.value = value;
				if (prefer.s.rememberNoteVisibility) {
					store.set('visibility', visibility.value);
				}
			},
			closed: () => dispose(),
		});
	}

	async function toggleLocalOnly() {
		if (options.targetChannel.value) {
			visibility.value = 'public';
			localOnly.value = true; // TODO: チャンネルが連合するようになった折には消す
			return;
		}

		const neverShowInfo = miLocalStorage.getItem('neverShowLocalOnlyInfo');

		if (!localOnly.value && neverShowInfo !== 'true') {
			const confirm = await os.actions({
				type: 'question',
				title: i18n.ts.disableFederationConfirm,
				text: i18n.ts.disableFederationConfirmWarn,
				actions: [
					{
						value: 'yes' as const,
						text: i18n.ts.disableFederationOk,
						primary: true,
					},
					{
						value: 'neverShow' as const,
						text: `${i18n.ts.disableFederationOk} (${i18n.ts.neverShow})`,
						danger: true,
					},
					{
						value: 'no' as const,
						text: i18n.ts.cancel,
					},
				],
			});
			if (confirm.canceled) return;
			if (confirm.result === 'no') return;

			if (confirm.result === 'neverShow') {
				miLocalStorage.setItem('neverShowLocalOnlyInfo', 'true');
			}
		}

		localOnly.value = !localOnly.value;
		if (prefer.s.rememberNoteVisibility) {
			store.set('localOnly', localOnly.value);
		}
	}

	return {
		visibility,
		localOnly,
		visibleUsers,
		pushVisibleUser,
		addVisibleUser,
		removeVisibleUser,
		applyInitialVisibilityContext,
		setVisibility,
		toggleLocalOnly,
	};
}
