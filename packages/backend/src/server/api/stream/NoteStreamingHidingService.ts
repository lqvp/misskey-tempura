/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { MetaService } from '@/core/MetaService.js';
import { bindThis } from '@/decorators.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { deepClone } from '@/misc/clone.js';
import { isRenotePacked, isQuotePacked } from '@/misc/is-renote.js';
import type { Packed } from '@/misc/json-schema.js';
import type { MiUser } from '@/models/User.js';

/** Streamにおいて、ノートを隠す（hideNote）を適用するためのService */
@Injectable()
export class NoteStreamingHidingService {
	constructor(
		private noteEntityService: NoteEntityService,
		private metaService: MetaService,
	) {}

	private collectRenoteChain(note: Packed<'Note'>): Packed<'Note'>[] {
		const renoteChain: Packed<'Note'>[] = [];

		for (let current: Packed<'Note'> | null | undefined = note; current != null; current = current.renote) {
			renoteChain.push(current);
		}

		return renoteChain;
	}

	/**
	 * ストリーミング配信用にノートの内容を隠す（あるいはそもそも送信しない）判定及び処理を行う。
	 *
	 * 隠す処理が必要な場合は元のノートをクローンして変更を適用したものを返し、
	 * 送信すべきでない場合は `null` を返す。
	 * 変更が不要な場合は元のノートの参照をそのまま返す。
	 *
	 * @param note - 処理対象のノート
	 * @param meId - 閲覧者のユーザー ID （未ログインの場合は `null`）
	 * @returns 配信するノートオブジェクト、または配信スキップの場合は `null`
	 */
	@bindThis
	public async filter(note: Packed<'Note'>, meId: MiUser['id'] | null): Promise<Packed<'Note'> | null> {
		const meta = meId == null ? await this.metaService.fetch() : null;
		if (meta != null) {
			if (meta.ugcVisibilityForVisitor === 'none') return null;
			if (meta.ugcVisibilityForVisitor === 'local' && note.user.host != null) return null;
			if (!meta.allowAnonymousLocalTimeline && note.user.host == null) return null;
		}

		const shouldHideAnonymousLocal = (packedNote: Packed<'Note'>) =>
			meta != null && !meta.allowAnonymousLocalTimeline && packedNote.user.host == null;

		const renoteChain = this.collectRenoteChain(note);
		const shouldHide = await Promise.all(renoteChain.map(async n =>
			shouldHideAnonymousLocal(n) || await this.noteEntityService.shouldHideNote(n, meId)));
		const shouldHideReply = await Promise.all(renoteChain.map(async n =>
			n.reply ? shouldHideAnonymousLocal(n.reply) || await this.noteEntityService.shouldHideNote(n.reply, meId) : false));
		// REST の notes/reactions は me なしでは [] を返すため、匿名配信では
		// reactionAndUserPairCache（userId/reaction ペア）も隠す。
		// deliveryTargets/deleteAt/hasDeliveryTargets も匿名RESTと同じ扱いで落とす。
		const stripPrivateMetadata = meId == null;
		const stripPrivateMetadataFrom = (packedNote: Packed<'Note'>): void => {
			packedNote.reactionAndUserPairCache = undefined;
			packedNote.deleteAt = undefined;
			packedNote.deliveryTargets = undefined;
			packedNote.hasDeliveryTargets = undefined;
		};

		if (meId == null && shouldHide[0]) {
			// 匿名配信ではプレースホルダを返さず、隠れたノート自体を省略する。
			// 埋め込まれた reply/renote については従来どおり外側の公開ノートを残し、
			// 対象部分だけを隠す (一覧の要素となっているノート自体だけを落とす)。
			return null;
		}

		if (!shouldHide.some(h => h) && !shouldHideReply.some(h => h)) {
			// 隠す必要がない場合は元のノートをそのまま返す
			if (!stripPrivateMetadata) return note;
			const stripped = deepClone(note);
			for (let current: Packed<'Note'> | null | undefined = stripped; current != null; current = current.renote) {
				stripPrivateMetadataFrom(current);
				if (current.reply) stripPrivateMetadataFrom(current.reply);
			}
			return stripped;
		}

		const shouldSuppressRenote = isRenotePacked(note) && !isQuotePacked(note) &&
			(shouldHide[0] || shouldHide[1] === true);

		if (shouldSuppressRenote) {
			// 外側が純粋リノートで、リノート自身または直接の対象が隠れる場合は配信をスキップする。
			// 引用の内側にあるリノートは、その部分だけを隠して外側の引用本文を配信する。
			return null;
		}

		const clonedNote = deepClone(note);
		let currentCloned = clonedNote;

		for (let i = 0; i < renoteChain.length; i++) {
			if (shouldHide[i]) {
				this.noteEntityService.hideNote(currentCloned);
			}
			if (shouldHideReply[i] && currentCloned.reply) {
				this.noteEntityService.hideNote(currentCloned.reply);
			}
			if (stripPrivateMetadata) {
				stripPrivateMetadataFrom(currentCloned);
				// 早期リターン側と同じく、返信の非公開メタデータも匿名配信では隠す
				if (currentCloned.reply) stripPrivateMetadataFrom(currentCloned.reply);
			}
			currentCloned = currentCloned.renote!;
		}

		return clonedNote;
	}
}
