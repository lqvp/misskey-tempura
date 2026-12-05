/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { generateLLMResponse } from '@tempura/frontend/utility/tempura-script/llm.js';
import type { GenerateLLMOptions } from '@tempura/frontend/utility/tempura-script/llm.js';
import { extractLLMText } from '@tempura/frontend/utility/tempura-script/llm-response.js';
import { parseTlDigestResponse } from '@tempura/frontend/utility/tempura-script/tl-digest/parser.js';
import type { ParsedTlDigest, PreparedDigestNote } from '@tempura/frontend/utility/tempura-script/tl-digest/types.js';

const MAX_NOTIFICATIONS = 100;
const MAX_TEXT_CHARS = 240;

function record(value: unknown): Record<string, unknown> | null {
	return value != null && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function clean(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

function truncate(text: string, maxChars: number): string {
	const chars = Array.from(clean(text));
	return chars.length <= maxChars ? chars.join('') : chars.slice(0, maxChars - 1).join('') + '…';
}

function formatTime(iso: unknown): string {
	const date = new Date(typeof iso === 'string' ? iso : '');
	if (Number.isNaN(date.getTime())) return '--/-- --:--';
	return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function acct(user: unknown): string {
	const u = record(user);
	if (u == null || typeof u.username !== 'string') return '@unknown';
	return `@${u.username}${typeof u.host === 'string' && u.host !== '' ? `@${u.host}` : ''}`;
}

export function prepareNotificationsForDigest(notifications: readonly Misskey.entities.Notification[]): {
	promptInput: string;
	refMap: Map<string, PreparedDigestNote>;
	count: number;
} {
	const lines: string[] = [];
	const refMap = new Map<string, PreparedDigestNote>();
	let index = 0;

	for (const item of notifications) {
		const raw = record(item);
		if (raw == null) continue;
		const note = record(raw.note);
		const visibility = typeof note?.visibility === 'string' ? note.visibility : '';
		// ダイレクトとローカル限定は通知の存在自体も外部 LLM へ送らない
		if (visibility === 'specified' || note?.localOnly === true) continue;

		index += 1;
		const seqId = `n${index}`;
		const type = typeof raw.type === 'string' ? raw.type : 'unknown';
		const user = acct(raw.user);
		const parts = [`${seqId} ${user} (${formatTime(raw.createdAt)}) [${type}]`];
		if (typeof raw.reaction === 'string') parts.push(`reaction: ${raw.reaction}`);

		if (note != null) {
			const bodyAllowed = visibility === 'public' || visibility === 'home' || visibility === 'public_non_ltl';
			const cw = typeof note.cw === 'string' ? note.cw : '';
			const text = typeof note.text === 'string' ? note.text : '';
			if (bodyAllowed) {
				const content = cw !== '' ? `[CW: ${truncate(cw, 80)}] ${truncate(text, MAX_TEXT_CHARS)}` : truncate(text, MAX_TEXT_CHARS);
				if (content !== '') parts.push(`note: ${content}`);
			} else if (visibility === 'followers') {
				parts.push('note: (followers-only content omitted)');
			}
		}
		const line = parts.join(' ');
		if (typeof note?.id === 'string') {
			refMap.set(seqId, {
				seqId,
				noteId: note.id,
				username: user,
				createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
				line,
				renoteCount: 0,
			});
		}
		lines.push(line);
	}

	return { promptInput: lines.join('\n'), refMap, count: lines.length };
}

function buildSystemInstruction(): string {
	return [
		'You are a notification digest assistant for a microblogging user.',
		'Group the provided notifications into important or actionable topics, up to 5.',
		'Prioritize mentions, replies, quotes, and concrete questions over passive reactions.',
		'Do NOT invent facts, usernames, or URLs. Do NOT include URLs or Markdown links in your output.',
		'Each input notification begins with a reference ID such as "n1", "n2". For each topic, list the relevant reference IDs in "refs".',
		'Respond ONLY with a valid JSON object matching this exact schema (no markdown code fences, no extra commentary):',
		'{"topics":[{"title":"Short topic title","summary":"Concise 1-2 sentence summary","refs":["n1","n2"]}]}',
		'If there are no important notifications, respond with: {"topics":[]}',
	].join('\n');
}

export async function generateNotificationDigest(options: {
	beforeSend?: GenerateLLMOptions['beforeSend'];
} = {}): Promise<ParsedTlDigest & { count: number }> {
	const notifications = await misskeyApi('i/notifications', {
		limit: MAX_NOTIFICATIONS,
		markAsRead: false,
	});
	const prepared = prepareNotificationsForDigest(notifications);
	if (prepared.count === 0) {
		return { topics: [], fallbackText: null, count: 0 };
	}
	const response = await generateLLMResponse({
		usagePurpose: 'notification-digest',
		userContent: prepared.promptInput,
		systemInstruction: buildSystemInstruction(),
		beforeSend: options.beforeSend,
	});
	const parsed = parseTlDigestResponse(extractLLMText(response), prepared.refMap);
	if (parsed == null) {
		throw new Error('invalid notification digest response');
	}
	return { ...parsed, count: prepared.count };
}
