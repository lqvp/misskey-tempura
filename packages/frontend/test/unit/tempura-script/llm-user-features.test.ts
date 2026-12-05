/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(),
}));
vi.mock('@tempura/frontend/utility/tempura-script/llm.js', () => ({
	generateLLMResponse: vi.fn(),
}));

import { buildProfileSummaryUserContent, truncateTextByChars } from '@tempura/frontend/utility/tempura-script/profile-summary-input.js';
import { generateLLMResponse } from '@tempura/frontend/utility/tempura-script/llm.js';
import { buildPostReviewUserContent, hasPostReviewableContent, parsePostReviewResponse, reviewPostDraft, selectPostReviewMediaFiles } from '@tempura/frontend/utility/tempura-script/post-review.js';
import { prepareNotificationsForDigest } from '@tempura/frontend/utility/tempura-script/notification-digest.js';
import { detectContextWindow, inputCharBudgetFromContextWindow, toModelInfos } from '@tempura/frontend/utility/tempura-script/llm/model-cache.js';
import { buildDirectLlmRequestParams, parseLlmExtraParamsJson } from '@tempura/frontend/utility/tempura-script/llm/params.js';

describe('profile summary input budgeting', () => {
	it('caps the generated input at the requested character budget', () => {
		const result = buildProfileSummaryUserContent({
			name: 'name',
			location: 'tokyo',
			description: 'description',
		}, Array.from({ length: 1000 }, (_, i) => `note ${i} ${'x'.repeat(500)}`), 10_000);

		expect(result.userContent.length).toBeLessThanOrEqual(10_000);
		expect(result.includedNoteCount).toBeLessThan(1000);
		expect(result.omittedNoteCount).toBe(1000 - result.includedNoteCount);
		expect(result.userContent).toContain('省略');
	});

	it('truncates individual long notes before packing them', () => {
		const result = buildProfileSummaryUserContent({
			name: null,
			location: null,
			description: null,
		}, ['x'.repeat(3000)], 5000);

		expect(result.truncatedNoteCount).toBe(1);
		expect(result.includedNoteCount).toBe(1);
		expect(result.userContent).toContain('…');
	});

	it('truncates unicode text without splitting surrogate pairs', () => {
		const result = truncateTextByChars('😀😀😀', 2);
		expect(result.truncated).toBe(true);
		expect(Array.from(result.text)).toEqual(['😀', '…']);
	});
});

describe('post review response parser', () => {
	it('parses the JSON response and normalizes optional fields', () => {
		const parsed = parsePostReviewResponse(JSON.stringify({
			summary: '全体的に問題ありません',
			suggestions: ['冒頭を短くすると読みやすくなります'],
			cw: { needed: true, reason: 'ネタバレを含みます', suggestion: '映画のネタバレ' },
			altTexts: [{ fileIndex: 1, alt: '机の上の白い猫' }],
		}));

		expect(parsed).toEqual({
			summary: '全体的に問題ありません',
			suggestions: ['冒頭を短くすると読みやすくなります'],
			cw: { needed: true, reason: 'ネタバレを含みます', suggestion: '映画のネタバレ' },
			altTexts: [{ fileIndex: 1, alt: '机の上の白い猫' }],
		});
	});

	it('rejects invalid JSON and invalid file indexes', () => {
		expect(parsePostReviewResponse('not json')).toBeNull();
		expect(parsePostReviewResponse('{}')).toBeNull();
		expect(parsePostReviewResponse('{"altTexts":[{"fileIndex":0,"alt":"bad"},{"fileIndex":2,"alt":"ok"}]}')?.altTexts).toEqual([
			{ fileIndex: 2, alt: 'ok' },
		]);
	});

	it('keeps original file indexes while limiting review images to four non-GIF images', () => {
		const file = (name: string, type: string) => ({ name, type, isSensitive: false, comment: null }) as never;
		const files = [
			file('first.png', 'image/png'),
			file('animation.gif', 'image/gif'),
			file('second.png', 'image/png'),
			file('third.png', 'image/png'),
			file('fourth.png', 'image/png'),
			file('fifth.png', 'image/png'),
			file('document.pdf', 'application/pdf'),
		];

		const selected = selectPostReviewMediaFiles(files);
		expect(selected.map(({ fileIndex }) => fileIndex)).toEqual([1, 3, 4, 5]);

		const content = buildPostReviewUserContent({ text: 'text', cw: null, files: selected });
		expect(content).toContain('- fileIndex: 5');
		expect(content).not.toContain('fifth.png');
		expect(content).not.toContain('animation.gif');
	});

	it('drops alt suggestions for images that already have alt text or were not reviewed', async () => {
		vi.mocked(generateLLMResponse).mockResolvedValueOnce({
			choices: [{ message: { content: JSON.stringify({
				summary: 'summary',
				altTexts: [
					{ fileIndex: 1, alt: 'overwrite existing alt' },
					{ fileIndex: 2, alt: 'new alt' },
					{ fileIndex: 3, alt: 'gif alt' },
					{ fileIndex: 4, alt: 'missing file alt' },
				],
			}) } }],
		});
		const file = (name: string, type: string, comment: string | null) => ({ name, type, isSensitive: false, comment }) as never;

		const result = await reviewPostDraft({
			text: 'text',
			cw: null,
			files: [
				file('existing.png', 'image/png', 'already useful'),
				file('new.png', 'image/png', null),
				file('animation.gif', 'image/gif', null),
			],
		});

		expect(result.altTexts).toEqual([{ fileIndex: 2, alt: 'new alt' }]);
	});

	it('does not treat GIF-only or video-only silent drafts as reviewable', () => {
		const file = (name: string, type: string) => ({ name, type, isSensitive: false, comment: null }) as never;

		expect(hasPostReviewableContent({
			text: '',
			cw: null,
			files: [file('animation.gif', 'image/gif'), file('video.mp4', 'video/mp4')],
		})).toBe(false);
		expect(hasPostReviewableContent({
			text: '',
			cw: ' spoiler ',
			files: [file('animation.gif', 'image/gif')],
		})).toBe(true);
		expect(hasPostReviewableContent({
			text: '',
			cw: null,
			files: [file('image.png', 'image/png')],
		})).toBe(true);
	});
});

describe('LLM context input budgeting', () => {
	it('reads provider context window fields and keeps server schema headroom', () => {
		expect(detectContextWindow({ id: 'model', context_window: 131072 })).toBe(131072);
		expect(detectContextWindow({ id: 'model', maxContextLength: '262144' })).toBe(262144);
		expect(inputCharBudgetFromContextWindow(2048)).toBe(1536);
		expect(inputCharBudgetFromContextWindow(131072)).toBe(98304);
		expect(inputCharBudgetFromContextWindow(1048576)).toBe(128000);
		expect(inputCharBudgetFromContextWindow(1048576, 768000)).toBe(768000);
		expect(inputCharBudgetFromContextWindow(undefined)).toBe(96000);
	});

	it('keeps context metadata in normalized model info', () => {
		expect(toModelInfos([{ id: 'server-model', context_window: 262144, isServerModel: true }])).toEqual([
			{ id: 'server-model', imageInput: 'unknown', detectedBy: 'name', contextWindow: 262144, isServerModel: true },
		]);
	});

	it('reads reasoning support hints when providers expose them', () => {
		expect(toModelInfos([{ id: 'reasoning-model', capabilities: { reasoning: true } }])[0].reasoningSupport).toBe('supported');
		expect(toModelInfos([{ id: 'plain-model', capabilities: { reasoning: false } }])[0].reasoningSupport).toBe('unsupported');
		expect(toModelInfos([{ id: 'parameter-model', supported_parameters: ['reasoning_effort'] }])[0].reasoningSupport).toBe('supported');
	});
});

describe('direct LLM request params', () => {
	it('builds canonical params and lets extra JSON override them', () => {
		expect(buildDirectLlmRequestParams({
			temperature: 0.2,
			topP: 0.8,
			maxTokens: 512.9,
			presencePenalty: 0.1,
			frequencyPenalty: -0.1,
			seed: 42.9,
			reasoningEffort: ' high ',
			extraParamsJson: '{"temperature":0.7,"response_format":{"type":"json_object"}}',
		})).toEqual({
			ok: true,
			params: {
				temperature: 0.7,
				top_p: 0.8,
				max_tokens: 512,
				presence_penalty: 0.1,
				frequency_penalty: -0.1,
				seed: 42,
				reasoning_effort: 'high',
				response_format: { type: 'json_object' },
			},
		});
	});

	it('omits max_tokens when integer normalization would make it zero', () => {
		expect(buildDirectLlmRequestParams({ maxTokens: 0.5 })).toEqual({ ok: true, params: {} });
		expect(buildDirectLlmRequestParams({ maxTokens: 1 })).toEqual({ ok: true, params: { max_tokens: 1 } });
	});

	it('rejects malformed or dangerous extra params', () => {
		expect(parseLlmExtraParamsJson('{')).toEqual({ ok: false, reason: 'invalidJson' });
		expect(parseLlmExtraParamsJson('[]')).toEqual({ ok: false, reason: 'notObject' });
		expect(parseLlmExtraParamsJson('{"stream":true}')).toEqual({ ok: false, reason: 'reservedKey' });
	});
});

describe('notification digest preparation', () => {
	const baseNotification = {
		id: 'notification1',
		createdAt: '2025-01-02T03:04:00.000Z',
		type: 'mention',
		user: { username: 'alice', host: null },
	};

	it('omits direct and local-only notes entirely, and omits followers-only bodies', () => {
		const prepared = prepareNotificationsForDigest([
			{
				...baseNotification,
				id: 'direct',
				note: { id: 'direct-note', visibility: 'specified', text: 'secret' },
			},
			{
				...baseNotification,
				id: 'local',
				note: { id: 'local-note', visibility: 'public', localOnly: true, text: 'local secret' },
			},
			{
				...baseNotification,
				id: 'followers',
				note: { id: 'followers-note', visibility: 'followers', text: 'followers secret' },
			},
			{
				...baseNotification,
				id: 'public',
				note: { id: 'public-note', visibility: 'public', text: 'public text' },
			},
		] as never[]);

		expect(prepared.count).toBe(2);
		expect(prepared.promptInput).not.toContain('secret');
		expect(prepared.promptInput).toContain('(followers-only content omitted)');
		expect(prepared.promptInput).toContain('public text');
		expect(prepared.refMap.get('n2')).toMatchObject({
			noteId: 'public-note',
			username: '@alice',
		});
	});
});
