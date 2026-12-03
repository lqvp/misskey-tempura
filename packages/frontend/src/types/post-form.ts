/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import type { MaybeRef } from 'vue';
import type { PostFormActionKey } from '@/utility/post-form.js';

export type PostFormVisibility = (typeof Misskey.noteVisibilities)[number];

export type PostFormFooterActionDefinition = {
	hide?: MaybeRef<boolean>;
	active?: MaybeRef<boolean>;
	action?: (ev: MouseEvent) => void;
};

export type PostFormFooterActionRegistry = Record<PostFormActionKey, PostFormFooterActionDefinition>;

export interface PostFormProps {
	reply?: Misskey.entities.Note | null;
	renote?: Misskey.entities.Note | null;
	channel?: {
		id: string;
		name: string;
		color: string;
		isSensitive: boolean;
		allowRenoteToExternal: boolean;
		userId: string | null;
	} | null;
	mention?: Misskey.entities.User;
	specified?: Misskey.entities.UserLite;
	initialText?: string;
	initialCw?: string;
	initialVisibility?: (typeof Misskey.noteVisibilities)[number];
	initialFiles?: Misskey.entities.DriveFile[];
	initialLocalOnly?: boolean;
	initialVisibleUsers?: Misskey.entities.UserLite[];
	initialNote?: Misskey.entities.Note & {
		isSchedule?: boolean,
	};
	instant?: boolean;
};
