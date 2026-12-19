/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { checkWordMuteText } from '@/utility/check-word-mute.js';
import type { WordMuteResult } from '@/utility/check-word-mute.js';

export const AI_TL_FILTER_CLASSIFIER_VERSION = 4;
export const AI_TL_FILTER_NOTE_TEXT_LIMIT = 800;
export const AI_TL_FILTER_BIO_TEXT_LIMIT = 300;
export const AI_TL_FILTER_CONFIDENCE_THRESHOLD = 0.6;

export type AiTlFilterWordFilter = string | string[];

export interface AiTlFilterTarget {
	note: Misskey.entities.Note;
	relation: 'self' | 'renote' | 'quoteTarget';
}

export interface AiTlFilterVerdict {
	kind: 'aiTlFilter';
	accountId: string;
	action: 'show' | 'filter';
	confidence: number;
	reason: string;
	labels: string[];
	createdAt: number;
}

export interface AiTlFilterLlmResult {
	ref: string;
	action: 'show' | 'filter';
	confidence: number;
	reason: string;
	labels: string[];
}

export function isAiTlFilterVerdict(value: unknown): value is AiTlFilterVerdict {
	return typeof value === 'object' && value != null && (value as { kind?: unknown }).kind === 'aiTlFilter';
}

/** 表示中ノートから、AIフィルタで判定する本文の持ち主を取り出す */
export function extractAiTlFilterTargets(note: Misskey.entities.Note): AiTlFilterTarget[] {
	if (Misskey.note.isPureRenote(note)) {
		if (note.renote == null) return [];
		const targets: AiTlFilterTarget[] = [{
			note: note.renote,
			relation: 'renote',
		}];
		if (note.renote.renoteId != null && note.renote.renote != null) {
			targets.push({
				note: note.renote.renote,
				relation: 'quoteTarget',
			});
		}
		return targets;
	}

	const targets: AiTlFilterTarget[] = [{
		note,
		relation: 'self',
	}];
	if (note.renoteId != null && note.renote != null) {
		targets.push({
			note: note.renote,
			relation: 'quoteTarget',
		});
	}
	return targets;
}

export function isAiTlFilterVisibilityAllowed(note: Misskey.entities.Note): boolean {
	const hasDeliveryTargets = note.hasDeliveryTargets === true || (note.deliveryTargets != null && (
		note.deliveryTargets.mode === 'include' || (note.deliveryTargets.hosts?.length ?? 0) > 0
	));
	return (note.visibility === 'public' || note.visibility === 'home') && note.localOnly !== true && !hasDeliveryTargets;
}

function collapseWhitespace(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

function normalizeNotePart(text: string): string {
	return text.replace(/\r\n?/g, '\n').trim();
}

/** 判定・送信に使うノート文字列。CWと投票選択肢も本文として扱う */
export function buildAiTlFilterNoteText(note: Misskey.entities.Note): string {
	const parts: string[] = [];
	if (note.cw != null && normalizeNotePart(note.cw) !== '') parts.push(`[CW: ${normalizeNotePart(note.cw)}]`);
	if (note.text != null && normalizeNotePart(note.text) !== '') parts.push(normalizeNotePart(note.text));
	if (note.poll?.choices != null && note.poll.choices.length > 0) {
		const choices = note.poll.choices
			.map(choice => normalizeNotePart(choice.text))
			.filter(choice => choice !== '')
			.join(' / ');
		if (choices !== '') parts.push(`[poll: ${choices}]`);
	}
	return parts.join('\n').trim();
}

export function truncateAiTlFilterText(text: string, maxChars: number): string {
	return text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`;
}

function findTriggerIndexes(text: string, trigger: string): number[] {
	const regexParts = trigger.match(/^\/(.+)\/(.*)$/);
	if (regexParts != null) {
		try {
			const regex = new RegExp(regexParts[1], regexParts[2]);
			const match = regex.exec(text);
			if (match == null) return [];
			if (match[0].length === 0) return [match.index];
			return [match.index, match.index + match[0].length - 1];
		} catch {
			return [];
		}
	}

	return trigger.split(/\s+/)
		.filter(keyword => keyword !== '')
		.flatMap(keyword => {
			const start = text.indexOf(keyword);
			return start >= 0 ? [start, start + keyword.length - 1] : [];
		});
}

/**
 * 長文を送るときに、少なくとも1つのトリガー一致箇所が抜粋へ入るようにする。
 * 全文が既に上限内ならそのまま返す。
 */
export function buildAiTlFilterTextAroundTriggers(text: string, matchedTriggers: string[], maxChars: number): string {
	if (text.length <= maxChars) return text;

	const positions = matchedTriggers.flatMap(trigger => findTriggerIndexes(text, trigger));
	const overflowPositions = positions.filter(index => index >= maxChars);
	if (overflowPositions.length === 0) return truncateAiTlFilterText(text, maxChars);

	const focus = Math.min(...overflowPositions);
	let start = Math.max(0, focus - Math.floor(maxChars / 2));
	const end = Math.min(text.length, start + maxChars);
	start = Math.max(0, end - maxChars);
	return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/** 内容と設定の一致確認用の軽量ハッシュ。セキュリティ用途では使わない */
export function hashAiTlFilterString(text: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(36);
}

export function createAiTlFilterCacheKey(note: Misskey.entities.Note, settingsFingerprint: string): string {
	return `${note.id}:${hashAiTlFilterString(buildAiTlFilterNoteText(note))}:${hashAiTlFilterString(settingsFingerprint)}`;
}

/** 表示中ノートに適用できるフィルタ判定を返す。配送先制御などで送信対象外のノートには cached verdict を適用しない */
export function findAiTlFilterVerdictForNote(
	note: Misskey.entities.Note,
	settingsFingerprint: string,
	verdicts: Record<string, AiTlFilterVerdict>,
	accountId: string,
): AiTlFilterVerdict | false {
	for (const target of extractAiTlFilterTargets(note)) {
		if (!isAiTlFilterVisibilityAllowed(target.note)) continue;
		const verdict = verdicts[createAiTlFilterCacheKey(target.note, settingsFingerprint)];
		if (verdict?.action === 'filter' && verdict.accountId === accountId) return verdict;
	}
	return false;
}

/**
 * ミュートワードと同じ記法のトリガーを解析する。
 * `/regex/flags` の行は正規表現、それ以外は空白区切りAND条件として扱う。
 */
export function parseAiTlFilterTriggerWords(input: string | null | undefined): AiTlFilterWordFilter[] {
	if (input == null) return [];
	return input.split('\n')
		.map(line => line.trim())
		.filter(line => line !== '')
		.map(line => {
			if (/^\/(.+)\/(.*)$/.test(line)) return line;
			return line.split(/\s+/).filter(keyword => keyword !== '');
		})
		.filter(filter => typeof filter === 'string' || filter.length > 0);
}

export function matchAiTlFilterTriggerWords(text: string, filters: AiTlFilterWordFilter[]): WordMuteResult {
	return checkWordMuteText(text, filters);
}

export function formatAiTlFilterWordFilter(filter: AiTlFilterWordFilter): string {
	return Array.isArray(filter) ? filter.join(' ') : filter;
}

function stripCodeFence(text: string): string {
	const trimmed = text.trim();
	if (!trimmed.startsWith('```')) return trimmed;
	const lines = trimmed.split('\n');
	if (lines.length === 1) {
		return trimmed.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
	}
	if (!lines.at(-1)?.trim().startsWith('```')) return trimmed;
	return lines.slice(1, -1).join('\n').trim();
}

function parseJsonLike(text: string): unknown | null {
	const stripped = stripCodeFence(text);
	try {
		return JSON.parse(stripped);
	} catch {
		// 前後に説明文が付いた応答も許容する
	}

	const objectStart = stripped.indexOf('{');
	const arrayStart = stripped.indexOf('[');
	const start = objectStart >= 0 && (arrayStart < 0 || objectStart < arrayStart) ? objectStart : arrayStart;
	if (start < 0) return null;
	const open = stripped[start];
	const close = open === '{' ? '}' : ']';
	const end = stripped.lastIndexOf(close);
	if (end <= start) return null;
	try {
		return JSON.parse(stripped.slice(start, end + 1));
	} catch {
		return null;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value != null && !Array.isArray(value);
}

function normalizeResultRef(value: unknown): string | null {
	if (typeof value === 'number' && Number.isInteger(value) && value > 0) return `n${value}`;
	if (typeof value !== 'string') return null;
	const match = value.trim().match(/^#?n?(\d+)$/i);
	return match == null ? null : `n${match[1]}`;
}

/** LLM応答から厳密な件別結果だけを取り出す。壊れた応答は null */
export function parseAiTlFilterLlmResponse(text: string): AiTlFilterLlmResult[] | null {
	const parsed = parseJsonLike(text);
	if (parsed == null) return null;
	const rawResults = Array.isArray(parsed)
		? parsed
		: isRecord(parsed) && Array.isArray(parsed.results)
			? parsed.results
			: null;
	if (rawResults == null) return null;

	const results: AiTlFilterLlmResult[] = [];
	const seen = new Set<string>();
	for (const raw of rawResults) {
		if (!isRecord(raw)) continue;
		const ref = normalizeResultRef(raw.id ?? raw.ref);
		if (ref == null || seen.has(ref)) continue;
		seen.add(ref);

		const rawAction = typeof raw.action === 'string' ? raw.action.toLowerCase() : 'show';
		const action = ['filter', 'hide', 'collapse'].includes(rawAction) ? 'filter' as const : 'show' as const;
		const rawConfidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
			? raw.confidence
			: 0;
		// 0-1指定にも関わらず百分率で返すモデルがあるため、1超100以下は百分率として正規化する
		// 100を超える値は壊れた応答なので、最大確信度ではなく不明として扱う
		const confidence = rawConfidence > 1 && rawConfidence <= 100
			? rawConfidence / 100
			: rawConfidence >= 0 && rawConfidence <= 1
				? rawConfidence
				: 0;
		const labels = Array.isArray(raw.labels)
			? raw.labels.filter((label): label is string => typeof label === 'string')
				.map(label => label.trim())
				.filter(label => label !== '')
				.slice(0, 3)
			: [];
		const reason = typeof raw.reason === 'string' && collapseWhitespace(raw.reason) !== ''
			? collapseWhitespace(raw.reason).slice(0, 80)
			: labels[0] ?? 'AI判定';
		results.push({ ref, action, confidence, reason, labels });
	}
	return results;
}
