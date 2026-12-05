/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import * as Misskey from 'misskey-js';
import { parseTlDigestResponse } from '@tempura/frontend/utility/tempura-script/tl-digest/parser.js';
import { prepareNotesForDigest } from '@tempura/frontend/utility/tempura-script/tl-digest/policy.js';

function makeNote(overrides: Partial<Misskey.entities.Note> & { id: string }): Misskey.entities.Note {
	return {
		id: overrides.id,
		createdAt: overrides.createdAt ?? '2026-11-24T12:00:00.000Z',
		userId: overrides.userId ?? 'user-1',
		user: overrides.user ?? ({
			id: overrides.userId ?? 'user-1',
			username: 'alice',
			host: null,
		} as Misskey.entities.UserLite),
		text: overrides.text ?? 'テスト投稿',
		cw: overrides.cw ?? null,
		visibility: overrides.visibility ?? 'public',
		localOnly: overrides.localOnly ?? false,
		files: overrides.files ?? [],
		replyId: overrides.replyId ?? null,
		renoteId: overrides.renoteId ?? null,
		reply: overrides.reply,
		renote: overrides.renote,
		poll: overrides.poll,
		dontShowOnLtl: overrides.dontShowOnLtl ?? false,
	} as unknown as Misskey.entities.Note;
}

describe('tl-digest module boundaries', () => {
	it('policy は note 選別と prompt 入力行の作成だけを返す', () => {
		const { prepared, promptInput, refMap } = prepareNotesForDigest([
			makeNote({ id: 'keep', text: '公開の話題' }),
			makeNote({ id: 'direct', visibility: 'specified', text: 'ダイレクト' }),
		]);

		expect(prepared.map((note) => note.noteId)).toEqual(['keep']);
		expect(promptInput).toContain('公開の話題');
		expect(promptInput).not.toContain('ダイレクト');
		expect(refMap.get('n1')?.noteId).toBe('keep');
	});

	it('parser は fence 付き JSON 応答を独立して復元する', () => {
		const parsed = parseTlDigestResponse('```json\n{"topics":[{"title":"話題","summary":"要約","refs":["n1"]}]}\n```', new Map([
			['n1', 'note-1'],
		]));

		expect(parsed).toEqual({
			topics: [
				{
					title: '話題',
					summary: '要約',
					noteIds: ['note-1'],
					refs: [{ seqId: 'n1', noteId: 'note-1', username: 'n1' }],
				},
			],
			fallbackText: null,
		});
	});
});
