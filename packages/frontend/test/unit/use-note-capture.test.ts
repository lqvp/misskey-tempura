/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'eventemitter3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, defineComponent, h } from 'vue';
import type * as Misskey from 'misskey-js';

const mocks = vi.hoisted(() => ({
	connection: null as (EventEmitter & {
		state: string;
		send: ReturnType<typeof vi.fn>;
		heartbeat: ReturnType<typeof vi.fn>;
	}) | null,
}));

vi.mock('@/stream.js', () => ({
	useStream: () => mocks.connection,
}));

vi.mock('@/i.js', () => ({
	$i: { id: 'me', token: 'token' },
}));

vi.mock('@/store.js', () => ({
	store: {
		s: { realtimeMode: true },
	},
}));

vi.mock('@/preferences.js', () => ({
	prefer: {
		s: { pollingInterval: 3 },
		r: {},
	},
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(() => Promise.resolve([])),
}));

vi.mock('@@/js/interval.js', () => ({
	createVisibilityAwareInterval: vi.fn(() => vi.fn()),
}));

import { useNoteCapture } from '@/composables/use-note-capture.js';
import { misskeyApi } from '@/utility/misskey-api.js';

function createNote(id: string): Misskey.entities.Note {
	return {
		id,
		createdAt: new Date().toISOString(),
		userId: 'author',
		visibility: 'public',
		reactions: {},
		reactionCount: 0,
		reactionEmojis: {},
		myReaction: null,
		myReactions: [],
		poll: null,
	} as unknown as Misskey.entities.Note;
}

function createNoteWithReactions(id: string, reactions: Record<string, number>): Misskey.entities.Note {
	return {
		...createNote(id),
		reactions,
		reactionCount: Object.values(reactions).reduce((a, b) => a + b, 0),
	} as unknown as Misskey.entities.Note;
}

function mountCapture(note: Misskey.entities.Note) {
	let capture: ReturnType<typeof useNoteCapture> | null = null;
	const app = createApp(defineComponent({
		setup() {
			capture = useNoteCapture({ note, parentNote: null });
			return () => h('div');
		},
	}));
	const root = document.createElement('div');
	document.body.append(root);
	app.mount(root);
	return {
		app,
		root,
		capture: capture as unknown as ReturnType<typeof useNoteCapture>,
	};
}

function mountBatchCaptures(notes: Misskey.entities.Note[]) {
	const app = createApp(defineComponent({
		setup() {
			for (const note of notes) {
				useNoteCapture({ note, parentNote: null });
			}
			return () => h('div');
		},
	}));
	const root = document.createElement('div');
	document.body.append(root);
	app.mount(root);
	return { app, root };
}

async function flushMicrotasks(): Promise<void> {
	for (let i = 0; i < 20; i++) await Promise.resolve();
}

describe('useNoteCapture realtime stream listeners', () => {
	beforeEach(() => {
		mocks.connection = Object.assign(new EventEmitter(), {
			state: 'connected',
			send: vi.fn(),
			heartbeat: vi.fn(),
		}) as never;
	});

	afterEach(() => {
		mocks.connection = null;
		document.body.innerHTML = '';
	});

	test('uses one shared noteUpdated listener and removes it after the last subscriber', () => {
		const note = createNote('note1');
		const first = mountCapture(note);
		const second = mountCapture(note);
		const connection = mocks.connection!;

		expect(connection.listenerCount('noteUpdated')).toBe(1);
		expect(connection.send.mock.calls.filter(call => call[0] === 'sr')).toHaveLength(1);

		connection.emit('_connected_');
		expect(connection.send.mock.calls.filter(call => call[0] === 'sr')).toHaveLength(2);

		first.app.unmount();
		first.root.remove();
		expect(connection.listenerCount('noteUpdated')).toBe(1);
		expect(connection.send.mock.calls.filter(call => call[0] === 'un')).toHaveLength(0);

		second.app.unmount();
		second.root.remove();
		expect(connection.listenerCount('noteUpdated')).toBe(0);
		expect(connection.send.mock.calls.filter(call => call[0] === 'un')).toHaveLength(1);
	});

	test('dispatches one stream event to all subscribers of the note', () => {
		const note = createNote('note1');
		const first = mountCapture(note);
		const second = mountCapture(note);
		const connection = mocks.connection!;

		connection.emit('noteUpdated', {
			type: 'reacted',
			id: 'note1',
			body: { userId: 'user1', reaction: '👍' },
		});

		expect(first.capture.$note.reactionCount).toBe(1);
		expect(second.capture.$note.reactionCount).toBe(1);

		first.app.unmount();
		first.root.remove();
		connection.emit('noteUpdated', {
			type: 'unreacted',
			id: 'note1',
			body: { userId: 'user1', reaction: '👍' },
		});

		expect(first.capture.$note.reactionCount).toBe(1);
		expect(second.capture.$note.reactionCount).toBe(0);

		second.app.unmount();
		second.root.remove();
	});
});

describe('useNoteCapture realtime resync revisions', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		mocks.connection = Object.assign(new EventEmitter(), {
			state: 'connected',
			send: vi.fn(),
			heartbeat: vi.fn(),
		}) as never;
	});

	afterEach(() => {
		vi.clearAllTimers();
		vi.useRealTimers();
		mocks.connection = null;
		document.body.innerHTML = '';
	});

	test('rejects a stale resync response after the last subscriber unsubscribes and a new update arrives', async () => {
		const api = vi.mocked(misskeyApi);
		api.mockReset();
		const note = createNoteWithReactions('stale-unsubscribe', { '👍': 1 });
		const first = mountCapture(note);
		const connection = mocks.connection!;

		connection.emit('noteUpdated', {
			type: 'reacted',
			id: note.id,
			body: { userId: 'user1', reaction: '👍' },
		});
		expect(first.capture.$note.reactionCount).toBe(2);

		const delayed = Promise.withResolvers<unknown>();
		api.mockReturnValueOnce(delayed.promise as never);
		connection.state = 'reconnecting';
		connection.emit('_disconnected_');
		connection.state = 'connected';
		connection.emit('_connected_');
		expect(api).toHaveBeenCalledWith('notes/show-partial-bulk', { noteIds: [note.id] });

		first.app.unmount();
		first.root.remove();

		const second = mountCapture(note);
		connection.emit('noteUpdated', {
			type: 'reacted',
			id: note.id,
			body: { userId: 'user2', reaction: '👍' },
		});
		expect(second.capture.$note.reactionCount).toBe(2);

		delayed.resolve([{
			id: note.id,
			reactions: { '👍': 1 },
			reactionEmojis: {},
		}]);
		await flushMicrotasks();

		expect(second.capture.$note.reactionCount).toBe(2);
		expect(second.capture.$note.reactions).toEqual({ '👍': 2 });

		second.app.unmount();
		second.root.remove();
		await vi.advanceTimersByTimeAsync(1000);
		await flushMicrotasks();
	});

	test('does not reuse a revision after the revision limit evicts it', async () => {
		const api = vi.mocked(misskeyApi);
		api.mockReset();
		const note = createNoteWithReactions('stale-evict', { '👍': 1 });
		const capture = mountCapture(note);
		const connection = mocks.connection!;

		connection.emit('noteUpdated', {
			type: 'reacted',
			id: note.id,
			body: { userId: 'user1', reaction: '👍' },
		});
		expect(capture.capture.$note.reactionCount).toBe(2);

		const delayed = Promise.withResolvers<unknown>();
		api.mockReturnValueOnce(delayed.promise as never);
		connection.state = 'reconnecting';
		connection.emit('_disconnected_');
		connection.state = 'connected';
		connection.emit('_connected_');
		expect(api).toHaveBeenCalledWith('notes/show-partial-bulk', { noteIds: [note.id] });

		const otherNotes = Array.from({ length: 2000 }, (_, i) => createNote(`stale-evict-other-${i}`));
		const batch = mountBatchCaptures(otherNotes);
		for (const otherNote of otherNotes) {
			connection.emit('noteUpdated', {
				type: 'reacted',
				id: otherNote.id,
				body: { userId: 'other-user', reaction: '👍' },
			});
		}

		connection.emit('noteUpdated', {
			type: 'reacted',
			id: note.id,
			body: { userId: 'user2', reaction: '👍' },
		});
		expect(capture.capture.$note.reactionCount).toBe(3);

		batch.app.unmount();
		batch.root.remove();

		delayed.resolve([{
			id: note.id,
			reactions: { '👍': 1 },
			reactionEmojis: {},
		}]);
		await flushMicrotasks();

		expect(capture.capture.$note.reactionCount).toBe(3);
		expect(capture.capture.$note.reactions).toEqual({ '👍': 3 });

		capture.app.unmount();
		capture.root.remove();
		await vi.advanceTimersByTimeAsync(1000);
		await flushMicrotasks();
	});

	test('rejects a stale resync response when a revision assigned at request start is evicted', async () => {
		const api = vi.mocked(misskeyApi);
		api.mockReset();
		const note = createNoteWithReactions('stale-evict-zero', { '👍': 1 });
		const capture = mountCapture(note);
		const connection = mocks.connection!;

		const delayed = Promise.withResolvers<unknown>();
		api.mockReturnValueOnce(delayed.promise as never);
		connection.state = 'reconnecting';
		connection.emit('_disconnected_');
		connection.state = 'connected';
		connection.emit('_connected_');
		expect(api).toHaveBeenCalledWith('notes/show-partial-bulk', { noteIds: [note.id] });

		// 再同期開始時点ではリビジョン未作成のノートが更新され、
		// さらに他ノートの更新で上限超過により削除される
		connection.emit('noteUpdated', {
			type: 'reacted',
			id: note.id,
			body: { userId: 'user1', reaction: '👍' },
		});
		expect(capture.capture.$note.reactionCount).toBe(2);

		const otherNotes = Array.from({ length: 2000 }, (_, i) => createNote(`stale-evict-zero-other-${i}`));
		const batch = mountBatchCaptures(otherNotes);
		for (const otherNote of otherNotes) {
			connection.emit('noteUpdated', {
				type: 'reacted',
				id: otherNote.id,
				body: { userId: 'other-user', reaction: '👍' },
			});
		}
		batch.app.unmount();
		batch.root.remove();

		delayed.resolve([{
			id: note.id,
			reactions: { '👍': 1 },
			reactionEmojis: {},
		}]);
		await flushMicrotasks();

		expect(capture.capture.$note.reactionCount).toBe(2);
		expect(capture.capture.$note.reactions).toEqual({ '👍': 2 });

		capture.app.unmount();
		capture.root.remove();
		await vi.advanceTimersByTimeAsync(1000);
		await flushMicrotasks();
	});
});
