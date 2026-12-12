/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, In, IsNull, Not } from 'typeorm';
import { Injectable, Inject } from '@nestjs/common';
import type { MiLocalUser, MiRemoteUser, MiUser } from '@/models/User.js';
import type { IMentionedRemoteUsers, MiNote } from '@/models/Note.js';
import type { NotesRepository, UsersRepository } from '@/models/_.js';
import { RelayService } from '@/core/RelayService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { SearchService } from '@/core/SearchService.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';

export type NoteWithdrawalUser = {
	id: MiUser['id'];
	uri: MiUser['uri'];
	host: MiUser['host'];
	isBot: MiUser['isBot'];
};

type NoteWithdrawalOptions = {
	deletedAt: Date;
	quiet: boolean;
	beforeSearchIndexRemoval?: () => void;
};

@Injectable()
export class NoteWithdrawalService {
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		private userEntityService: UserEntityService,
		private globalEventService: GlobalEventService,
		private relayService: RelayService,
		private apRendererService: ApRendererService,
		private apDeliverManagerService: ApDeliverManagerService,
		private searchService: SearchService,
	) {}

	/**
	 * 削除前に、公開範囲と連合からノートを取り下げる副作用を実行します。
	 */
	@bindThis
	public async withdrawForDeletion(user: NoteWithdrawalUser, note: MiNote, options: NoteWithdrawalOptions): Promise<void> {
		if (!options.quiet) {
			this.globalEventService.publishNoteStream(note, 'deleted', {
				deletedAt: options.deletedAt,
			});

			await this.publishFederatedWithdrawal(user, note);
			options.beforeSearchIndexRemoval?.();
		}

		this.searchService.unindexNote(note);
	}

	/**
	 * 非公開化前に、公開範囲と連合からノートを取り下げる副作用を実行します。
	 * 非公開化できないノートでは何もせず false を返します。
	 */
	@bindThis
	public async withdrawForMakePrivate(user: NoteWithdrawalUser, note: MiNote, options: NoteWithdrawalOptions): Promise<boolean> {
		if (this.userEntityService.isRemoteUser(user)) {
			return false;
		}
		if (note.visibility === 'specified') {
			return false;
		}

		if (!options.quiet && this.shouldFederateWithdrawal(user, note)) {
			this.globalEventService.publishNoteStream(note, 'madePrivate', {
				deletedAt: options.deletedAt,
			});
			await this.publishFederatedWithdrawal(user, note);
		}

		this.searchService.unindexNote(note);
		return true;
	}

	private shouldFederateWithdrawal(user: NoteWithdrawalUser, note: MiNote): user is NoteWithdrawalUser & { host: null } {
		return this.userEntityService.isLocalUser(user) && !note.localOnly;
	}

	private async publishFederatedWithdrawal(user: NoteWithdrawalUser, note: MiNote): Promise<void> {
		if (!this.shouldFederateWithdrawal(user, note)) return;

		const content = await this.renderFederatedWithdrawalActivity(user, note);
		this.deliverToConcerned(user, note, content);
	}

	private async renderFederatedWithdrawalActivity(user: NoteWithdrawalUser & { host: null }, note: MiNote) {
		let renote: MiNote | null = null;

		if (isRenote(note) && !isQuote(note)) {
			renote = await this.notesRepository.findOneBy({
				id: note.renoteId,
			});
		}

		return this.apRendererService.addContext(renote
			? this.apRendererService.renderUndo(this.apRendererService.renderAnnounce(renote.uri ?? `${this.config.url}/notes/${renote.id}`, note), user)
			: this.apRendererService.renderDelete(this.apRendererService.renderTombstone(`${this.config.url}/notes/${note.id}`), user));
	}

	@bindThis
	private async getMentionedRemoteUsers(note: MiNote) {
		const where = [] as any[];

		// mention / reply / dm
		const uris = (JSON.parse(note.mentionedRemoteUsers) as IMentionedRemoteUsers).map(x => x.uri);
		if (uris.length > 0) {
			where.push(
				{ uri: In(uris) },
			);
		}

		// renote / quote
		if (note.renoteUserId) {
			where.push({
				id: note.renoteUserId,
			});
		}

		if (where.length === 0) return [];

		return await this.usersRepository.find({
			where,
		}) as MiRemoteUser[];
	}

	@bindThis
	private async getRenotedOrRepliedRemoteUsers(note: MiNote) {
		const query = this.notesRepository.createQueryBuilder('note')
			.leftJoinAndSelect('note.user', 'user')
			.where(new Brackets(qb => {
				qb.orWhere('note.renoteId = :renoteId', { renoteId: note.id });
				qb.orWhere('note.replyId = :replyId', { replyId: note.id });
			}))
			.andWhere({ userHost: Not(IsNull()) });
		const notes = await query.getMany() as (MiNote & { user: MiRemoteUser })[];
		const remoteUsers = notes.map(({ user }) => user);
		return remoteUsers;
	}

	@bindThis
	private async deliverToConcerned(user: { id: MiLocalUser['id']; host: null; }, note: MiNote, content: any) {
		// 配送先制御付きノートの取り下げは、元の配送先制御に従って配送する。
		// 制御を無視して全フォロワーやリレーへ送ると、配送していないはずの
		// サーバーにノート ID やリノート関係を知らせてしまう
		if (note.deliveryTargets != null) {
			const manager = this.apDeliverManagerService.createDeliverManager(user, content);
			manager.addSelectiveFollowersRecipe(note.deliveryTargets);
			await manager.execute();
			this.relayService.deliverToRelays(user, content, note.deliveryTargets);
		} else {
			this.apDeliverManagerService.deliverToFollowers(user, content);
			this.relayService.deliverToRelays(user, content);
		}
		this.apDeliverManagerService.deliverToUsers(user, content, [
			...await this.getMentionedRemoteUsers(note),
			...await this.getRenotedOrRepliedRemoteUsers(note),
		]);
	}
}
