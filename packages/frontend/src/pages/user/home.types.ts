/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export type UserHomeUser = Misskey.entities.UserDetailed & {
	communityRoles?: Misskey.entities.RoleLite[];
};

export type UserHomeUserPatch = { id: string } & Partial<UserHomeUser>;
