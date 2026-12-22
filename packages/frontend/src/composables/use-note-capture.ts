/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { onUnmounted, reactive } from 'vue';
import * as Misskey from 'misskey-js';
import { EventEmitter } from 'eventemitter3';
import { createVisibilityAwareInterval } from '@@/js/interval.js';
import type { Reactive } from 'vue';
import type { NoteUpdatedEvent } from 'misskey-js/streaming.types.js';
import { useStream } from '@/stream.js';
import { $i } from '@/i.js';
import { store } from '@/store.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { prefer } from '@/preferences.js';
import { globalEvents } from '@/events.js';
import { noteEvents } from '@/utility/note-events.js';

export { noteEvents };

type NoteDiff = Pick<Misskey.entities.Note, 'reactions' | 'reactionEmojis'> & {
	pollChoices?: NonNullable<Misskey.entities.Note['poll']>['choices'];
};

const fetchEvent = new EventEmitter<{
	[id: string]: NoteDiff;
}>();

const pollingQueue = new Map<string, {
	referenceCount: number;
	lastAddedAt: number;
}>();

const realtimeCaptureQueue = new Map<string, {
	referenceCount: number;
	hasPoll: boolean;
}>();

function pollingEnqueue(note: Pick<Misskey.entities.Note, 'id' | 'createdAt'>) {
	if (pollingQueue.has(note.id)) {
		const data = pollingQueue.get(note.id)!;
		pollingQueue.set(note.id, {
			...data,
			referenceCount: data.referenceCount + 1,
			lastAddedAt: Date.now(),
		});
	} else {
		pollingQueue.set(note.id, {
			referenceCount: 1,
			lastAddedAt: Date.now(),
		});
	}
}

function pollingDequeue(note: Pick<Misskey.entities.Note, 'id' | 'createdAt'>) {
	const data = pollingQueue.get(note.id);
	if (data == null) return;

	if (data.referenceCount === 1) {
		pollingQueue.delete(note.id);
	} else {
		pollingQueue.set(note.id, {
			...data,
			referenceCount: data.referenceCount - 1,
		});
	}
}

function realtimeCaptureEnqueue(note: Pick<Misskey.entities.Note, 'id' | 'poll'>): number {
	const data = realtimeCaptureQueue.get(note.id);
	const referenceCount = (data?.referenceCount ?? 0) + 1;
	realtimeCaptureQueue.set(note.id, {
		referenceCount,
		hasPoll: note.poll != null,
	});
	return referenceCount;
}

function realtimeCaptureDequeue(note: Pick<Misskey.entities.Note, 'id'>): number {
	const data = realtimeCaptureQueue.get(note.id);
	if (data == null) return 0;

	if (data.referenceCount === 1) {
		// 保留中の再同期要求が参照するリビジョンを再利用しないため、リビジョンは削除しない
		realtimeCaptureQueue.delete(note.id);
		return 0;
	}

	const referenceCount = data.referenceCount - 1;
	realtimeCaptureQueue.set(note.id, {
		...data,
		referenceCount,
	});
	return referenceCount;
}

function isNoSuchNoteError(error: unknown): boolean {
	return error != null && typeof error === 'object' && (error as { code?: unknown }).code === 'NO_SUCH_NOTE';
}

function markNoteUnavailable(noteId: string): void {
	globalEvents.emit('noteDeleted', noteId);
	realtimeCaptureQueue.delete(noteId);
	realtimeNoteUpdateRevisions.delete(noteId);
}

const REALTIME_NOTE_UPDATE_REVISION_LIMIT = 2000;
const realtimeNoteUpdateRevisions = new Map<string, number>();
let realtimeNoteUpdateRevisionSequence = 0;

function getRealtimeNoteUpdateRevision(noteId: string): number {
	return realtimeNoteUpdateRevisions.get(noteId) ?? 0;
}

function setRealtimeNoteUpdateRevision(noteId: string): number {
	// 上限超過で削除されたリビジョンを再利用しないよう、全ノート共通の単調増加値を使う
	const nextRevision = ++realtimeNoteUpdateRevisionSequence;
	realtimeNoteUpdateRevisions.delete(noteId);
	realtimeNoteUpdateRevisions.set(noteId, nextRevision);
	if (realtimeNoteUpdateRevisions.size > REALTIME_NOTE_UPDATE_REVISION_LIMIT) {
		const oldest = realtimeNoteUpdateRevisions.keys().next().value;
		if (oldest != null) realtimeNoteUpdateRevisions.delete(oldest);
	}
	return nextRevision;
}

function bumpRealtimeNoteUpdateRevision(noteId: string): void {
	setRealtimeNoteUpdateRevision(noteId);
}

/**
 * 再同期要求の開始リビジョンを取得する。未更新のノートも開始時点で採番しておき、
 * 更新後に上限超過で削除されても古い応答と一致しないようにする。
 */
function captureRealtimeNoteUpdateRevision(noteId: string): number {
	const current = realtimeNoteUpdateRevisions.get(noteId);
	if (current != null) return current;
	return setRealtimeNoteUpdateRevision(noteId);
}

type RealtimeNoteUpdatedHandler = (noteData: NoteUpdatedEvent) => void;

const realtimeNoteUpdatedHandlers = new Map<string, Set<RealtimeNoteUpdatedHandler>>();
const realtimeNoteUpdatedDispatchers = new WeakMap<Misskey.IStream, RealtimeNoteUpdatedHandler>();

function ensureRealtimeNoteUpdatedDispatcher(connection: Misskey.IStream): void {
	if (realtimeNoteUpdatedDispatchers.has(connection)) return;
	const dispatcher: RealtimeNoteUpdatedHandler = (noteData) => {
		const handlers = realtimeNoteUpdatedHandlers.get(noteData.id);
		if (handlers == null) return;
		for (const handler of [...handlers]) {
			handler(noteData);
		}
	};
	realtimeNoteUpdatedDispatchers.set(connection, dispatcher);
	connection.on('noteUpdated', dispatcher);
}

function addRealtimeNoteUpdatedHandler(connection: Misskey.IStream, noteId: string, handler: RealtimeNoteUpdatedHandler): void {
	ensureRealtimeNoteUpdatedDispatcher(connection);
	let handlers = realtimeNoteUpdatedHandlers.get(noteId);
	if (handlers == null) {
		handlers = new Set();
		realtimeNoteUpdatedHandlers.set(noteId, handlers);
	}
	handlers.add(handler);
}

function removeRealtimeNoteUpdatedHandler(connection: Misskey.IStream, noteId: string, handler: RealtimeNoteUpdatedHandler): void {
	const handlers = realtimeNoteUpdatedHandlers.get(noteId);
	if (handlers == null) return;
	handlers.delete(handler);
	if (handlers.size === 0) realtimeNoteUpdatedHandlers.delete(noteId);
	if (realtimeNoteUpdatedHandlers.size === 0) {
		const dispatcher = realtimeNoteUpdatedDispatchers.get(connection);
		if (dispatcher != null) {
			connection.off('noteUpdated', dispatcher);
			realtimeNoteUpdatedDispatchers.delete(connection);
		}
	}
}

function emitNoteDiffs(items: { id: string; reactions: Misskey.entities.Note['reactions']; reactionEmojis: Misskey.entities.Note['reactionEmojis']; pollChoices?: NoteDiff['pollChoices'] }[], generation?: number): void {
	if (generation != null && generation !== realtimeCaptureDirtyGeneration) return;
	for (const item of items) {
		fetchEvent.emit(item.id, {
			reactions: item.reactions,
			reactionEmojis: item.reactionEmojis,
			...(item.pollChoices ? { pollChoices: item.pollChoices } : {}),
		});
		noteEvents.emit(`diffFetched:${item.id}`);
	}
}

function fetchNoteDiffs(ids: string[], generation?: number): Promise<boolean> {
	if (ids.length === 0) return Promise.resolve(true);
	const startRevisions = generation == null ? null : new Map(ids.map(id => [id, captureRealtimeNoteUpdateRevision(id)]));
	return misskeyApi('notes/show-partial-bulk', {
		noteIds: ids,
	}).then(items => {
		const freshItems = startRevisions == null ? items : items.filter(item => getRealtimeNoteUpdateRevision(item.id) === startRevisions.get(item.id));
		emitNoteDiffs(freshItems, generation);
		return freshItems.length === items.length;
	}).catch(() => {
		// 次回のポーリングまたは再接続で再同期する
		return false;
	});
}

function fetchPollNoteDiff(id: string, generation?: number): Promise<boolean> {
	const startRevision = generation == null ? null : captureRealtimeNoteUpdateRevision(id);
	return misskeyApi('notes/show', { noteId: id }).then(item => {
		if (startRevision != null && getRealtimeNoteUpdateRevision(id) !== startRevision) return false;
		emitNoteDiffs([{
			id: item.id,
			reactions: item.reactions,
			reactionEmojis: item.reactionEmojis,
			pollChoices: item.poll?.choices,
		}], generation);
		return true;
	}).catch(error => {
		if (isNoSuchNoteError(error)) {
			markNoteUnavailable(id);
			return true;
		}
		// 次回の再接続で再同期する
		return false;
	});
}

async function resyncRealtimeCaptures(generation?: number): Promise<boolean> {
	const entries = [...realtimeCaptureQueue.entries()]
		.sort(([a], [b]) => (a > b ? -1 : 1));
	let succeeded = true;

	for (let i = 0; i < entries.length; i += 100) {
		const chunk = entries.slice(i, i + 100);
		succeeded = await fetchNoteDiffs(chunk.map(([id]) => id), generation) && succeeded;

		const pollIds = chunk.filter(([, data]) => data.hasPoll).map(([id]) => id);
		for (let j = 0; j < pollIds.length; j += 5) {
			const results = await Promise.all(pollIds.slice(j, j + 5).map(id => fetchPollNoteDiff(id, generation)));
			succeeded = results.every(Boolean) && succeeded;
		}
	}

	return succeeded;
}

let realtimeResyncConnection: Misskey.IStream | null = null;
let realtimeCaptureDirty = false;
let realtimeCaptureDirtyGeneration = 0;
let realtimeCaptureResyncInFlight = false;
let realtimeCaptureResyncRetryTimer: number | null = null;
let realtimeCaptureResyncFailureCount = 0;
const REALTIME_RESYNC_RETRY_DELAYS = [1000, 3000, 10000];

function scheduleRealtimeCaptureResyncRetry(connection: Misskey.IStream): void {
	if (realtimeCaptureResyncRetryTimer != null) return;
	const delay = REALTIME_RESYNC_RETRY_DELAYS[Math.min(realtimeCaptureResyncFailureCount - 1, REALTIME_RESYNC_RETRY_DELAYS.length - 1)];
	realtimeCaptureResyncRetryTimer = window.setTimeout(() => {
		realtimeCaptureResyncRetryTimer = null;
		runRealtimeCaptureResync(connection);
	}, delay);
}

function runRealtimeCaptureResync(connection: Misskey.IStream): void {
	if (!realtimeCaptureDirty || realtimeCaptureResyncInFlight || connection.state !== 'connected') return;
	realtimeCaptureResyncInFlight = true;
	const generation = realtimeCaptureDirtyGeneration;
	void resyncRealtimeCaptures(generation).then(succeeded => {
		if (generation !== realtimeCaptureDirtyGeneration) return;
		realtimeCaptureDirty = !succeeded;
		if (succeeded) {
			realtimeCaptureResyncFailureCount = 0;
		} else {
			realtimeCaptureResyncFailureCount++;
			scheduleRealtimeCaptureResyncRetry(connection);
		}
	}).finally(() => {
		realtimeCaptureResyncInFlight = false;
		if (generation !== realtimeCaptureDirtyGeneration && realtimeCaptureDirty) {
			runRealtimeCaptureResync(connection);
		}
	});
}

function ensureRealtimeResync(connection: Misskey.IStream): void {
	if (realtimeResyncConnection === connection) return;
	if (connection.state === 'reconnecting') {
		realtimeCaptureDirty = true;
		realtimeCaptureDirtyGeneration++;
	}
	realtimeResyncConnection = connection;
	connection.on('_disconnected_', () => {
		realtimeCaptureDirty = true;
		realtimeCaptureDirtyGeneration++;
	});
	connection.on('_connected_', () => {
		for (const noteId of realtimeCaptureQueue.keys()) {
			connection.send('sr', { id: noteId });
		}
		runRealtimeCaptureResync(connection);
	});
}

const CAPTURE_MAX = 30;
const MIN_POLLING_INTERVAL = 1000 * 10;
const POLLING_INTERVAL =
	prefer.s.pollingInterval === 1 ? MIN_POLLING_INTERVAL * 1.5 * 1.5 :
	prefer.s.pollingInterval === 2 ? MIN_POLLING_INTERVAL * 1.5 :
	prefer.s.pollingInterval === 3 ? MIN_POLLING_INTERVAL :
	MIN_POLLING_INTERVAL;

// documentが非表示の間はポーリングを停止する
createVisibilityAwareInterval(() => {
	const ids = [...pollingQueue.entries()]
		.filter(([k, v]) => Date.now() - v.lastAddedAt < 1000 * 60 * 5) // 追加されてから一定時間経過したものは省く
		.map(([k, v]) => k)
		.sort((a, b) => (a > b ? -1 : 1)) // 新しいものを優先するためにIDで降順ソート
		.slice(0, CAPTURE_MAX);

	if (ids.length === 0) return;

	fetchNoteDiffs(ids);
}, POLLING_INTERVAL);

function subscribeFetchedDiff(noteId: string, $note: ReactiveNoteData, afterApply?: () => void): void {
	function onFetched(data: NoteDiff): void {
		$note.reactions = { ...data.reactions };
		$note.reactionCount = Object.values(data.reactions).reduce((a, b) => a + b, 0);
		$note.reactionEmojis = { ...data.reactionEmojis };
		if (data.pollChoices) $note.pollChoices = data.pollChoices.map(choice => ({ ...choice }));
		afterApply?.();
	}

	fetchEvent.on(noteId, onFetched);
	onUnmounted(() => {
		fetchEvent.off(noteId, onFetched);
	});
}

function pollingSubscribe(props: {
	note: Pick<Misskey.entities.Note, 'id' | 'createdAt'>;
	$note: ReactiveNoteData;
	afterApplyFetchedDiff?: () => void;
}) {
	const { note, $note } = props;

	pollingEnqueue(note);
	subscribeFetchedDiff(note.id, $note, props.afterApplyFetchedDiff);

	onUnmounted(() => {
		pollingDequeue(note);
	});
}

function realtimeSubscribe(props: {
	note: Pick<Misskey.entities.Note, 'id' | 'createdAt' | 'userId' | 'visibility' | 'poll'>;
	$note: ReactiveNoteData;
	isDeletedRef?: { value: boolean };
	afterApplyFetchedDiff?: () => void;
}): void {
	const note = props.note;
	const connection = useStream();
	ensureRealtimeResync(connection);
	const realtimeReferenceCount = realtimeCaptureEnqueue(note);
	subscribeFetchedDiff(note.id, props.$note, props.afterApplyFetchedDiff);

	function onStreamNoteUpdated(noteData: NoteUpdatedEvent): void {
		const { type, id, body } = noteData;

		if (id !== note.id) return;
		if (type === 'reacted' || type === 'unreacted' || type === 'pollVoted') {
			bumpRealtimeNoteUpdateRevision(id);
		}

		switch (type) {
			case 'reacted': {
				noteEvents.emit(`reacted:${id}`, {
					userId: body.userId,
					reaction: body.reaction,
					emoji: body.emoji,
				});
				break;
			}

			case 'unreacted': {
				noteEvents.emit(`unreacted:${id}`, {
					userId: body.userId,
					reaction: body.reaction,
				});
				break;
			}

			case 'pollVoted': {
				noteEvents.emit(`pollVoted:${id}`, {
					userId: body.userId,
					choice: body.choice,
				});
				break;
			}

			case 'deleted': {
				globalEvents.emit('noteDeleted', id);
				break;
			}

			case 'madePrivate': {
				if ($i?.id === note.userId) {
					(note as any).visibility = 'specified';
				} else if (props.isDeletedRef) {
					props.isDeletedRef.value = true;
				}
				break;
			}
		}
	}

	function capture(): void {
		connection.send('sr', { id: note.id });
	}

	function decapture(): void {
		connection.send('un', { id: note.id });
	}

	addRealtimeNoteUpdatedHandler(connection, note.id, onStreamNoteUpdated);
	if (realtimeReferenceCount === 1) capture();

	onUnmounted(() => {
		removeRealtimeNoteUpdatedHandler(connection, note.id, onStreamNoteUpdated);
		if (realtimeCaptureDequeue(note) === 0) decapture();
	});
}

export type ReactiveNoteData = {
	reactions: Misskey.entities.Note['reactions'];
	reactionCount: Misskey.entities.Note['reactionCount'];
	reactionEmojis: Misskey.entities.Note['reactionEmojis'];
	myReaction: Misskey.entities.Note['myReaction'];
	myReactions: NonNullable<Misskey.entities.Note['myReactions']>;
	pollChoices: NonNullable<Misskey.entities.Note['poll']>['choices'];
};

export function useNoteCapture(props: {
	note: Misskey.entities.Note;
	parentNote: Misskey.entities.Note | null;
	mock?: boolean;
	isDeletedRef?: { value: boolean };
}): {
	$note: Reactive<ReactiveNoteData>;
	subscribe: () => void;
} {
	const { note, parentNote, mock } = props;

	const $note = reactive<ReactiveNoteData>({
		reactions: Object.entries(note.reactions).reduce((acc, [name, count]) => {
			// Normalize reactions
			const normalizedName = name.replace(/^:(\w+):$/, ':$1@.:');
			if (acc[normalizedName] == null) {
				acc[normalizedName] = count;
			} else {
				acc[normalizedName] += count;
			}
			return acc;
		}, {} as Misskey.entities.Note['reactions']),
		reactionCount: note.reactionCount,
		reactionEmojis: note.reactionEmojis,
		myReaction: note.myReaction,
		myReactions: note.myReactions ?? (note.myReaction ? [note.myReaction] : []),
		pollChoices: note.poll?.choices ?? [],
	});

	noteEvents.on(`reacted:${note.id}`, onReacted);
	noteEvents.on(`unreacted:${note.id}`, onUnreacted);
	noteEvents.on(`pollVoted:${note.id}`, onPollVoted);

	// 操作がダブっていないかどうかを簡易的に記録するためのMap
	const reactionUserMap = new Map<Misskey.entities.User['id'], Map<string, boolean>>();
	let latestPollVotedKey: string | null = null;

	function onReacted(ctx: { userId: Misskey.entities.User['id']; reaction: string; emoji?: { name: string; url: string; } | null; }): void {
		let normalizedName = ctx.reaction.replace(/^:(\w+):$/, ':$1@.:');
		normalizedName = normalizedName.match('\u200d') ? normalizedName : normalizedName.replace(/\ufe0f/g, '');
		let userReactions = reactionUserMap.get(ctx.userId);
		if (userReactions == null) {
			userReactions = new Map();
			reactionUserMap.set(ctx.userId, userReactions);
		}
		if (userReactions.get(normalizedName) === true) return;
		userReactions.set(normalizedName, true);

		if (ctx.emoji && !(ctx.emoji.name in $note.reactionEmojis)) {
			$note.reactionEmojis[ctx.emoji.name] = ctx.emoji.url;
		}

		const currentCount = $note.reactions[normalizedName] || 0;

		$note.reactions[normalizedName] = currentCount + 1;
		$note.reactionCount += 1;

		if ($i && (ctx.userId === $i.id)) {
			if (!$note.myReactions.includes(normalizedName)) {
				$note.myReactions.push(normalizedName);
			}
			$note.myReaction = normalizedName;
		}
	}

	function onUnreacted(ctx: { userId: Misskey.entities.User['id']; reaction: string; emoji?: { name: string; url: string; } | null; }): void {
		let normalizedName = ctx.reaction.replace(/^:(\w+):$/, ':$1@.:');
		normalizedName = normalizedName.match('\u200d') ? normalizedName : normalizedName.replace(/\ufe0f/g, '');

		// 確実に一度リアクションされて取り消されている場合のみ処理をとめる（APIで初回読み込み→Streamでアップデート等の場合、reactionUserMapに情報がないため）
		let userReactions = reactionUserMap.get(ctx.userId);
		if (userReactions == null) {
			userReactions = new Map();
			reactionUserMap.set(ctx.userId, userReactions);
		}
		if (userReactions.get(normalizedName) === false) return;
		userReactions.set(normalizedName, false);

		const currentCount = $note.reactions[normalizedName] || 0;

		$note.reactions[normalizedName] = Math.max(0, currentCount - 1);
		$note.reactionCount = Math.max(0, $note.reactionCount - 1);
		if ($note.reactions[normalizedName] === 0) delete $note.reactions[normalizedName];

		if ($i && (ctx.userId === $i.id)) {
			$note.myReactions = $note.myReactions.filter(reaction => reaction !== normalizedName);
			$note.myReaction = $note.myReactions.at(-1) ?? null;
		}
	}

	function onPollVoted(ctx: { userId: Misskey.entities.User['id']; choice: number; }): void {
		const newPollVotedKey = `${ctx.userId}:${ctx.choice}`;
		if (newPollVotedKey === latestPollVotedKey) return;
		latestPollVotedKey = newPollVotedKey;

		const choices = [...$note.pollChoices];
		choices[ctx.choice] = {
			...choices[ctx.choice],
			votes: choices[ctx.choice].votes + 1,
			...($i && (ctx.userId === $i.id) ? {
				isVoted: true,
			} : {}),
		};

		$note.pollChoices = choices;
	}

	function subscribe() {
		if (mock) {
			// モックモードでは購読しない
			return;
		}

		const afterApplyFetchedDiff = () => {
			reactionUserMap.clear();
			latestPollVotedKey = null;
		};

		if ($i && store.s.realtimeMode) {
			realtimeSubscribe({
				note,
				$note,
				isDeletedRef: props.isDeletedRef,
				afterApplyFetchedDiff,
			});
		} else {
			pollingSubscribe({
				note,
				$note,
				afterApplyFetchedDiff,
			});
		}
	}

	onUnmounted(() => {
		noteEvents.off(`reacted:${note.id}`, onReacted);
		noteEvents.off(`unreacted:${note.id}`, onUnreacted);
		noteEvents.off(`pollVoted:${note.id}`, onPollVoted);
	});

	// 投稿からある程度経過している(=タイムラインを遡って表示した)ノートは、イベントが発生する可能性が低いためそもそも購読しない
	// ただし「リノートされたばかりの過去のノート」(= parentNoteが存在し、かつparentNoteの投稿日時が最近)はイベント発生が考えられるため購読する
	// TODO: デバイスとサーバーの時計がズレていると不具合の元になるため、ズレを検知して警告を表示するなどのケアが必要かもしれない
	if (parentNote == null) {
		if ((Date.now() - new Date(note.createdAt).getTime()) > 1000 * 60 * 5) { // 5min
			// リノートで表示されているノートでもないし、投稿からある程度経過しているので自動で購読しない
			return {
				$note,
				subscribe: () => {
					subscribe();
				},
			};
		}
	} else {
		if ((Date.now() - new Date(parentNote.createdAt).getTime()) > 1000 * 60 * 5) { // 5min
			// リノートで表示されているノートだが、リノートされてからある程度経過しているので自動で購読しない
			return {
				$note,
				subscribe: () => {
					subscribe();
				},
			};
		}
	}

	subscribe();

	return {
		$note,
		subscribe: () => {
			// すでに購読しているので何もしない
		},
	};
}
