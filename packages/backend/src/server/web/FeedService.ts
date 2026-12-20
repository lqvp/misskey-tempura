/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In, IsNull, MoreThanOrEqual } from 'typeorm';
import type { FindOptionsWhere } from 'typeorm';
import { Feed } from 'feed';
import { DI } from '@/di-symbols.js';
import type { DriveFilesRepository, NotesRepository, UserProfilesRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import type { MiUser } from '@/models/User.js';
import type { IMentionedRemoteUsers, MiNote } from '@/models/Note.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { MfmService } from "@/core/MfmService.js";
import { parse as mfmParse } from 'mfm-js';
import { isNoteVisibleToAnonymousVisitor } from '@/misc/visitor-note-visibility.js';
import { hiddenBeforeThreshold } from '@/misc/should-hide-note-by-time.js';

@Injectable()
export class FeedService {
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,

		private userEntityService: UserEntityService,
		private driveFileEntityService: DriveFileEntityService,
		private idService: IdService,
		private mfmService: MfmService,
	) {
	}

	@bindThis
	public async packFeed(user: MiUser) {
		const author = {
			link: `${this.config.url}/@${user.username}`,
			name: user.name ?? user.username,
		};

		const profile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });

		// 匿名フィードで見えないノートを limit 適用後に落とすと、非公開設定のノートが
		// 20件枠を消費して公開ノートを押し出す。作者単位の条件は DB 側で先に絞る。
		const visibilities: MiNote['visibility'][] = [];
		if (!profile.hidePublicNotes) visibilities.push('public', 'public_non_ltl');
		if (!profile.hideHomeNotes) visibilities.push('home');

		let notes: MiNote[] = [];
		if (visibilities.length > 0) {
			const where: FindOptionsWhere<MiNote> = {
				userId: user.id,
				renoteId: IsNull(),
				visibility: In(visibilities),
				localOnly: false,
			};
			const timeThresholds = [
				hiddenBeforeThreshold(user.makeNotesHiddenBefore),
				hiddenBeforeThreshold(user.makeNotesFollowersOnlyBefore),
			].filter((value): value is number => value != null);
			if (timeThresholds.length > 0) {
				where.id = MoreThanOrEqual(this.idService.genMinimum(Math.max(...timeThresholds) + 1));
			}

			notes = await this.notesRepository.find({
				where,
				order: { id: -1 },
				take: 20,
			}).then(notes => notes.filter(note =>
				// Web feeds are anonymous: apply the same per-user privacy rules the
				// REST paths enforce (NoteEntityService.shouldHideNote with meId = null /
				// QueryService.generateVisibilityQuery anonymous branch).
				// ugcVisibilityForVisitor と requireSigninToViewContents は
				// ルート側 (ClientServerService.getFeed) でユーザー単位に判定済み。
				isNoteVisibleToAnonymousVisitor({
					note: { visibility: note.visibility, localOnly: note.localOnly, createdAt: this.idService.parse(note.id).date },
					author: user,
					profile,
					ugcVisibilityForVisitor: 'all',
				}),
			));
		}

		const feed = new Feed({
			id: author.link,
			title: `${author.name} (@${user.username}@${this.config.host})`,
			updated: notes.length !== 0 ? this.idService.parse(notes[0].id).date : undefined,
			generator: 'Misskey',
			description: `${user.notesCount} Notes, ${profile.followingVisibility === 'public' ? user.followingCount : '?'} Following, ${profile.followersVisibility === 'public' ? user.followersCount : '?'} Followers${profile.description ? ` · ${profile.description}` : ''}`,
			link: author.link,
			image: (user.avatarId == null ? null : user.avatarUrl) ?? this.userEntityService.getIdenticonUrl(user),
			feedLinks: {
				json: `${author.link}.json`,
				atom: `${author.link}.atom`,
			},
			author,
			copyright: user.name ?? user.username,
		});

		for (const note of notes) {
			const files = note.fileIds.length > 0 ? await this.driveFilesRepository.findBy({
				id: In(note.fileIds),
			}) : [];
			const file = files.find(file => file.type.startsWith('image/'));
			const text = note.text;

			feed.addItem({
				title: `New note by ${author.name}`,
				link: `${this.config.url}/notes/${note.id}`,
				date: this.idService.parse(note.id).date,
				description: note.cw ?? undefined,
				content: text ? this.mfmService.toHtml(mfmParse(text), this.safeParseMentionedRemoteUsers(note.mentionedRemoteUsers)) ?? undefined : undefined,
				image: file ? this.driveFileEntityService.getPublicUrl(file) : undefined,
			});
		}

		return feed;
	}

	// mentionedRemoteUsers は通常 JSON.stringify の出力だが、
	// インポート・復元された異常データではパースに失敗しうるためフォールバックする
	@bindThis
	private safeParseMentionedRemoteUsers(value: string): IMentionedRemoteUsers {
		try {
			const parsed = JSON.parse(value);
			return Array.isArray(parsed) ? parsed as IMentionedRemoteUsers : [];
		} catch {
			return [];
		}
	}
}
