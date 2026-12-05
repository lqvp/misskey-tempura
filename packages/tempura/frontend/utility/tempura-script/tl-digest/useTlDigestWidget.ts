/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, inject, onBeforeUnmount, watch } from 'vue';
import type { TlDigestPendingCount, TlDigestWindow } from '@tempura/frontend/utility/tempura-script/tl-digest/types.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import {
	dismissTlDigestPending,
	getActivePendingWindow,
	pendingSinceRef,
	pendingUntilRef,
} from '@tempura/frontend/utility/tempura-script/tl-digest/activity.js';
import { claimTlDigestAutoGenerate } from '@tempura/frontend/utility/tempura-script/tl-digest/auto-generate.js';
import {
	createTlDigestController,
	TL_DIGEST_CONTROLLER_KEY,
	TL_DIGEST_CONTROLLER_STORE_KEY,
} from '@tempura/frontend/utility/tempura-script/tl-digest/controller.js';

export interface TlDigestWidgetSettings {
	absenceThreshold: string;
	maxNotes: string;
	includeRenotes: boolean;
	autoGenerate: boolean;
}

export interface UseTlDigestWidgetOptions {
	widgetId: string | null;
	isPreview: boolean;
	widgetProps: TlDigestWidgetSettings;
}

/**
 * TL ダイジェストウィジェットの状態遷移と外部依存の調停。
 * SFC 側は返された状態とイベントハンドラを表示へ結び付けるだけにする。
 */
export function useTlDigestWidget(options: UseTlDigestWidgetOptions) {
	const { widgetId, isPreview, widgetProps } = options;

	// 生成結果・件数・エラーはウィジェットごとに持つ (複数設置しても干渉しない)。
	// Storybook などから状態を差し込む場合だけ inject を使う
	const injectedController = inject(TL_DIGEST_CONTROLLER_KEY, null);
	// ネストウィジェット内では切り替えでアンマウントされても結果を保てるよう、親が持つストアの状態を使う
	const controllerStore = isPreview || widgetId == null ? null : inject(TL_DIGEST_CONTROLLER_STORE_KEY, null);
	const ownsController = injectedController == null && controllerStore == null;
	const storeController = controllerStore != null && widgetId != null ? controllerStore.get(widgetId) : null;
	const controller = injectedController ?? storeController ?? createTlDigestController(isPreview ? {
		generate: () => Promise.reject(new Error(i18n.ts._llm._error.cancel)),
		dismissPending: () => {},
	} : {});
	const {
		result: latestDigestResult,
		generating: digestGenerating,
		error: digestError,
		pendingCount,
	} = controller;

	// 送信前の自動生成の確保 (自動生成は同じ不在期間につき 1 回だけなので、
	// 送信前に中断した場合は確保を解放して、開き直したときに再度自動生成できるようにする)。
	//
	// 状態の遷移は必ず次のどちらかで終える:
	//   - 送信済み (onSending が呼ばれた): この期間は消費済みなので解放しない
	//   - 送信前に終了 (キャンセル / エラー / 0 件など): 解放して次の機会に再試行できるようにする
	// onSending は controller.run 側で「設定の再確認を通過し、実際に送信した」時だけ呼ばれる。
	let releaseUnsentAutoGenerate: (() => void) | null = null;

	/** 未送信の確保を解放する (送信済みなら null になっているので何もしない) */
	function releaseUnsentAutoGenerateClaim(): void {
		const release = releaseUnsentAutoGenerate;
		releaseUnsentAutoGenerate = null;
		release?.();
	}

	let disposed = false;
	onBeforeUnmount(() => {
		disposed = true;
		// 自分で controller を持つ場合はこの直後に dispose して生成を中断するため、
		// 未送信の確保を解放して開き直し後の再試行を可能にする。
		// ネストウィジェットのストアや注入された controller ではアンマウント後も生成が続くことがある。
		// その場合にここで解放すると、進行中の送信と別ウィジェットの自動生成が重複しうるため、
		// run の finally に任せる (送信済みなら onSending で null になっているので解放されない)。
		if (ownsController) releaseUnsentAutoGenerateClaim();
		if (ownsController) controller.dispose();
	});

	const thresholdMinutes = computed(() => Number(widgetProps.absenceThreshold) || 60);
	const maxNotesCount = computed(() => Number(widgetProps.maxNotes) || 100);

	const activePending = computed(() => {
		if (controller.pendingWindow != null) {
			return controller.pendingWindow.value;
		}
		void pendingSinceRef.value;
		void pendingUntilRef.value;
		return getActivePendingWindow(thresholdMinutes.value);
	});

	/** pending 行の表示モード (表示しない場合は null) */
	const pendingView = computed<'counting' | 'error' | 'ready' | null>(() => {
		if (activePending.value == null) return null;
		const state = pendingCount.value;
		if (state.status === 'counting') return 'counting';
		if (state.status === 'error') return 'error';
		// 走査上限で打ち切った 0 件は「全期間 0 件」と区別して表示する
		if (state.status === 'ready' && (state.count > 0 || state.truncated)) return 'ready';
		return null;
	});

	// ヘッダーのドットは「操作できるお知らせ」があるときだけ出す
	const showPendingState = computed(() => pendingView.value === 'ready' || pendingView.value === 'error');

	function formatDuration(ms: number): string {
		const totalMinutes = Math.max(1, Math.round(ms / 60_000));
		const hours = Math.floor(totalMinutes / 60);
		const minutes = totalMinutes % 60;
		if (hours > 0 && minutes > 0) {
			return i18n.tsx._tlDigest.durationHoursMinutes({ hours, minutes });
		}
		if (hours > 0) {
			return i18n.tsx._tlDigest.durationHours({ hours });
		}
		return i18n.tsx._tlDigest.durationMinutes({ minutes: totalMinutes });
	}

	function formatTime(timestamp: number): string {
		const d = new Date(timestamp);
		const h = String(d.getHours()).padStart(2, '0');
		const m = String(d.getMinutes()).padStart(2, '0');
		return `${h}:${m}`;
	}

	const pendingSummaryText = computed(() => {
		const win = activePending.value;
		if (win == null) return '';
		const duration = formatDuration(win.until - win.since);
		const state = pendingCount.value;
		if (state.status === 'counting') return i18n.tsx._tlDigest.pendingCounting({ duration });
		if (state.status === 'error') return i18n.tsx._tlDigest.pendingCountFailed({ duration });
		if (state.status === 'ready' && state.truncated) {
			return state.count === 0
				? i18n.tsx._tlDigest.pendingSummaryTruncatedZero({ duration })
				: i18n.tsx._tlDigest.pendingSummaryTruncated({ duration, count: state.count });
		}
		const count = state.status === 'ready' ? state.count : 0;
		return i18n.tsx._tlDigest.pendingSummary({ duration, count });
	});

	const liveMessage = computed(() => {
		if (digestGenerating.value) return i18n.ts._tlDigest.generating;
		if (digestError.value != null) return '';
		if (latestDigestResult.value != null) {
			if (latestDigestResult.value.noteCount === 0) {
				return latestDigestResult.value.scanTruncated
					? i18n.ts._tlDigest.noNotesInScannedRange
					: i18n.ts._tlDigest.noNotesToSummarize;
			}
			return (latestDigestResult.value.scanTruncated ? i18n.tsx._tlDigest.resultFooterTruncated : i18n.tsx._tlDigest.resultFooter)({
				count: latestDigestResult.value.noteCount,
				time: formatTime(latestDigestResult.value.generatedAt),
			});
		}
		if (pendingView.value === 'ready' || pendingView.value === 'error') return pendingSummaryText.value;
		return '';
	});

	function isSameWindow(a: TlDigestWindow | null, b: TlDigestWindow): boolean {
		return a != null && a.since === b.since && a.until === b.until;
	}

	/**
	 * 生成をキャンセルする。
	 * キャンセルしてもウィジェットがアンマウントされるとは限らない (ドロワーを開いたまま、
	 * 状態を保持するコントローラストア経由で動かしている場合など) ので、
	 * 送信前の自動生成の確保はここで明示的に解放する。
	 * 送信済みなら onSending で null になっているため、消費した期間が復活することはない。
	 */
	function onCancel(): void {
		releaseUnsentAutoGenerateClaim();
		controller.cancel();
	}

	function maybeAutoGenerate(win: TlDigestWindow, includeRenotes: boolean, state: TlDigestPendingCount): void {
		// 件数確認の await 中に条件が変わっていたら、古い条件では送信しない
		if (isPreview || disposed || !isSameWindow(activePending.value, win)) return;
		if (widgetProps.includeRenotes !== includeRenotes || !widgetProps.autoGenerate) return;
		if (state.status !== 'ready' || state.count === 0) return;
		if (digestGenerating.value || latestDigestResult.value != null) return;
		// 自動生成は同じ不在期間につき 1 回だけ (複数設置時や失敗後の設定変更で再送しない)
		const claim = claimTlDigestAutoGenerate($i?.id ?? null, win);
		if (claim == null) return;
		releaseUnsentAutoGenerate = claim.release;
		void controller.run({
			since: win.since,
			until: win.until,
			maxNotes: maxNotesCount.value,
			includeRenotes,
			onSending: () => {
				// 実際に送信した時点でこの期間は消費済みにする (reload 後も再送しない)
				claim.markSent();
				releaseUnsentAutoGenerate = null;
			},
		}).finally(() => {
			// run はキャンセル・エラー・0 件でも resolve する。送信前に終わった場合は確保を解放し、
			// ドロワーを開き直したときや設定を直した後に再試行できるようにする。
			// 送信済みなら onSending で null になっているので解放されない
			if (releaseUnsentAutoGenerate === claim.release) releaseUnsentAutoGenerateClaim();
		});
	}

	async function refreshPending(): Promise<void> {
		const win = activePending.value;
		const includeRenotes = widgetProps.includeRenotes;
		if (win == null || !$i) {
			controller.resetPendingCount();
			return;
		}
		const state = await controller.refreshPendingCount(win, includeRenotes);
		if (state == null) return; // より新しい確認に置き換えられた
		maybeAutoGenerate(win, includeRenotes, state);
	}

	// followers が有効な場合、LLM の送信先設定変更でも対象件数を再計算する
	const followersDestinationTrigger = computed(() => {
		if (!prefer.r.tlDigestVisibilities.value.includes('followers')) return '';
		return `${prefer.r.useGeminiLLMAPI.value}:${prefer.r.openaiBaseUrl.value ?? ''}:${prefer.r.openaiToken.value?.trim() ? '1' : '0'}`;
	});

	// 対象件数に影響する設定 (公開範囲・CW・followers 同意/送信先・ユーザーフィルタ) が変わったときも数え直す
	watch(
		[
			activePending,
			() => widgetProps.includeRenotes,
			prefer.r.tlDigestVisibilities,
			prefer.r.tlDigestCwMode,
			prefer.r.tlDigestFollowersConsent,
			// フィルタを緩めると 0 件だった期間にノートが現れるため、変更時は必ず数え直す
			// (件数確認のキャッシュキーは controller.ts の resolveFilter がフィルタを含むので古い結果は再利用されない)
			prefer.r.tlDigestUserFilterMode,
			prefer.r.tlDigestUserFilterUserIds,
			followersDestinationTrigger,
		],
		() => {
			void refreshPending();
		},
		{ immediate: true },
	);

	// 既に件数確認済みの pending がある状態で自動生成を ON にしたときも発火させる
	watch(
		() => widgetProps.autoGenerate,
		(enabled) => {
			if (!enabled || activePending.value == null) return;
			maybeAutoGenerate(activePending.value, widgetProps.includeRenotes, pendingCount.value);
		},
	);

	// 前回の結果を閉じた時点で新しい期間の件数確認が完了していれば自動生成を再評価する
	watch(
		latestDigestResult,
		(next, prev) => {
			if (next != null || prev == null || activePending.value == null) return;
			maybeAutoGenerate(activePending.value, widgetProps.includeRenotes, pendingCount.value);
		},
	);

	function onSummarizePending(): void {
		const win = activePending.value;
		if (win == null) return;
		void controller.run({
			since: win.since,
			until: win.until,
			maxNotes: maxNotesCount.value,
			includeRenotes: widgetProps.includeRenotes,
		});
	}

	function onDismissPending(): void {
		if (isPreview) return;
		dismissTlDigestPending($i?.id ?? null, activePending.value);
	}

	function onSummarizeRecent(): void {
		void controller.runRecent(maxNotesCount.value, widgetProps.includeRenotes);
	}

	function onRetry(): void {
		// 期間だけ引き継ぎ、件数・RN は現在のウィジェット設定を使う
		void controller.retry(maxNotesCount.value, widgetProps.includeRenotes);
	}

	return {
		controller,
		latestDigestResult,
		digestGenerating,
		digestError,
		pendingCount,
		activePending,
		pendingView,
		showPendingState,
		pendingSummaryText,
		liveMessage,
		formatTime,
		refreshPending,
		onSummarizePending,
		onDismissPending,
		onSummarizeRecent,
		onRetry,
		onCancel,
	};
}
