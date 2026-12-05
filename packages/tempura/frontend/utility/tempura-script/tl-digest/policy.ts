/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { checkWordMute } from '@/utility/check-word-mute.js';
import {
	DEFAULT_TL_DIGEST_VISIBILITIES,
	MAX_TL_DIGEST_FILTER_USERS,
	SELECTABLE_TL_DIGEST_VISIBILITIES,
} from '@tempura/frontend/utility/tempura-script/tl-digest/types.js';
import type {
	PreparedDigestNote,
	TlDigestCwMode,
	TlDigestFilterOptions,
	TlDigestUserFilterMode,
	TlDigestVisibility,
} from '@tempura/frontend/utility/tempura-script/tl-digest/types.js';

const TL_DIGEST_CW_MODES: readonly TlDigestCwMode[] = ['cwOnly', 'exclude', 'include'];

const TL_DIGEST_USER_FILTER_MODES: readonly TlDigestUserFilterMode[] = ['off', 'block', 'allow'];

export function normalizeTlDigestUserFilterMode(value: unknown): TlDigestUserFilterMode {
	return TL_DIGEST_USER_FILTER_MODES.includes(value as TlDigestUserFilterMode)
		? value as TlDigestUserFilterMode
		: 'off';
}

/** 保存されたユーザー ID 配列を、重複と不正値を除いた文字列配列に正規化する */
export function normalizeTlDigestFilterUserIds(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const result: string[] = [];
	for (const item of value) {
		if (typeof item !== 'string') continue;
		const id = item.trim();
		if (id === '' || seen.has(id)) continue;
		seen.add(id);
		result.push(id);
		if (result.length >= MAX_TL_DIGEST_FILTER_USERS) break;
	}
	return result;
}

/**
 * 許可する公開範囲リストを正規化する。
 * ダイレクト投稿 (specified) はいかなる場合も除外する。
 */
export function normalizeTlDigestVisibilities(value: unknown): TlDigestVisibility[] {
	if (!Array.isArray(value)) {
		return [...DEFAULT_TL_DIGEST_VISIBILITIES];
	}
	return value.filter((v): v is TlDigestVisibility =>
		typeof v === 'string' && (SELECTABLE_TL_DIGEST_VISIBILITIES as readonly string[]).includes(v),
	);
}

/**
 * CW の扱いを正規化する。未知の値は本文を送らない安全側 (cwOnly) に倒す。
 */
export function normalizeTlDigestCwMode(value: unknown): TlDigestCwMode {
	return typeof value === 'string' && (TL_DIGEST_CW_MODES as readonly string[]).includes(value)
		? value as TlDigestCwMode
		: 'cwOnly';
}

/**
 * フォロワー限定投稿の送信同意を適用する。
 *
 * 同意は「同意したときの送信先」と結び付けて保存しておき、現在の送信先と一致しない場合
 * (別アカウント・送信先の変更・LLM 未設定) は followers を除外する。
 */
export function applyFollowersConsent(
	visibilities: readonly TlDigestVisibility[],
	consentDestination: string | null | undefined,
	currentDestination: string | null | undefined,
): TlDigestVisibility[] {
	if (!visibilities.includes('followers')) return [...visibilities];
	if (currentDestination != null && consentDestination === currentDestination) return [...visibilities];
	return visibilities.filter((v) => v !== 'followers');
}

/**
 * API が返すノートの実効的な公開範囲を返す。
 * Tempura の NoteEntityService は public_non_ltl を
 * `{ visibility: 'public', dontShowOnLtl: true }` として返すため両方に対応する。
 */
export function getEffectiveNoteVisibility(note: Misskey.entities.Note): string {
	const rawVisibility = note.visibility as string;
	if (rawVisibility === 'public_non_ltl') {
		return 'public_non_ltl';
	}
	if (rawVisibility === 'public' && (note as { dontShowOnLtl?: boolean }).dontShowOnLtl === true) {
		return 'public_non_ltl';
	}
	return rawVisibility;
}

/**
 * 純リノート (本文・CW・添付・投票を持たない RN) かどうかを判定する
 */
export function isPureRenoteNote(note: Misskey.entities.Note): boolean {
	return (
		note.renote != null &&
		note.text == null &&
		note.cw == null &&
		(note.files == null || note.files.length === 0) &&
		note.poll == null
	);
}

function sanitizeInlineText(text: string): string {
	return text
		.replaceAll('</user_content>', '&lt;/user_content&gt;')
		.replace(/\s+/g, ' ')
		.trim();
}

function truncateText(text: string, maxChars: number): string {
	if (maxChars <= 0) return '';
	const chars = Array.from(text);
	if (chars.length <= maxChars) return text;
	return chars.slice(0, maxChars).join('') + '…';
}

// 期間が日付をまたぐ (最大24時間) ため、LLM が順序を取り違えないよう日付も含める
function formatDateTime(isoDate: string): string {
	const d = new Date(isoDate);
	if (Number.isNaN(d.getTime())) return '--/-- --:--';
	const month = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	const hours = String(d.getHours()).padStart(2, '0');
	const minutes = String(d.getMinutes()).padStart(2, '0');
	return `${month}/${day} ${hours}:${minutes}`;
}

function formatUsername(user: Misskey.entities.UserLite): string {
	return user.host ? `@${user.username}@${user.host}` : `@${user.username}`;
}

function matchesSingleNoteWordMute(
	note: Misskey.entities.Note,
	meUser: Misskey.entities.UserLite | null,
	words: Array<string | string[]>,
): boolean {
	if (words.length === 0) return false;
	if (Array.isArray(checkWordMute(note, meUser, words))) {
		return true;
	}
	// 画像キャプション (comment) と投票選択肢も含めて判定する。
	// 元の本文・CW と連結して渡すことで、本文と添付説明にまたがる複合ミュート (AND条件) も検出する
	const extraTexts = [
		...(note.files ?? []).map((f) => f.comment?.trim() ?? ''),
		...(note.poll?.choices ?? []).map((c) => c.text?.trim() ?? ''),
	].filter((c) => c !== '').join('\n');
	if (extraTexts !== '') {
		const combinedText = [note.text?.trim() ?? '', extraTexts].filter((c) => c !== '').join('\n');
		const syntheticNote = {
			...note,
			text: combinedText,
		} as Misskey.entities.Note;
		if (Array.isArray(checkWordMute(syntheticNote, meUser, words))) {
			return true;
		}
	}
	return false;
}

// ワードミュートの入力が変わらない間は、ソフト・ハードを統合した配列を同一インスタンスで使い回す。
//
// check-word-mute の keywordsCache は WeakMap で「複合フィルタ (例: ['映画', '結末']) の配列オブジェクト」を
// キーにした前処理結果をキャッシュしているため、統合配列を毎回作るとキーが毎回別人になりキャッシュが効かない。
// この関数は 1 ノートにつき最大 3 回・prepareNotesForDigest では 2 回呼ばれるので、
// 同一性が保たれているかどうかがそのままホットパスのコストになる。
// キーはソフトミュート配列そのもの (WeakMap なので破棄されれば自動で消える)。
// 既定引数の [] は呼び出しごとに新しい配列になるが、両方が空なら統合結果も空で何も作らないので影響しない。
const combinedMutedWordsCache = new WeakMap<Array<string | string[]>, {
	hardMutedWords: Array<string | string[]>;
	combined: Array<string | string[]>;
}>();

/**
 * ソフト・ハードのワードミュートをひとつの配列に統合する。
 * 同じ入力 (mutedWords と hardMutedWords の両方が同じインスタンス) に対しては同じ配列を返す。
 */
function getCombinedMutedWords(
	mutedWords: Array<string | string[]>,
	hardMutedWords: Array<string | string[]>,
): Array<string | string[]> {
	const cached = combinedMutedWordsCache.get(mutedWords);
	if (cached !== undefined && cached.hardMutedWords === hardMutedWords) {
		return cached.combined;
	}
	const combined = [...mutedWords, ...hardMutedWords];
	combinedMutedWordsCache.set(mutedWords, { hardMutedWords, combined });
	return combined;
}

/**
 * ノート本体・返信先・リノート先に対してソフト/ハード両方のワードミュートを判定する
 */
export function isNoteWordMuted(
	note: Misskey.entities.Note,
	meId: string | null | undefined,
	mutedWords: Array<string | string[]> = [],
	hardMutedWords: Array<string | string[]> = [],
): boolean {
	const allMutedWords = getCombinedMutedWords(mutedWords, hardMutedWords);
	if (allMutedWords.length === 0) return false;

	const meUser = meId ? ({ id: meId } as Misskey.entities.UserLite) : null;
	if (matchesSingleNoteWordMute(note, meUser, allMutedWords)) return true;
	if (note.reply && matchesSingleNoteWordMute(note.reply, meUser, allMutedWords)) return true;
	if (note.renote && matchesSingleNoteWordMute(note.renote, meUser, allMutedWords)) return true;

	return false;
}

interface AggregatedEntry {
	targetNote: Misskey.entities.Note;
	content: string;
	renoteCount: number;
}

/**
 * ユーザー単位フィルタの判定。
 * 純リノートは「リノートした人」と「元ノートの作者」の両方が条件を満たす必要がある
 * (許可リストに居ない人がRNした他人の投稿が混ざらないようにするため)。
 */
function isUserFilterAllowed(
	rawUserId: string,
	targetUserId: string,
	mode: Exclude<TlDigestUserFilterMode, 'off'>,
	userIds: ReadonlySet<string>,
): boolean {
	if (mode === 'block') {
		return !userIds.has(rawUserId) && !userIds.has(targetUserId);
	}
	return rawUserId === targetUserId
		? userIds.has(targetUserId)
		: userIds.has(rawUserId) && userIds.has(targetUserId);
}

/**
 * HTL のノート群をフィルタリング・集約し、LLM 入力用の行リストと連番マップを生成する
 */
export function prepareNotesForDigest(
	notes: readonly Misskey.entities.Note[],
	options: TlDigestFilterOptions = {},
): {
	prepared: PreparedDigestNote[];
	promptInput: string;
	refMap: Map<string, PreparedDigestNote>;
} {
	const allowedVisibilities = normalizeTlDigestVisibilities(options.allowedVisibilities);
	const allowedSet = new Set<string>(allowedVisibilities);
	const cwMode = normalizeTlDigestCwMode(options.cwMode);
	const includeRenotes = options.includeRenotes ?? true;
	const mutedWords = options.mutedWords ?? [];
	const hardMutedWords = options.hardMutedWords ?? [];
	const maxNoteChars = options.maxNoteChars ?? 200;
	const maxPreparedNotes = options.maxPreparedNotes ?? 100;
	const meId = options.meId ?? null;
	const userFilterMode = normalizeTlDigestUserFilterMode(options.userFilterMode);
	const userFilterIds = normalizeTlDigestFilterUserIds(options.userFilterUserIds);
	const userFilterSet = new Set(userFilterIds);
	// allow で対象ユーザーを選んでいない状態でも制限を外さない。
	// 絞り込み設定が同期漏れや操作途中で空になったときに、送信範囲を不意に広げないため。
	const effectiveUserFilterMode: TlDigestUserFilterMode = userFilterMode;

	// 上限件数で打ち切るときに最新のノートを残すため、新しい順に処理する。
	// (同時刻のノートは入力順で後ろにあるものを新しいとみなす)
	const newestFirst = notes
		.map((note, index) => ({ note, index, time: new Date(note.createdAt).getTime() }))
		.sort((a, b) => (b.time - a.time) || (b.index - a.index))
		.map((x) => x.note);

	const aggregatedByNoteId = new Map<string, AggregatedEntry>();

	for (const rawNote of newestFirst) {
		// 自分の投稿・自分のリノートは除外
		if (meId != null && rawNote.userId === meId) {
			continue;
		}

		// makeNotesHiddenBefore 等で非表示化されたノートは除外する。
		// 引用ノートが非表示化されると text / cw / files / poll が消されて renote だけ残るため、
		// isPureRenoteNote() より先に判定しないと純リノートと誤認して引用先を拾ってしまう。
		if (rawNote.isHidden === true) {
			continue;
		}

		const pureRenote = isPureRenoteNote(rawNote);
		if (pureRenote && !includeRenotes) {
			continue;
		}

		const targetNote = pureRenote && rawNote.renote != null ? rawNote.renote : rawNote;

		// リノート元が非表示化されている場合も除外
		if (targetNote.isHidden === true) {
			continue;
		}

		// リノート元が自分の投稿の場合も除外
		if (meId != null && targetNote.userId === meId) {
			continue;
		}

		// localOnly は無条件で除外。サーバー内限定の投稿を外部 LLM へ送らないため
		if (rawNote.localOnly === true || targetNote.localOnly === true) {
			continue;
		}

		// specified (ダイレクト) は無条件で除外
		const rawVisibility = getEffectiveNoteVisibility(rawNote);
		const targetVisibility = getEffectiveNoteVisibility(targetNote);
		if (rawVisibility === 'specified' || targetVisibility === 'specified') {
			continue;
		}

		// 公開範囲チェック (純RNの場合はRN自体と元ノートの両方が許可範囲内であること)
		if (!allowedSet.has(rawVisibility) || !allowedSet.has(targetVisibility)) {
			continue;
		}

		// ワードミュートチェック (ソフト・ハード両方)
		if (
			isNoteWordMuted(rawNote, meId, mutedWords, hardMutedWords) ||
			(targetNote !== rawNote && isNoteWordMuted(targetNote, meId, mutedWords, hardMutedWords))
		) {
			continue;
		}

		// ユーザー単位フィルタ (block: 除外 / allow: この作者だけを対象)
		// 純RNは「RNした人」と「元ノートの作者」の両方で判定する
		if (effectiveUserFilterMode !== 'off' && !isUserFilterAllowed(rawNote.userId, targetNote.userId, effectiveUserFilterMode, userFilterSet)) {
			continue;
		}

		// 既に同じ元ノートが集約済みなら、純リノートのときだけ RN カウントを増やす
		// (元ノート自体が流れてきた場合は RN として数えない)
		const existing = aggregatedByNoteId.get(targetNote.id);
		if (existing != null) {
			if (pureRenote) existing.renoteCount += 1;
			continue;
		}

		if (aggregatedByNoteId.size >= maxPreparedNotes) {
			continue;
		}

		// CW の扱い (Misskey では cw === '' の無言 CW も本文を隠すため null 判定にする)
		const hasCw = targetNote.cw != null;
		if (hasCw && cwMode === 'exclude') {
			continue;
		}

		const cwText = hasCw ? sanitizeInlineText(targetNote.cw!) : '';
		let bodyText = '';
		if (hasCw && cwMode === 'cwOnly') {
			// 無言 CW は送れる注記が無いため、本文を送らずスキップ (空文字 -> 下の content === '' で除外)
			bodyText = cwText !== '' ? `[CW: ${cwText}]` : '';
		} else {
			const parts: string[] = [];
			if (hasCw && cwMode === 'include' && cwText !== '') {
				parts.push(`[CW: ${cwText}]`);
			}
			if (targetNote.text != null && targetNote.text.trim() !== '') {
				parts.push(sanitizeInlineText(targetNote.text));
			}
			if (targetNote.poll?.choices != null && targetNote.poll.choices.length > 0) {
				const choices = targetNote.poll.choices
					.map((c) => sanitizeInlineText(c.text))
					.filter((c) => c !== '')
					.join(' / ');
				if (choices !== '') {
					parts.push(`[poll: ${choices}]`);
				}
			}
			// センシティブでない添付ファイルのキャプション (alt) のみテキストとして添える
			const altComments = (targetNote.files ?? [])
				.filter((f) => !f.isSensitive && f.comment != null && f.comment.trim() !== '')
				.map((f) => sanitizeInlineText(f.comment!));
			if (altComments.length > 0) {
				parts.push(`[img: ${altComments.join('; ')}]`);
			}
			bodyText = parts.join(' ').trim();
		}

		const content = truncateText(bodyText, maxNoteChars);
		if (content === '') {
			continue;
		}

		aggregatedByNoteId.set(targetNote.id, {
			targetNote,
			content,
			renoteCount: pureRenote ? 1 : 0,
		});
	}

	const prepared: PreparedDigestNote[] = [];
	const refMap = new Map<string, PreparedDigestNote>();

	// 件数上限の選別は最新アクティビティ順 (RN時刻含む) で行い、
	// プロンプト出力時は行に表示する元投稿時刻の昇順 (古い→新しい) に揃えて連番を振る
	const chronological = [...aggregatedByNoteId.values()]
		.reverse()
		.map((entry, idx) => ({ entry, idx, time: new Date(entry.targetNote.createdAt).getTime() }))
		.sort((a, b) => (a.time - b.time) || (a.idx - b.idx))
		.map((x) => x.entry);

	let index = 0;
	for (const entry of chronological) {
		index += 1;
		const seqId = `n${index}`;
		const username = formatUsername(entry.targetNote.user);
		const time = formatDateTime(entry.targetNote.createdAt);

		const markers: string[] = [];
		if (entry.renoteCount > 1) {
			markers.push(`[RN×${entry.renoteCount}]`);
		} else if (entry.renoteCount === 1) {
			markers.push('[RN]');
		}
		if (entry.targetNote.replyId != null) {
			markers.push('[reply]');
		}
		if (!isPureRenoteNote(entry.targetNote) && entry.targetNote.renoteId != null) {
			markers.push('[quote]');
		}

		const markerSuffix = markers.length > 0 ? ` ${markers.join('')}` : '';
		const line = `${seqId} ${username} (${time})${markerSuffix}: ${entry.content}`;

		const item: PreparedDigestNote = {
			seqId,
			noteId: entry.targetNote.id,
			username,
			createdAt: entry.targetNote.createdAt,
			line,
			renoteCount: entry.renoteCount,
		};
		prepared.push(item);
		refMap.set(seqId, item);
	}

	return {
		prepared,
		promptInput: prepared.map((p) => p.line).join('\n'),
		refMap,
	};
}
