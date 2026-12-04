/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export interface ProfileSummaryProfileInput {
	name: string | null;
	location: string | null;
	description: string | null;
}

export interface ProfileSummaryUserContent {
	userContent: string;
	includedNoteCount: number;
	omittedNoteCount: number;
	truncatedNoteCount: number;
}

function normalizeInlineText(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

export function truncateTextByChars(text: string, maxChars: number): { text: string; truncated: boolean } {
	if (text.length <= maxChars) return { text, truncated: false };
	const chars = Array.from(text);
	if (chars.length <= maxChars) return { text, truncated: false };
	return { text: chars.slice(0, Math.max(0, maxChars - 1)).join('') + '…', truncated: true };
}

function perNoteCharLimit(noteCount: number): number {
	if (noteCount <= 30) return 1200;
	if (noteCount <= 300) return 500;
	return 240;
}

/**
 * プロフィール要約の入力を、モデル別の文字数予算へ収める。
 *
 * 新しい順の入力を保ったまま、1 件ごとの長さと総文字数の両方を制限する。
 * 予算から外れた投稿は詰め込まず、省略件数を入力へ明示して LLM が
 * 「全件を読んだ」と誤認しないようにする。
 */
export function buildProfileSummaryUserContent(
	profile: ProfileSummaryProfileInput,
	notesTexts: readonly string[],
	maxChars: number,
): ProfileSummaryUserContent {
	const noteCharLimit = perNoteCharLimit(notesTexts.length);
	const header = [
		'プロフィール情報:',
		`名前: ${profile.name ?? ''}`,
		`場所: ${profile.location ?? ''}`,
		`自己紹介: ${truncateTextByChars(normalizeInlineText(profile.description ?? ''), 1000).text}`,
		'',
		`投稿 (新しい順。1件あたり最大${noteCharLimit}文字):`,
	].join('\n');

	// 末尾の省略注記分を先に残す。投稿が少ない通常時でも無駄になるのは数十文字だけ
	const omittedNoticeReserve = 96;
	let usedChars = header.length + omittedNoticeReserve;
	const lines: string[] = [];
	let truncatedNoteCount = 0;

	for (const rawText of notesTexts) {
		const normalized = normalizeInlineText(rawText);
		if (normalized === '') continue;
		const truncated = truncateTextByChars(normalized, noteCharLimit);
		if (truncated.truncated) truncatedNoteCount++;
		const line = `- ${truncated.text}`;
		if (usedChars + line.length + 1 > maxChars) continue;
		lines.push(line);
		usedChars += line.length + 1;
	}

	const omittedNoteCount = notesTexts.length - lines.length;
	const notices: string[] = [];
	if (truncatedNoteCount > 0) {
		notices.push(`${truncatedNoteCount}件の投稿は長いため途中まで`);
	}
	if (omittedNoteCount > 0) {
		notices.push(`${omittedNoteCount}件の投稿は文字数上限のため省略`);
	}
	const notice = notices.length > 0 ? `\n\n注: ${notices.join('、')}されています。` : '';
	let userContent = `${header}\n${lines.join('\n')}${notice}`;

	if (userContent.length > maxChars) {
		userContent = truncateTextByChars(userContent, maxChars).text;
	}

	return {
		userContent,
		includedNoteCount: lines.length,
		omittedNoteCount,
		truncatedNoteCount,
	};
}
