/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'node:events';
import { describe, expect, test, vi } from 'vitest';
import { ChatRoomChannel } from '@/server/api/stream/channels/chat-room.js';
import type { ChatRoomsRepository } from '@/models/_.js';
import type { ChatService } from '@/core/ChatService.js';
import type { ChannelRequest } from '@/server/api/stream/channel.js';

type SentEvent = { type: string; body: unknown };

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

async function flushMicrotasks(turns = 10): Promise<void> {
	for (let i = 0; i < turns; i++) {
		await Promise.resolve();
	}
}

function createChannel() {
	const subscriber = new EventEmitter();
	const sent: SentEvent[] = [];
	const connection = {
		user: { id: 'me' },
		subscriber,
		sendMessageToWs: (_kind: string, payload: { id: string; type: string; body: unknown }) => {
			sent.push({ type: payload.type, body: payload.body });
		},
		disconnectChannel: vi.fn(),
	};
	const chatRoomsRepository = {
		findOneBy: vi.fn(async () => ({ id: 'room1', ownerId: 'owner' })),
	};
	const chatService = {
		hasPermissionToViewRoomTimeline: vi.fn(async () => true),
		readRoomChatMessage: vi.fn(),
	};
	const channel = new ChatRoomChannel(
		{ id: 'channel1', connection } as unknown as ChannelRequest,
		chatRoomsRepository as unknown as ChatRoomsRepository,
		chatService as unknown as ChatService,
	);

	return { channel, connection, subscriber, sent, chatService };
}

describe('ChatRoomChannel', () => {
	test('serializes event permission checks in receive order', async () => {
		const { channel, subscriber, sent, chatService } = createChannel();
		await channel.init({ roomId: 'room1' });

		const firstPermission = deferred<boolean>();
		const secondPermission = deferred<boolean>();
		chatService.hasPermissionToViewRoomTimeline
			.mockReset()
			.mockReturnValueOnce(firstPermission.promise)
			.mockReturnValueOnce(secondPermission.promise);

		subscriber.emit('chatRoomStream:room1', { type: 'message', body: { id: 'm1' } });
		subscriber.emit('chatRoomStream:room1', { type: 'deleted', body: 'm1' });

		secondPermission.resolve(true);
		await flushMicrotasks();
		expect(sent).toEqual([]);

		firstPermission.resolve(true);
		await flushMicrotasks();
		expect(sent.map(event => event.type)).toEqual(['message', 'deleted']);

		channel.dispose();
	});

	test('does not disconnect a reused channel id after disposal', async () => {
		const { channel, connection, subscriber, chatService } = createChannel();
		await channel.init({ roomId: 'room1' });

		const permission = deferred<boolean>();
		chatService.hasPermissionToViewRoomTimeline
			.mockReset()
			.mockReturnValueOnce(permission.promise);

		subscriber.emit('chatRoomStream:room1', { type: 'message', body: { id: 'm1' } });
		channel.dispose();
		permission.resolve(false);
		await flushMicrotasks();

		expect(connection.disconnectChannel).not.toHaveBeenCalled();
	});
});
