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
