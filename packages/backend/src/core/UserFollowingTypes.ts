/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiLocalUser, MiRemoteUser, MiUser } from '@/models/User.js';

export type FollowLocalUser = MiLocalUser | {
	id: MiLocalUser['id'];
	host: MiLocalUser['host'];
	uri: MiLocalUser['uri'];
};

export type FollowRemoteUser = MiRemoteUser | {
	id: MiRemoteUser['id'];
	host: MiRemoteUser['host'];
	uri: MiRemoteUser['uri'];
	inbox: MiRemoteUser['inbox'];
};

export type FollowUser = FollowLocalUser | FollowRemoteUser;

export type FollowUserReference = {
	id: MiUser['id'];
	host: MiUser['host'];
};

export type FollowUserShape = FollowUserReference & {
	uri: MiUser['uri'];
	inbox?: MiUser['inbox'];
	sharedInbox?: MiUser['sharedInbox'];
};
