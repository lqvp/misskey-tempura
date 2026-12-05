/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { entity as FederationChart } from '@/core/chart/charts/entities/federation.js';
import { entity as NotesChart } from '@/core/chart/charts/entities/notes.js';
import { entity as UsersChart } from '@/core/chart/charts/entities/users.js';
import { entity as ActiveUsersChart } from '@/core/chart/charts/entities/active-users.js';
import { entity as InstanceChart } from '@/core/chart/charts/entities/instance.js';
import { entity as PerUserNotesChart } from '@/core/chart/charts/entities/per-user-notes.js';
import { entity as PerUserPvChart } from '@/core/chart/charts/entities/per-user-pv.js';
import { entity as DriveChart } from '@/core/chart/charts/entities/drive.js';
import { entity as PerUserReactionsChart } from '@/core/chart/charts/entities/per-user-reactions.js';
import { entity as PerUserFollowingChart } from '@/core/chart/charts/entities/per-user-following.js';
import { entity as PerUserDriveChart } from '@/core/chart/charts/entities/per-user-drive.js';
import { entity as ApRequestChart } from '@/core/chart/charts/entities/ap-request.js';

import { entity as TestChart } from '@/core/chart/charts/entities/test.js';
import { entity as TestGroupedChart } from '@/core/chart/charts/entities/test-grouped.js';
import { entity as TestUniqueChart } from '@/core/chart/charts/entities/test-unique.js';
import { entity as TestIntersectionChart } from '@/core/chart/charts/entities/test-intersection.js';

export const entities = [
	FederationChart.hour, FederationChart.day,
	NotesChart.hour, NotesChart.day,
	UsersChart.hour, UsersChart.day,
	ActiveUsersChart.hour, ActiveUsersChart.day,
	InstanceChart.hour, InstanceChart.day,
	PerUserNotesChart.hour, PerUserNotesChart.day,
	PerUserPvChart.hour, PerUserPvChart.day,
	DriveChart.hour, DriveChart.day,
	PerUserReactionsChart.hour, PerUserReactionsChart.day,
	PerUserFollowingChart.hour, PerUserFollowingChart.day,
	PerUserDriveChart.hour, PerUserDriveChart.day,
	ApRequestChart.hour, ApRequestChart.day,

	...(process.env.NODE_ENV === 'test' ? [
		TestChart.hour, TestChart.day,
		TestGroupedChart.hour, TestGroupedChart.day,
		TestUniqueChart.hour, TestUniqueChart.day,
		TestIntersectionChart.hour, TestIntersectionChart.day,
	] : []),
];
