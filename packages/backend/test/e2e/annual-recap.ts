/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import * as Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { AnnualRecapImageService } from '@/core/AnnualRecapImageService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { DI } from '@/di-symbols.js';
import { MiAccessToken, MiAnnualRecap, MiChannel, MiDriveFile, MiNote, MiNoteReaction, MiUser, MiUserProfile } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';
import { genAidx } from '@/misc/id/aidx.js';
import AnnualRecapEndpoint from '@/server/api/endpoints/i/annual-recap.js';
import { api, initTestDb, relativeFetch, signup, uploadFile } from '../utils.js';

describe('Annual recap', () => {
	let moduleRef: TestingModule;
	let db: Awaited<ReturnType<typeof initTestDb>>;
	let endpoint: AnnualRecapEndpoint;
	let author: MiLocalUser;
	let otherUser: MiLocalUser;

	const idAt = (date: string) => genAidx(Date.parse(date));

	async function insertNote(date: string, data: Partial<MiNote> = {}, userId = author.id) {
		return await db.getRepository(MiNote).save({
			id: idAt(date),
			userId,
			text: 'activity',
			visibility: 'public',
			...data,
		});
	}

	beforeAll(async () => {
		const authorAccount = await signup({ username: 'recap_author' });
		const otherAccount = await signup({ username: 'recap_other' });
		db = await initTestDb(true);
		moduleRef = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
			providers: [AnnualRecapEndpoint],
		}).overrideProvider(DI.db).useValue(db).compile();
		await moduleRef.init();
		endpoint = moduleRef.get(AnnualRecapEndpoint);
		author = await db.getRepository(MiUser).findOneByOrFail({ id: authorAccount.id }) as MiLocalUser;
		otherUser = await db.getRepository(MiUser).findOneByOrFail({ id: otherAccount.id }) as MiLocalUser;
	});

	afterAll(async () => {
		await moduleRef?.close();
		if (db?.isInitialized) await db.destroy();
	});

	test('allows only first-party signed-in use', async () => {
		const anonymous = await api('i/annual-recap', {});
		expect(anonymous.status).toBe(400);
		expect((anonymous.body as any).error.code).toBe('ACCESS_DENIED');

		const thirdPartyToken = 'recap-third-party-token';
		await db.getRepository(MiAccessToken).save({
			id: idAt('2024-01-01T00:00:00Z'),
			token: thirdPartyToken,
			hash: thirdPartyToken,
			userId: author.id,
			permission: ['read:account', 'read:reactions'],
		});
		const thirdParty = await api('i/annual-recap', {}, { token: thirdPartyToken });
		expect(thirdParty.status).toBe(400);
		expect((thirdParty.body as any).error.code).toBe('ACCESS_DENIED');

		const firstParty = await api('i/annual-recap', { statusOnly: true }, { token: author.token! });
		expect(firstParty.status).toBe(200);
	});

	test('opens only during the year-end sharing period in UTC', async () => {
		try {
			for (const [date, expected] of [
				['2024-12-09T23:59:59.999Z', false],
				['2024-12-10T00:00:00.000Z', true],
				['2024-12-31T23:59:59.999Z', true],
				['2025-01-01T00:00:00.000Z', false],
			] as const) {
				vi.setSystemTime(new Date(date));
				const res = await endpoint.exec({ statusOnly: true }, author, null);
				expect(res.available).toBe(expected);
				expect(res.stats).toBeNull();
			}
		} finally {
			vi.useRealTimers();
		}
	});

	test('aggregates activity, highlights, and given reactions independently', async () => {
		const oldNote = await insertNote('2023-12-31T12:00:00Z');
		const reactedPublic = await insertNote('2024-01-01T12:00:00Z', {
			tags: ['alpha', 'beta'],
			reactions: { '👍': 2 },
		});
		const homeNote = await insertNote('2024-01-02T12:00:00Z', {
			visibility: 'home',
			tags: ['alpha'],
			renoteCount: 4,
		});
		const outdatedReactionCountNote = await insertNote('2024-01-02T13:21:00Z', {
			reactions: { '👍': 3 },
		});
		const followersNote = await insertNote('2024-01-03T12:50:00Z', {
			visibility: 'followers',
			tags: ['limited'],
			renoteCount: 99,
		});
		await insertNote('2024-01-03T13:00:00Z', { visibility: 'specified', renoteCount: 100 });
		await insertNote('2024-01-03T14:00:00Z', { localOnly: true, renoteCount: 98 });
		await insertNote('2024-01-03T15:00:00Z', { deliveryTargets: { mode: 'include', hosts: ['example.test'] }, renoteCount: 100 });
		const sensitiveChannel = await db.getRepository(MiChannel).save({
			id: idAt('2024-01-01T00:00:00Z'),
			name: 'sensitive channel',
			isSensitive: true,
			allowRenoteToExternal: true,
		});
		await insertNote('2024-01-03T16:00:00Z', { channelId: sensitiveChannel.id, renoteCount: 100 });
		await insertNote('2024-01-03T17:00:00Z', { text: null, renoteId: oldNote.id });

		const reactionTargetA = await insertNote('2024-01-04T12:00:00Z', {}, otherUser.id);
		const reactionTargetB = await insertNote('2024-01-05T12:00:00Z', {}, otherUser.id);
		const reactionTargetLimited = await insertNote('2024-01-06T12:00:00Z', { visibility: 'followers' }, otherUser.id);
		await db.getRepository(MiNoteReaction).save([
			{ id: idAt('2024-01-01T13:00:00Z'), userId: otherUser.id, noteId: reactedPublic.id, reaction: '👍' },
			{ id: idAt('2024-01-01T14:00:00Z'), userId: otherUser.id, noteId: reactedPublic.id, reaction: '❤️' },
			{ id: idAt('2024-01-01T14:30:00Z'), userId: otherUser.id, noteId: reactedPublic.id, reaction: ':testlocal:' },
			{ id: idAt('2024-01-01T14:31:00Z'), userId: otherUser.id, noteId: followersNote.id, reaction: '🔥' },
			{ id: idAt('2024-01-01T14:32:00Z'), userId: otherUser.id, noteId: followersNote.id, reaction: '🎉' },
			{ id: idAt('2024-01-01T14:33:00Z'), userId: otherUser.id, noteId: followersNote.id, reaction: '👀' },
			{ id: idAt('2024-01-01T14:34:00Z'), userId: otherUser.id, noteId: followersNote.id, reaction: '💯' },
			{ id: idAt('2024-01-02T14:00:00Z'), userId: otherUser.id, noteId: outdatedReactionCountNote.id, reaction: '👍' },
			{ id: idAt('2024-02-01T00:00:00Z'), userId: author.id, noteId: reactionTargetA.id, reaction: '👍' },
			{ id: idAt('2024-02-01T01:00:00Z'), userId: author.id, noteId: reactionTargetB.id, reaction: '👍' },
			{ id: idAt('2024-02-01T02:00:00Z'), userId: author.id, noteId: reactionTargetA.id, reaction: '❤️' },
			{ id: idAt('2024-02-01T03:00:00Z'), userId: author.id, noteId: reactionTargetLimited.id, reaction: '🎉' },
			{ id: idAt('2023-02-01T00:00:00Z'), userId: author.id, noteId: reactionTargetA.id, reaction: '👀' },
		]);

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const res = await endpoint.exec({}, author, null);
			expect(res.stats).toMatchObject({
				notesCount: 5,
				activeDays: 3,
				longestStreak: 3,
				months: [5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
				tag: { name: 'alpha', count: 2 },
				reactions: [{ name: '👍', count: 2 }, { name: '❤️', count: 1 }],
				totalReceivedReactions: 8,
				busiestDay: { month: 1, day: 2, count: 2 },
				mostReplied: null,
			});
			expect(res.stats.mostRenoted).toMatchObject({ id: homeNote.id, renoteCount: 4 });
			expect(res.stats.mostReacted).toMatchObject({ id: reactedPublic.id, reactionCount: 3 });
			expect(res.stats.mostReacted.reactions).toEqual({ '👍': 1, '❤️': 1, ':testlocal@.:': 1 });
			expect(res.stats.mostRenoted.deliveryTargets).toBeUndefined();
			expect(res.stats.mostReacted.myReaction).toBeUndefined();
			expect(res.stats.hourlyPosts).toHaveLength(24);
			expect(res.stats.hourlyPosts[12]).toBe(3);
			expect(res.stats.hourlyPosts[13]).toBe(1);
			expect(res.stats.hourlyPosts[14]).toBe(1);
			expect(res.stats.hourlyPosts.reduce((total: number, count: number) => total + count, 0)).toBe(5);

			vi.setSystemTime(new Date('2024-12-15T00:00:01Z'));
			const tokyo = await endpoint.exec({ timeZone: 'Asia/Tokyo' }, author, null);
			expect(tokyo.asOf).toBe(res.asOf);
			expect(tokyo.stats.hourlyPosts[21]).toBe(3);
			expect(tokyo.stats.hourlyPosts[22]).toBe(1);
			expect(tokyo.stats.hourlyPosts[23]).toBe(1);

			vi.setSystemTime(new Date('2024-12-15T00:00:02Z'));
			const kolkata = await endpoint.exec({ timeZone: 'Asia/Kolkata' }, author, null);
			expect(kolkata.asOf).toBe(res.asOf);
			expect(kolkata.stats.hourlyPosts[17]).toBe(2);
			expect(kolkata.stats.hourlyPosts[18]).toBe(2);
			expect(kolkata.stats.hourlyPosts[19]).toBe(1);

			vi.setSystemTime(new Date('2024-12-15T00:00:03Z'));
			const customOffset = await endpoint.exec({ timeZone: '+05:40' }, author, null);
			expect(customOffset.asOf).toBe(res.asOf);
			expect(customOffset.stats.hourlyPosts[17]).toBe(2);
			expect(customOffset.stats.hourlyPosts[18]).toBe(1);
			expect(customOffset.stats.hourlyPosts[19]).toBe(2);

			const meta = moduleRef.get(DI.meta) as { enableReactionsBuffering: boolean };
			const originalEnableReactionsBuffering = meta.enableReactionsBuffering;
			meta.enableReactionsBuffering = true;
			try {
				await db.getRepository(MiNoteReaction).save({
					id: idAt('2024-01-01T14:45:00Z'),
					userId: otherUser.id,
					noteId: reactedPublic.id,
					reaction: ':buffered:',
				});
				await moduleRef.get(ReactionsBufferingService).create(reactedPublic.id, otherUser.id, ':buffered:', []);
				const buffered = await endpoint.exec({ regenerate: true }, author, null);
				expect(buffered.stats.mostReacted).toMatchObject({ id: reactedPublic.id, reactionCount: 4 });
				expect(buffered.stats.mostReacted.reactions).toEqual({ '👍': 1, '❤️': 1, ':testlocal@.:': 1, ':buffered@.:': 1 });
			} finally {
				meta.enableReactionsBuffering = originalEnableReactionsBuffering;
			}

			const inclusive = await endpoint.exec({ includeFollowers: true }, author, null);
			expect(inclusive.stats.mostRenoted).toMatchObject({ id: followersNote.id, renoteCount: 99 });
			expect(inclusive.stats.tag).toEqual({ name: 'alpha', count: 2 });
		} finally {
			vi.useRealTimers();
		}
	});

	test('honors time-based note hiding and follower conversion', async () => {
		const originalFollowersOnlyBefore = author.makeNotesFollowersOnlyBefore;
		const originalHiddenBefore = author.makeNotesHiddenBefore;
		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			author.makeNotesFollowersOnlyBefore = Date.parse('2024-01-02T13:00:00Z') / 1000;
			author.makeNotesHiddenBefore = null;
			const followersLimited = await endpoint.exec({ regenerate: true }, author, null);
			expect(followersLimited.stats.notesCount).toBe(5);
			expect(followersLimited.stats.mostRenoted).toBeNull();
			const inclusive = await endpoint.exec({ includeFollowers: true, regenerate: true }, author, null);
			expect(inclusive.stats.mostRenoted).toMatchObject({ renoteCount: 99 });

			author.makeNotesFollowersOnlyBefore = null;
			author.makeNotesHiddenBefore = Date.parse('2024-06-01T00:00:00Z') / 1000;
			const hidden = await endpoint.exec({ regenerate: true }, author, null);
			expect(hidden.stats.notesCount).toBe(0);
		} finally {
			author.makeNotesFollowersOnlyBefore = originalFollowersOnlyBefore;
			author.makeNotesHiddenBefore = originalHiddenBefore;
			vi.useRealTimers();
		}
	});

	test('omits restricted embedded quotes while keeping public quotes', async () => {
		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const directTarget = await insertNote('2024-01-07T12:00:00Z', {
				text: 'restricted quote target',
				visibility: 'specified',
				visibleUserIds: [author.id],
			}, otherUser.id);
			const directQuote = await insertNote('2024-01-08T12:00:00Z', {
				text: 'quote of a restricted note',
				renoteId: directTarget.id,
				renoteCount: 100,
			});

			const restricted = await endpoint.exec({ regenerate: true }, author, null);
			expect(restricted.stats.mostRenoted).toMatchObject({ id: directQuote.id });
			expect(restricted.stats.mostRenoted.renote).toBeNull();

			const publicTarget = await insertNote('2024-01-09T12:00:00Z', {
				text: 'public quote target',
			}, otherUser.id);
			const publicQuote = await insertNote('2024-01-10T12:00:00Z', {
				text: 'quote of a public note',
				renoteId: publicTarget.id,
				renoteCount: 101,
			});

			const publicRes = await endpoint.exec({ regenerate: true }, author, null);
			expect(publicRes.stats.mostRenoted).toMatchObject({ id: publicQuote.id });
			expect(publicRes.stats.mostRenoted.renote).toMatchObject({
				id: publicTarget.id,
				text: 'public quote target',
			});

			const deliveryRestrictedTarget = await insertNote('2024-01-11T12:00:00Z', {
				text: 'delivery restricted quote target',
				deliveryTargets: { mode: 'include', hosts: ['example.test'] },
			}, otherUser.id);
			const deliveryRestrictedQuote = await insertNote('2024-01-12T12:00:00Z', {
				text: 'quote of a delivery restricted note',
				renoteId: deliveryRestrictedTarget.id,
				renoteCount: 102,
			});
			const deliveryRestricted = await endpoint.exec({ regenerate: true }, author, null);
			expect(deliveryRestricted.stats.mostRenoted).toMatchObject({ id: deliveryRestrictedQuote.id });
			expect(deliveryRestricted.stats.mostRenoted.renote).toBeNull();

			const ownLimitedTarget = await insertNote('2024-01-13T12:00:00Z', {
				text: 'own limited quote target',
				visibility: 'followers',
			});
			const ownLimitedQuote = await insertNote('2024-01-14T12:00:00Z', {
				text: 'quote of my limited note',
				renoteId: ownLimitedTarget.id,
				renoteCount: 103,
			});
			const ownLimited = await endpoint.exec({ includeFollowers: true, regenerate: true }, author, null);
			expect(ownLimited.stats.mostRenoted).toMatchObject({ id: ownLimitedQuote.id });
			expect(ownLimited.stats.mostRenoted.renote).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	test('omits a cached highlight when the note becomes private', async () => {
		const privateAccount = await signup({ username: 'recap_private_user' });
		const privateUser = await db.getRepository(MiUser).findOneByOrFail({ id: privateAccount.id }) as MiLocalUser;
		const note = await insertNote('2024-01-15T12:00:00Z', { renoteCount: 2 }, privateUser.id);

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const first = await endpoint.exec({}, privateUser, null);
			expect(first.stats.mostRenoted?.id).toBe(note.id);

			await db.getRepository(MiNote).update(note.id, { visibility: 'specified' });
			const cached = await endpoint.exec({}, privateUser, null);
			expect(cached.stats.mostRenoted).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	test('omits a cached highlight when channel sharing is restricted', async () => {
		const channelAccount = await signup({ username: 'recap_channel_user' });
		const channelUser = await db.getRepository(MiUser).findOneByOrFail({ id: channelAccount.id }) as MiLocalUser;
		const channel = await db.getRepository(MiChannel).save({
			id: idAt('2024-01-01T00:00:00Z'),
			name: 'mutable channel',
			isSensitive: false,
			allowRenoteToExternal: true,
		});
		const note = await insertNote('2024-01-15T12:00:00Z', { channelId: channel.id, renoteCount: 2 }, channelUser.id);

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const first = await endpoint.exec({}, channelUser, null);
			expect(first.stats.mostRenoted?.id).toBe(note.id);

			await db.getRepository(MiChannel).update(channel.id, { isSensitive: true });
			const cached = await endpoint.exec({}, channelUser, null);
			expect(cached.stats.mostRenoted).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	test('renders a preview without saving to Drive and saves the image on commit', async () => {
		const imageAccount = await signup({ username: 'recap_image_user' });
		const imageUser = await db.getRepository(MiUser).findOneByOrFail({ id: imageAccount.id }) as MiLocalUser;
		const imageNote = await insertNote('2024-01-15T12:00:00Z', { reactions: { '👍': 1 }, renoteCount: 2 }, imageUser.id);

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const preview = await endpoint.exec({ generateImage: true, timeZone: 'UTC' }, imageUser, null);
			expect(preview.image).not.toBeNull();
			expect(preview.image.stale).toBe(false);
			expect(preview.image.timeZone).toBe('UTC');
			expect(preview.image.file).toBeUndefined();
			expect(preview.image.downloadUrl).toBeUndefined();
			expect(preview.image.previewDataUrl).toMatch(/^data:image\/png;base64,/);
			expect(preview.image.previewHash).toMatch(/^[0-9a-f]{64}$/);
			const recapRowAfterPreview = await db.getRepository(MiAnnualRecap).findOneByOrFail({
				userId: imageUser.id,
				year: 2024,
				includeFollowers: false,
			});
			expect(recapRowAfterPreview.imageFileId).toBeNull();
			expect(await db.getRepository(MiDriveFile).countBy({ userId: imageUser.id })).toBe(0);

			const first = await endpoint.exec({ commitImage: true, previewHash: preview.image.previewHash, timeZone: 'UTC' }, imageUser, null);
			expect(first.image).not.toBeNull();
			expect(first.image.stale).toBe(false);
			expect(first.image.timeZone).toBe('UTC');
			expect(first.image.file).toMatchObject({
				type: 'image/png',
				name: 'annual-recap-2024.png',
			});
			expect(first.image.file.properties).toMatchObject({ width: 1280, height: 720 });
			expect(new URL(first.image.downloadUrl).pathname).toMatch(/^\/files\/download\/recap\/.+/);
			expect(first.image.previewDataUrl).toBeUndefined();

			const recapRow = await db.getRepository(MiAnnualRecap).findOneByOrFail({
				userId: imageUser.id,
				year: 2024,
				includeFollowers: false,
			});
			expect(recapRow.imageFileId).toBe(first.image.file.id);
			expect(recapRow.imageGeneratedAt?.toISOString()).toBe(first.image.generatedAt);
			expect(recapRow.imageStatsGeneratedAt?.toISOString()).toBe(first.asOf);
			expect(recapRow.imageStatsHash).toMatch(/^[0-9a-f]{64}$/);
			expect(recapRow.imageTimeZone).toBe('UTC');
			const storedFile = await db.getRepository(MiDriveFile).findOneByOrFail({ id: first.image.file.id });
			expect(storedFile.userId).toBe(imageUser.id);
			expect(storedFile.properties).toMatchObject({ width: 1280, height: 720 });
			const downloadResponse = await relativeFetch(new URL(first.image.downloadUrl).pathname);
			expect(downloadResponse.status).toBe(200);
			expect(downloadResponse.headers.get('content-disposition')).toContain('inline');
			expect((await downloadResponse.arrayBuffer()).byteLength).toBe(storedFile.size);

			const reused = await endpoint.exec({ generateImage: true, timeZone: 'UTC' }, imageUser, null);
			expect(reused.image.file.id).toBe(first.image.file.id);
			expect(reused.image.generatedAt).toBe(first.image.generatedAt);

			const limitedPreview = await endpoint.exec({ includeFollowers: true, generateImage: true, timeZone: 'UTC' }, imageUser, null);
			expect(limitedPreview.image.previewDataUrl).toMatch(/^data:image\/png;base64,/);
			expect(limitedPreview.image.file).toBeUndefined();
			const limited = await endpoint.exec({ includeFollowers: true, commitImage: true, timeZone: 'UTC' }, imageUser, null);
			expect(limited.image.file.id).not.toBe(first.image.file.id);
			const limitedStoredFile = await db.getRepository(MiDriveFile).findOneByOrFail({ id: limited.image.file.id });
			expect(limitedStoredFile.md5).toBe(storedFile.md5);
			expect(limitedStoredFile.isSensitive).toBe(true);
			expect((await db.getRepository(MiDriveFile).findOneByOrFail({ id: first.image.file.id })).isSensitive).toBe(false);

			const tokyo = await endpoint.exec({ timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(tokyo.image.file.id).toBe(first.image.file.id);
			expect(tokyo.image.stale).toBe(true);

			vi.setSystemTime(new Date('2024-12-15T00:00:01Z'));
			const tokyoPreview = await endpoint.exec({ regenerateImage: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(tokyoPreview.image.timeZone).toBe('Asia/Tokyo');
			expect(tokyoPreview.image.stale).toBe(false);
			expect(tokyoPreview.image.previewDataUrl).toMatch(/^data:image\/png;base64,/);
			const regenerated = await endpoint.exec({ commitImage: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(regenerated.image.timeZone).toBe('Asia/Tokyo');
			expect(regenerated.image.stale).toBe(false);
			expect(regenerated.image.generatedAt).not.toBe(first.image.generatedAt);

			vi.setSystemTime(new Date('2024-12-16T00:00:00Z'));
			const statsRegenerated = await endpoint.exec({ regenerate: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(statsRegenerated.image.stale).toBe(true);

			const artifactPreview = await endpoint.exec({ generateImage: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(artifactPreview.image.stale).toBe(false);
			expect(artifactPreview.image.previewDataUrl).toMatch(/^data:image\/png;base64,/);
			const artifactRefreshed = await endpoint.exec({ commitImage: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(artifactRefreshed.image.stale).toBe(false);

			await db.getRepository(MiUserProfile).update({ userId: imageUser.id }, { lang: 'en-US' });
			const languageChanged = await endpoint.exec({ timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(languageChanged.image.stale).toBe(true);
			vi.setSystemTime(new Date('2024-12-16T00:00:01Z'));
			const languagePreview = await endpoint.exec({ generateImage: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(languagePreview.image.stale).toBe(false);
			const languageRefreshed = await endpoint.exec({ commitImage: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(languageRefreshed.image.stale).toBe(false);

			await db.getRepository(MiNote).update(imageNote.id, { visibility: 'specified' });
			const hiddenHighlight = await endpoint.exec({ timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(hiddenHighlight.stats.mostRenoted).toBeNull();
			expect(hiddenHighlight.image.stale).toBe(true);

			vi.setSystemTime(new Date('2024-12-16T00:00:02Z'));
			const hiddenPreview = await endpoint.exec({ generateImage: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(hiddenPreview.image.stale).toBe(false);
			const hiddenArtifactRefreshed = await endpoint.exec({ commitImage: true, timeZone: 'Asia/Tokyo' }, imageUser, null);
			expect(hiddenArtifactRefreshed.image.stale).toBe(false);

			await db.getRepository(MiDriveFile).update({ id: hiddenArtifactRefreshed.image.file.id }, {
				storedInternal: false,
				isLink: false,
				url: 'https://object-storage.example/annual-recap.png',
			});
			const objectStorageDownload = await endpoint.exec({ timeZone: 'Asia/Tokyo' }, imageUser, null);
			const objectStoredFile = await db.getRepository(MiDriveFile).findOneByOrFail({ id: hiddenArtifactRefreshed.image.file.id });
			const objectKey = objectStoredFile.accessKey!.split('/').map(encodeURIComponent).join('/');
			expect(new URL(objectStorageDownload.image.downloadUrl).pathname).toBe(`/files/download/recap/${objectKey}`);
		} finally {
			vi.useRealTimers();
		}
	});

	test('rejects commit when the preview content is outdated', async () => {
		const outdatedAccount = await signup({ username: 'recap_preview_old' });
		const outdatedUser = await db.getRepository(MiUser).findOneByOrFail({ id: outdatedAccount.id }) as MiLocalUser;
		const note = await insertNote('2024-01-15T12:00:00Z', { renoteCount: 2 }, outdatedUser.id);

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const preview = await endpoint.exec({ generateImage: true, timeZone: 'UTC' }, outdatedUser, null);
			expect(preview.image.previewHash).toMatch(/^[0-9a-f]{64}$/);

			await db.getRepository(MiNote).update(note.id, { visibility: 'specified' });
			await expect(endpoint.exec({
				commitImage: true,
				previewHash: preview.image.previewHash,
				timeZone: 'UTC',
			}, outdatedUser, null)).rejects.toMatchObject({
				code: 'ANNUAL_RECAP_IMAGE_PREVIEW_OUTDATED',
			});
			expect(await db.getRepository(MiDriveFile).countBy({ userId: outdatedUser.id })).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	test('releases the stats lock before rendering the server-side image', async () => {
		const lockAccount = await signup({ username: 'recap_img_lock' });
		const lockUser = await db.getRepository(MiUser).findOneByOrFail({ id: lockAccount.id }) as MiLocalUser;
		await insertNote('2024-01-15T12:00:00Z', {}, lockUser.id);

		const imageService = moduleRef.get(AnnualRecapImageService);
		const redisClient = moduleRef.get(DI.redis) as Redis.Redis;
		const originalRender = imageService.render.bind(imageService);
		let notifyRenderingStarted!: () => void;
		let finishRendering!: () => void;
		const renderingStarted = new Promise<void>(resolve => {
			notifyRenderingStarted = resolve;
		});
		const renderingCanFinish = new Promise<void>(resolve => {
			finishRendering = resolve;
		});
		const renderSpy = vi.spyOn(imageService, 'render').mockImplementationOnce(async input => {
			notifyRenderingStarted();
			await renderingCanFinish;
			return await originalRender(input);
		});

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const pending = endpoint.exec({ generateImage: true, timeZone: 'UTC' }, lockUser, null);
			await renderingStarted;
			await expect(redisClient.get(`annual-recap:generate:${lockUser.id}:2024:0`)).resolves.toBeNull();
			finishRendering();
			const res = await pending;
			expect(res.image).not.toBeNull();
			expect(res.image.stale).toBe(false);
		} finally {
			finishRendering();
			renderSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	test('marks the generated image stale when a highlight changes during rendering', async () => {
		const raceAccount = await signup({ username: 'recap_img_race' });
		const raceUser = await db.getRepository(MiUser).findOneByOrFail({ id: raceAccount.id }) as MiLocalUser;
		const raceNote = await insertNote('2024-01-15T12:00:00Z', { renoteCount: 2 }, raceUser.id);

		const imageService = moduleRef.get(AnnualRecapImageService);
		const originalRender = imageService.render.bind(imageService);
		let notifyRenderingStarted!: () => void;
		let finishRendering!: () => void;
		const renderingStarted = new Promise<void>(resolve => {
			notifyRenderingStarted = resolve;
		});
		const renderingCanFinish = new Promise<void>(resolve => {
			finishRendering = resolve;
		});
		const renderSpy = vi.spyOn(imageService, 'render').mockImplementationOnce(async input => {
			notifyRenderingStarted();
			await renderingCanFinish;
			return await originalRender(input);
		});

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const pending = endpoint.exec({ generateImage: true, timeZone: 'UTC' }, raceUser, null);
			await renderingStarted;
			await db.getRepository(MiNote).update(raceNote.id, { visibility: 'specified' });
			finishRendering();
			const res = await pending;
			expect(res.image).not.toBeNull();
			expect(res.image.stale).toBe(true);

			const fetched = await endpoint.exec({ timeZone: 'UTC' }, raceUser, null);
			expect(fetched.image).toBeNull();
		} finally {
			finishRendering();
			renderSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	test('does not overwrite a newer image artifact with an older generation', async () => {
		const fenceAccount = await signup({ username: 'recap_img_fence' });
		const fenceUser = await db.getRepository(MiUser).findOneByOrFail({ id: fenceAccount.id }) as MiLocalUser;
		await insertNote('2024-01-15T12:00:00Z', {}, fenceUser.id);

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const first = await endpoint.exec({ commitImage: true, timeZone: 'UTC' }, fenceUser, null);
			const recapRow = await db.getRepository(MiAnnualRecap).findOneByOrFail({
				userId: fenceUser.id,
				year: 2024,
				includeFollowers: false,
			});
			const newerGeneratedAt = new Date('2024-12-15T01:00:00Z');
			await db.getRepository(MiAnnualRecap).update({ id: recapRow.id }, { imageGeneratedAt: newerGeneratedAt });

			vi.setSystemTime(new Date('2024-12-15T00:00:01Z'));
			const res = await endpoint.exec({ commitImage: true, timeZone: 'UTC' }, fenceUser, null);
			expect(res.image.file.id).toBe(first.image.file.id);
			const afterRow = await db.getRepository(MiAnnualRecap).findOneByOrFail({ id: recapRow.id });
			expect(afterRow.imageFileId).toBe(first.image.file.id);
			expect(afterRow.imageGeneratedAt?.toISOString()).toBe(newerGeneratedAt.toISOString());
		} finally {
			vi.useRealTimers();
		}
	});

	test('fetches a local avatar for rendering without using the local media proxy', async () => {
		const avatarAccount = await signup({ username: 'recap_avatar' });
		const uploaded = await uploadFile(avatarAccount);
		expect(uploaded.body).not.toBeNull();
		const updated = await api('i/update', { avatarId: uploaded.body!.id }, avatarAccount);
		expect(updated.status).toBe(200);
		const avatarUser = await db.getRepository(MiUser).findOneByOrFail({ id: avatarAccount.id }) as MiLocalUser;
		await insertNote('2024-01-15T12:00:00Z', {}, avatarUser.id);

		const imageService = moduleRef.get(AnnualRecapImageService);
		expect(avatarUser.avatarUrl).toContain('/proxy/');
		type FetchRasterImage = (
			imageUrl: string | null | undefined,
			width: number,
			height: number,
			fit: 'cover' | 'contain',
			cache: Map<string, Promise<string | null>>,
		) => Promise<string | null>;
		const fetchRasterImage = (imageService as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(imageService);
		expect(await fetchRasterImage(avatarUser.avatarUrl, 32, 32, 'cover', new Map())).not.toBeNull();

		const httpRequestService = moduleRef.get(HttpRequestService);
		const sendSpy = vi.spyOn(httpRequestService, 'send');
		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const res = await endpoint.exec({ generateImage: true, timeZone: 'UTC' }, avatarUser, null);
			expect(res.image).not.toBeNull();
			const requestedUrls = sendSpy.mock.calls.map(([url]) => url);
			expect(requestedUrls.every(url => !url.includes('/proxy/'))).toBe(true);
		} finally {
			sendSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	test('deletes a generated image when post-generation processing fails before registration', async () => {
		const orphanAccount = await signup({ username: 'recap_orphan' });
		const orphanUser = await db.getRepository(MiUser).findOneByOrFail({ id: orphanAccount.id }) as MiLocalUser;
		await insertNote('2024-01-15T12:00:00Z', {}, orphanUser.id);

		const imageService = moduleRef.get(AnnualRecapImageService);
		const userProfilesRepository = moduleRef.get(DI.userProfilesRepository);
		const originalGenerate = imageService.generate.bind(imageService);
		const originalFindOneBy = userProfilesRepository.findOneBy.bind(userProfilesRepository);
		let generatedFileId: string | null = null;
		const generateSpy = vi.spyOn(imageService, 'generate').mockImplementation(async input => {
			const file = await originalGenerate(input);
			generatedFileId = file.id;
			return file;
		});
		const profileSpy = vi.spyOn(userProfilesRepository, 'findOneBy').mockImplementation(where => {
			if (generatedFileId != null) return Promise.reject(new Error('profile lookup failed'));
			return originalFindOneBy(where);
		});

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			await expect(endpoint.exec({ commitImage: true, timeZone: 'UTC' }, orphanUser, null)).rejects.toMatchObject({
				code: 'ANNUAL_RECAP_IMAGE_GENERATION_FAILED',
			});
			expect(generatedFileId).not.toBeNull();
			expect(await db.getRepository(MiDriveFile).findOneBy({ id: generatedFileId! })).toBeNull();
			const recap = await db.getRepository(MiAnnualRecap).findOneByOrFail({
				userId: orphanUser.id,
				year: 2024,
				includeFollowers: false,
			});
			expect(recap.imageFileId).toBeNull();
		} finally {
			generateSpy.mockRestore();
			profileSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	test('keeps a generated image that was referenced before post-generation cleanup', async () => {
		const referencedAccount = await signup({ username: 'recap_referenced' });
		const referencedUser = await db.getRepository(MiUser).findOneByOrFail({ id: referencedAccount.id }) as MiLocalUser;
		await insertNote('2024-01-15T12:00:00Z', {}, referencedUser.id);

		const imageService = moduleRef.get(AnnualRecapImageService);
		const userProfilesRepository = moduleRef.get(DI.userProfilesRepository);
		const originalGenerate = imageService.generate.bind(imageService);
		const originalFindOneBy = userProfilesRepository.findOneBy.bind(userProfilesRepository);
		let generatedFileId: string | null = null;
		const generateSpy = vi.spyOn(imageService, 'generate').mockImplementation(async input => {
			const file = await originalGenerate(input);
			generatedFileId = file.id;
			await insertNote('2024-01-15T13:00:00Z', { fileIds: [file.id] }, referencedUser.id);
			return file;
		});
		const profileSpy = vi.spyOn(userProfilesRepository, 'findOneBy').mockImplementation(where => {
			if (generatedFileId != null) return Promise.reject(new Error('profile lookup failed'));
			return originalFindOneBy(where);
		});

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			await expect(endpoint.exec({ commitImage: true, timeZone: 'UTC' }, referencedUser, null)).rejects.toMatchObject({
				code: 'ANNUAL_RECAP_IMAGE_GENERATION_FAILED',
			});
			expect(generatedFileId).not.toBeNull();
			expect(await db.getRepository(MiDriveFile).findOneBy({ id: generatedFileId! })).not.toBeNull();
			const recap = await db.getRepository(MiAnnualRecap).findOneByOrFail({
				userId: referencedUser.id,
				year: 2024,
				includeFollowers: false,
			});
			expect(recap.imageFileId).toBeNull();
		} finally {
			generateSpy.mockRestore();
			profileSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	test('reuses the cached aggregate until regeneration is requested', async () => {
		const cacheAccount = await signup({ username: 'recap_cache_user' });
		const cacheUser = await db.getRepository(MiUser).findOneByOrFail({ id: cacheAccount.id }) as MiLocalUser;
		await insertNote('2024-01-15T12:00:00Z', {}, cacheUser.id);

		try {
			vi.setSystemTime(new Date('2024-12-15T00:00:00Z'));
			const first = await endpoint.exec({}, cacheUser, null);
			const cacheRows = () => db.getRepository(MiAnnualRecap).findBy({
				userId: cacheUser.id,
				year: 2024,
				includeFollowers: false,
			});
			expect(await cacheRows()).toHaveLength(1);
			await insertNote('2024-01-16T12:00:00Z', {}, cacheUser.id);

			const cached = await endpoint.exec({}, cacheUser, null);
			expect(cached.stats.notesCount).toBe(first.stats.notesCount);
			expect(cached.asOf).toBe(first.asOf);

			vi.setSystemTime(new Date('2024-12-16T00:00:00Z'));
			const regenerated = await endpoint.exec({ regenerate: true }, cacheUser, null);
			expect(regenerated.stats.notesCount).toBe(first.stats.notesCount + 1);
			expect(regenerated.asOf).not.toBe(first.asOf);
			expect(await cacheRows()).toHaveLength(1);
		} finally {
			vi.useRealTimers();
		}
	});
});
