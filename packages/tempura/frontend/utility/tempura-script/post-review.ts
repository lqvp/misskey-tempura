/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { generateLLMResponse } from '@tempura/frontend/utility/tempura-script/llm.js';
import type { GenerateLLMOptions } from '@tempura/frontend/utility/tempura-script/llm.js';
import { extractLLMText } from '@tempura/frontend/utility/tempura-script/llm-response.js';

export interface PostReviewAltText {
	fileIndex: number;
	alt: string;
}

export interface PostReviewResult {
	summary: string;
	suggestions: string[];
	cw: {
		needed: boolean;
		reason: string;
		suggestion: string;
	};
	altTexts: PostReviewAltText[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return value != null && typeof value === 'object' && !Array.isArray(value)
		? value as Record<string, unknown>
		: null;
}

function asString(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function extractJsonObject(text: string): Record<string, unknown> | null {
	const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
	const start = trimmed.indexOf('{');
	const end = trimmed.lastIndexOf('}');
	if (start < 0 || end <= start) return null;
	try {
		return asRecord(JSON.parse(trimmed.slice(start, end + 1)));
	} catch {
		return null;
	}
}

export function parsePostReviewResponse(text: string): PostReviewResult | null {
	const root = extractJsonObject(text);
	if (root == null || !['summary', 'suggestions', 'cw', 'altTexts'].some((key) => key in root)) return null;
	const cw = asRecord(root.cw);
	const altTexts = Array.isArray(root.altTexts)
		? root.altTexts.flatMap((item): PostReviewAltText[] => {
			const record = asRecord(item);
			if (record == null) return [];
			const fileIndex = typeof record.fileIndex === 'number' ? Math.floor(record.fileIndex) : NaN;
			const alt = asString(record.alt);
			if (!Number.isInteger(fileIndex) || fileIndex <= 0 || alt === '') return [];
			return [{ fileIndex, alt }];
		})
		: [];

	return {
		summary: asString(root.summary),
		suggestions: Array.isArray(root.suggestions) ? root.suggestions.map(asString).filter((s) => s !== '') : [],
		cw: {
			needed: cw?.needed === true,
			reason: asString(cw?.reason),
			suggestion: asString(cw?.suggestion),
		},
		altTexts,
	};
}

function normalizeInline(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

export interface PostReviewMediaFile {
	file: Misskey.entities.DriveFile;
	/** 投稿フォーム上の添付ファイル index (1始まり) */
	fileIndex: number;
}

export function selectPostReviewMediaFiles(files: readonly Misskey.entities.DriveFile[]): PostReviewMediaFile[] {
	return files.flatMap((file, index) => {
		if (!file.type.startsWith('image/') || file.type.includes('gif')) return [];
		return [{ file, fileIndex: index + 1 }];
	}).slice(0, 4);
}

export function hasPostReviewableContent(args: {
	text: string;
	cw: string | null;
	files: readonly Misskey.entities.DriveFile[];
}): boolean {
	return args.text.trim() !== '' ||
		(args.cw?.trim() ?? '') !== '' ||
		selectPostReviewMediaFiles(args.files).length > 0;
}

export function buildPostReviewUserContent(args: {
	text: string;
	cw: string | null;
	files: readonly PostReviewMediaFile[];
}): string {
	const fileLines = args.files.map(({ file, fileIndex }) => [
		`- fileIndex: ${fileIndex}`,
		`name: ${file.name}`,
		`type: ${file.type}`,
		`sensitive: ${file.isSensitive ? 'yes' : 'no'}`,
		`existingAlt: ${file.comment ?? ''}`,
	].join(' '));

	return [
		'投稿下書き:',
		normalizeInline(args.text) || '(本文なし)',
		'',
		`現在のCW: ${args.cw?.trim() || '(なし)'}`,
		'',
		'添付ファイル:',
		...(fileLines.length > 0 ? fileLines : ['(なし)']),
	].join('\n');
}

export function buildPostReviewSystemInstruction(): string {
	return [
		'You are a pre-post review assistant for a microblogging draft.',
		'Review the draft text and attached images. Do not rewrite the whole post unless a small concrete improvement is needed.',
		'Check: unclear or risky wording, missing content warning, missing image alt text, and whether the post is understandable.',
		'For altTexts, write concise Japanese alt text only for images whose content is actually attached to this request and visible to you, and only when the image does not already have useful alt text. Use the fileIndex from the input. If no image content is attached, an image cannot be seen, or useful alt text already exists for that image, omit that image from altTexts rather than guessing from file names.',
		'Set cw.needed=true only when a content warning is genuinely useful (sensitive imagery, spoilers, violence, sexual content, flashing imagery, heavy topics, or similar).',
		'Respond ONLY with a valid JSON object in this exact schema, without markdown fences:',
		'{"summary":"one sentence overall assessment","suggestions":["short concrete suggestion"],"cw":{"needed":false,"reason":"","suggestion":""},"altTexts":[{"fileIndex":1,"alt":"concise alt text"}]}',
		'Use empty arrays or empty strings when there is nothing to suggest.',
	].join('\n');
}

export async function reviewPostDraft(args: {
	text: string;
	cw: string | null;
	files: Misskey.entities.DriveFile[];
	beforeSend?: GenerateLLMOptions['beforeSend'];
}): Promise<PostReviewResult> {
	const mediaFiles = selectPostReviewMediaFiles(args.files);
	if (!hasPostReviewableContent(args)) {
		throw new Error('no reviewable post content');
	}
	const response = await generateLLMResponse({
		usagePurpose: 'post-review',
		userContent: buildPostReviewUserContent({
			text: args.text,
			cw: args.cw,
			files: mediaFiles,
		}),
		systemInstruction: buildPostReviewSystemInstruction(),
		files: mediaFiles.map(({ file }) => file),
		beforeSend: args.beforeSend,
	});
	const parsed = parsePostReviewResponse(extractLLMText(response));
	if (parsed == null) {
		throw new Error('invalid post review response');
	}
	const altTargetIndexes = new Set(mediaFiles
		.filter(({ file }) => (file.comment?.trim() ?? '') === '')
		.map(({ fileIndex }) => fileIndex));
	parsed.altTexts = parsed.altTexts.filter(({ fileIndex }) => altTargetIndexes.has(fileIndex));
	return parsed;
}
