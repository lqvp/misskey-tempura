/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type * as Misskey from 'misskey-js';
import {
	buildAiTlFilterNoteText,
	buildAiTlFilterTextAroundTriggers,
	createAiTlFilterCacheKey,
	extractAiTlFilterTargets,
	findAiTlFilterVerdictForNote,
	isAiTlFilterVisibilityAllowed,
	matchAiTlFilterTriggerWords,
	parseAiTlFilterLlmResponse,
	parseAiTlFilterTriggerWords,
} from '@/utility/tempura-script/ai-tl-filter/core.js';

function makeNote(partial: Partial<Misskey.entities.Note> & { id: string }): Misskey.entities.Note {
	return {
		userId: `user-${partial.id}`,
		visibility: 'public',
		localOnly: false,
		text: '本文',
		...partial,
	} as Misskey.entities.Note;
}

describe('AI TL filter trigger words', () => {
	test('ミュートワードと同じ記法で解析する', () => {
		expect(parseAiTlFilterTriggerWords('政治 選挙\n/炎上|揉め事/g\n\nR18')).toEqual([
			['政治', '選挙'],
			'/炎上|揉め事/g',
			['R18'],
		]);
	});

	test('AND条件と正規表現を判定する', () => {
		const filters = parseAiTlFilterTriggerWords('政治 選挙\n/炎上|揉め事/g');
		expect(matchAiTlFilterTriggerWords('政治と選挙の話', filters)).toEqual([['政治', '選挙']]);
		expect(matchAiTlFilterTriggerWords('炎上している', filters)).toEqual(['/炎上|揉め事/g']);
		expect(matchAiTlFilterTriggerWords('政治だけ', filters)).toBe(false);
	});
});

describe('AI TL filter note preparation', () => {
	test('CW本文と投票選択肢を判定テキストに含める', () => {
		const note = makeNote({
			id: 'note1',
			cw: ' 注意\n喚起 ',
			text: '本文\nです',
			poll: { choices: [{ text: 'A' }, { text: 'B' }] },
		} as Partial<Misskey.entities.Note> & { id: string });

		expect(buildAiTlFilterNoteText(note)).toBe('[CW: 注意\n喚起]\n本文\nです\n[poll: A / B]');
	});

	test('投稿の改行を保持して複数行正規表現を判定する', () => {
		const note = makeNote({ id: 'multiline', text: '一行目\n政治の話' });
		const content = buildAiTlFilterNoteText(note);
		const filters = parseAiTlFilterTriggerWords('/^政治/m');

		expect(matchAiTlFilterTriggerWords(content, filters)).toEqual(['/^政治/m']);
	});

	test('長文では後方のトリガー周辺を送信テキストへ残す', () => {
		const text = `${'あ'.repeat(900)}政治の文脈`;
		const excerpt = buildAiTlFilterTextAroundTriggers(text, ['政治'], 800);

		expect(excerpt).toContain('政治の文脈');
		expect(excerpt.startsWith('…')).toBe(true);
		expect(excerpt.length).toBeLessThanOrEqual(802);
	});

	test('上限をまたぐトリガー全体を送信テキストへ残す', () => {
		const text = `${'あ'.repeat(799)}政治の文脈`;
		const excerpt = buildAiTlFilterTextAroundTriggers(text, ['政治'], 800);

		expect(excerpt).toContain('政治');
	});

	test('純リノートは元ノートだけを判定対象にする', () => {
		const target = makeNote({ id: 'target', text: '元ノート' });
		const renote = makeNote({ id: 'renote', text: null, renoteId: target.id, renote: target } as Partial<Misskey.entities.Note> & { id: string });
		const targets = extractAiTlFilterTargets(renote);

		expect(targets).toHaveLength(1);
		expect(targets[0].note.id).toBe('target');
		expect(targets[0].relation).toBe('renote');
	});

	test('引用の純リノートは引用側と引用元の両方を判定対象にする', () => {
		const quoted = makeNote({ id: 'quoted', text: '引用元' });
		const quote = makeNote({ id: 'quote', text: '引用コメント', renoteId: quoted.id, renote: quoted } as Partial<Misskey.entities.Note> & { id: string });
		const renote = makeNote({ id: 'renote', text: null, renoteId: quote.id, renote: quote } as Partial<Misskey.entities.Note> & { id: string });
		const targets = extractAiTlFilterTargets(renote);

		expect(targets.map(x => [x.note.id, x.relation])).toEqual([
			['quote', 'renote'],
			['quoted', 'quoteTarget'],
		]);
	});

	test('引用ノートは引用側と引用元の両方を判定対象にする', () => {
		const target = makeNote({ id: 'target', text: '引用元' });
		const quote = makeNote({ id: 'quote', text: '引用コメント', renoteId: target.id, renote: target } as Partial<Misskey.entities.Note> & { id: string });
		const targets = extractAiTlFilterTargets(quote);

		expect(targets.map(x => [x.note.id, x.relation])).toEqual([
			['quote', 'self'],
			['target', 'quoteTarget'],
		]);
	});

	test('public/home以外とローカル限定・配送先制御を除外する', () => {
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'public', visibility: 'public' }))).toBe(true);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'home', visibility: 'home' }))).toBe(true);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'followers', visibility: 'followers' }))).toBe(false);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'local', localOnly: true }))).toBe(false);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'include-empty', deliveryTargets: { mode: 'include', hosts: [] } }))).toBe(false);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'include-host', deliveryTargets: { mode: 'include', hosts: ['example.com'] } }))).toBe(false);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'exclude-host', deliveryTargets: { mode: 'exclude', hosts: ['example.com'] } }))).toBe(false);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'exclude-empty', deliveryTargets: { mode: 'exclude', hosts: [] } }))).toBe(true);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'marker-only', hasDeliveryTargets: true } as Partial<Misskey.entities.Note> & { id: string }))).toBe(false);
		expect(isAiTlFilterVisibilityAllowed(makeNote({ id: 'marker-false', hasDeliveryTargets: false } as Partial<Misskey.entities.Note> & { id: string }))).toBe(true);
	});

	test('キャッシュキーは本文と設定で変わる', () => {
		const note = makeNote({ id: 'note1', text: '同じ本文' });
		const base = createAiTlFilterCacheKey(note, 'settings-a');

		expect(createAiTlFilterCacheKey(note, 'settings-a')).toBe(base);
		expect(createAiTlFilterCacheKey(note, 'settings-b')).not.toBe(base);
		expect(createAiTlFilterCacheKey(makeNote({ id: 'note1', text: '違う本文' }), 'settings-a')).not.toBe(base);
	});

	test('cached verdictは送信対象外の配送先制御ノートへ適用しない', () => {
		const restricted = makeNote({
			id: 'restricted',
			text: '政治の話',
			hasDeliveryTargets: true,
		} as Partial<Misskey.entities.Note> & { id: string });
		const unrestricted = makeNote({ id: 'unrestricted', text: '政治の話' });
		const makeVerdict = () => ({
			kind: 'aiTlFilter' as const,
			accountId: 'me',
			action: 'filter' as const,
			confidence: 0.9,
			reason: '政治',
			labels: ['政治'],
			createdAt: 1,
		});
		const verdicts = {
			[createAiTlFilterCacheKey(restricted, 'settings')]: makeVerdict(),
			[createAiTlFilterCacheKey(unrestricted, 'settings')]: makeVerdict(),
		};

		expect(findAiTlFilterVerdictForNote(restricted, 'settings', verdicts, 'me')).toBe(false);
		expect(findAiTlFilterVerdictForNote(unrestricted, 'settings', verdicts, 'me')).not.toBe(false);
		expect(findAiTlFilterVerdictForNote(unrestricted, 'settings', verdicts, 'other')).toBe(false);
	});
});

describe('AI TL filter LLM response parser', () => {
	test('JSON応答を件別判定へ変換する', () => {
		expect(parseAiTlFilterLlmResponse('{"results":[{"id":"n1","action":"filter","confidence":0.8,"reason":"政治の話題","labels":["政治"]}]}')).toEqual([
			{ ref: 'n1', action: 'filter', confidence: 0.8, reason: '政治の話題', labels: ['政治'] },
		]);
	});

	test('コードフェンス付き応答とhide/collapseを受け入れる', () => {
		const parsed = parseAiTlFilterLlmResponse('```json\n{"results":[{"id":2,"action":"collapse","confidence":80,"reason":"宣伝"}]}\n```');

		expect(parsed).toEqual([
			{ ref: 'n2', action: 'filter', confidence: 0.8, reason: '宣伝', labels: [] },
		]);
	});

	test('範囲外のconfidenceは最大確信度にしない', () => {
		const parsed = parseAiTlFilterLlmResponse('{"results":[{"id":"n1","action":"filter","confidence":120,"reason":"宣伝"}]}');

		expect(parsed?.[0]?.confidence).toBe(0);
	});

	test('百分率で返ったconfidenceを0-1へ正規化する', () => {
		const parsed = parseAiTlFilterLlmResponse('{"results":[{"id":"n1","action":"filter","confidence":80,"reason":"政治"}]}');

		expect(parsed?.[0]?.confidence).toBe(0.8);
	});

	test('配列応答と前後の説明文を許容する', () => {
		const parsed = parseAiTlFilterLlmResponse('結果です。\n[{"id":"n1","action":"show","confidence":0.1,"reason":""}]\n以上');

		expect(parsed?.[0]?.ref).toBe('n1');
		expect(parsed?.[0]?.action).toBe('show');
	});

	test('壊れた応答はnullにする', () => {
		expect(parseAiTlFilterLlmResponse('JSONではありません')).toBeNull();
		expect(parseAiTlFilterLlmResponse('{"unexpected":true}')).toBeNull();
	});
});
