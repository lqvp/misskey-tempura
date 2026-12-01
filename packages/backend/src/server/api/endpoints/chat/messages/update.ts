/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ChatService } from '@/core/ChatService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { ApiError } from '@/server/api/error.js';
import { DI } from '@/di-symbols.js';
import type { DriveFilesRepository } from '@/models/_.js';

export const meta = {
	tags: ['chat'],

	requireCredential: true,

	prohibitMoved: true,

	kind: 'write:chat',

	limit: {
		duration: ms('1hour'),
		max: 500,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		ref: 'ChatMessageLite',
	},

	errors: {
		noSuchMessage: {
			message: 'No such message.',
			code: 'NO_SUCH_MESSAGE',
			id: '70166c8e-8882-4066-b472-5c6453b7732f',
		},

		noSuchFile: {
			message: 'No such file.',
			code: 'NO_SUCH_FILE',
			id: 'cb05806c-d74c-4c1d-94f0-c69ae18e37c7',
		},

		contentRequired: {
			message: 'Content required. You need to set text or keep the attached file.',
			code: 'CONTENT_REQUIRED',
			id: '0545590e-749a-400c-ba3a-8bebd3bc4aca',
		},

		youHaveBeenBlocked: {
			message: 'You cannot update this message because you have been blocked by the recipient.',
			code: 'YOU_HAVE_BEEN_BLOCKED',
			id: '6520435e-b743-4ae7-999b-ddc647b37b66',
		},

		recipientCannotChat: {
			message: 'You cannot update this message because the recipient does not accept chat messages.',
			code: 'RECIPIENT_CANNOT_CHAT',
			id: '7222bedd-8200-4fdf-bd79-1a014ef79993',
		},

		notRoomMember: {
			message: 'You cannot update this message because you are not a member of the room.',
			code: 'NOT_ROOM_MEMBER',
			id: '15a60109-fc60-4715-9401-2f891c69ddfd',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		messageId: { type: 'string', format: 'misskey:id' },
		text: { type: 'string', nullable: true, maxLength: 2000 },
		fileId: { type: 'string', nullable: true, format: 'misskey:id' },
	},
	required: ['messageId', 'text', 'fileId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,

		private chatService: ChatService,
		private userBlockingService: UserBlockingService,
	) {
		super(meta, paramDef, async (ps, me) => {
			await this.chatService.checkChatAvailability(me.id, 'write');

			const message = await this.chatService.findMyMessageById(me.id, ps.messageId);
			if (message == null) {
				throw new ApiError(meta.errors.noSuchMessage);
			}

			if (message.toUserId) {
				const blocked = await this.userBlockingService.checkBlockedFromMaster(message.toUserId, me.id);
				if (blocked) {
					throw new ApiError(meta.errors.youHaveBeenBlocked);
				}

				const denialReason = await this.chatService.getMessageToUserDenialReasonById(me.id, message.toUserId);
				if (denialReason != null) {
					throw new ApiError(meta.errors.recipientCannotChat);
				}
			} else if (message.toRoomId) {
				if (!(await this.chatService.isRoomMemberFromMaster(message.toRoomId, me.id))) {
					throw new ApiError(meta.errors.notRoomMember);
				}
			}

			let file = null;
			if (ps.fileId != null) {
				file = await this.driveFilesRepository.findOneBy({
					id: ps.fileId,
					userId: me.id,
				});

				if (file == null) {
					throw new ApiError(meta.errors.noSuchFile);
				}
			}

			if ((ps.text == null || ps.text.trim() === '') && file == null) {
				throw new ApiError(meta.errors.contentRequired);
			}

			return await this.chatService.updateMessage(message, {
				text: ps.text,
				file: file,
			});
		});
	}
}
