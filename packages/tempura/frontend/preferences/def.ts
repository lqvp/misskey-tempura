/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PreferencesDefinition } from '@/preferences/manager.js';
import type { CustomTimeline } from '@/timelines.js';

export const TEMPURA_PREF_DEF = {
	customTimelines: {
		accountDependent: true,
		default: [] as CustomTimeline[],
	},
	postFormActions: {
		default: [
			'attachFileUpload',
			'attachFileFromDrive',
			'poll',
			'scheduledNoteDelete',
			'useCw',
			'mention',
			'hashtags',
			'plugins',
			'addMfmFunction',
			'postReview',
		],
	},
	noteFooterActions: {
		default: [
			'reply',
			'renote',
			'like',
			'reaction',
			'menu',
		],
	},
	defaultScheduledNoteDelete: {
		default: false,
	},
	defaultScheduledNoteDeleteTime: {
		default: 86400000,
	},
	selectReaction: {
		default: '🩷' as string,
	},
	showLikeButton: {
		default: true,
	},
	hideReactionUsers: {
		default: false,
	},
	hideReactionCount: {
		default: 'none' as 'none' | 'self' | 'others' | 'all',
	},
	customFont: {
		default: null as null | string,
	},
	disableNoteNyaize: {
		default: false,
	},
	hideLocalTimeLine: {
		default: false,
	},
	hideSocialTimeLine: {
		default: false,
	},
	hideGlobalTimeLine: {
		default: false,
	},
	hideLists: {
		default: false,
	},
	hideAntennas: {
		default: false,
	},
	hideChannel: {
		default: false,
	},
	nicknameEnabled: {
		default: true,
	},
	nicknameMap: {
		default: {} as Record<string, string>,
	},
	directRenote: {
		default: false,
	},
	reactionChecksMuting: {
		default: true,
	},
	anonymizeMutedUsers: {
		default: true,
	},
	enableReactionConfirm: {
		default: false,
	},
	enableLikeConfirm: {
		default: false,
	},
	showInstanceTickerSoftwareName: {
		default: false,
	},
	showInstanceTickerVersion: {
		default: false,
	},
	useTextAreaAutoSize: {
		default: false,
	},
	useGeminiLLMAPI: {
		default: false,
	},
	useGeminiWithMedia: {
		default: true,
	},
	geminiSystemPrompt: {
		default: 'リスト記法は対応しておらず、パーサーが壊れるため使用禁止です。列挙する場合は「・」を使ってください。' as string | null,
	},
	geminiPromptNote: {
		default: 'あなたはSNS投稿の要約アシスタントです。投稿の要点を3文以内でまとめてください。専門用語や固有名詞はそのまま使います。前置きや説明を出力せず、要約本文のみを出力してください。' as string | null,
	},
	geminiPromptProfile: {
		default: 'プロフィール情報と投稿からこのユーザーの特徴を簡潔に教えて。' as string | null,
	},
	geminiNoteLongText: {
		default: '以下の文章を長文にしてください。' as string | null,
	},
	geminiNoteShortText: {
		default: '以下の文章を短文にしてください。' as string | null,
	},
	geminiNoteSimpleText: {
		default: '以下の文章を簡潔にしてください。' as string | null,
	},
	geminiNoteCasualText: {
		default: '以下の文章をカジュアルにしてください。' as string | null,
	},
	geminiNoteProfessionalText: {
		default: '以下の文章を専門的にしてください。' as string | null,
	},
	geminiNoteCatText: {
		default: '以下の文章を猫っぽくしてください。' as string | null,
	},
	geminiNoteCustomText: {
		default: null as string | null,
	},
	openaiToken: {
		default: null as string | null,
	},
	openaiBaseUrl: {
		default: 'https://api.openai.com/v1' as string | null,
	},
	openaiModel: {
		default: null as string | null,
	},
	openaiForceImageInput: {
		default: false,
	},
	openaiTemperature: {
		default: null as number | null,
	},
	openaiTopP: {
		default: null as number | null,
	},
	openaiMaxTokens: {
		default: null as number | null,
	},
	openaiPresencePenalty: {
		default: null as number | null,
	},
	openaiFrequencyPenalty: {
		default: null as number | null,
	},
	openaiSeed: {
		default: null as number | null,
	},
	openaiReasoningEffort: {
		default: null as string | null,
	},
	openaiExtraParams: {
		default: null as string | null,
	},
	tlDigestVisibilities: {
		default: ['public', 'home'] as ('public' | 'home' | 'public_non_ltl' | 'followers')[],
		// フォロワー限定の送信可否はアカウントごとに判断させる
		accountDependent: true,
	},
	tlDigestFollowersConsent: {
		default: null as string | null,
		accountDependent: true,
	},
	tlDigestCwMode: {
		default: 'cwOnly' as 'cwOnly' | 'exclude' | 'include',
	},
	tlDigestPrompt: {
		default: null as string | null,
	},
	tlDigestUserFilterMode: {
		default: 'off' as 'off' | 'block' | 'allow',
		// モードが共有されると、別アカウントでの block<->allow の切替が
		// このアカウントのユーザー一覧の意味を反転させてしまうためアカウントごとに持つ
		accountDependent: true,
	},
	tlDigestUserFilterUserIds: {
		default: [] as string[],
		// 対象にしたい相手はアカウントごとに異なる
		accountDependent: true,
	},
	enableEarthquakeWarning: {
		default: false,
	},
	earthquakeWarningIntensity: {
		default: '3', // Default threshold is intensity 3
	},
	enableEarthquakeWarningTts: {
		default: false,
	},
	earthquakeWarningTtsVoice: {
		default: null as string | null,
	},
	earthquakeWarningToastDuration: {
		default: 10000, // 10秒
	},
	earthquakeWarningTtsRate: {
		default: 1.0, // 標準速度
	},
	earthquakeWarningNotificationStyle: {
		default: 'standard', // 'detailed', 'standard', 'simple'
	},
	earthquakeWarningRegionFilter: {
		default: [] as string[], // 通知する地域のリスト（空の場合はすべての地域）
	},
	enableEarthquakeWarningRegionFilter: {
		default: false,
	},
	earthquakeWarningThrottleTime: {
		default: 60, // 秒
	},
	earthquakeWarningIgnoreTraining: {
		default: true,
	},
	earthquakeWarningConnectionNotify: {
		default: true,
	},
	earthquakeWarningLogLevel: {
		default: 'basic', // 'none', 'basic', 'detailed'
	},
	earthquakeWarningReportNumber: {
		default: null as number | null, // 通知する第n報（nullなら無効）
	},
	earthquakeWarningFinalOnly: {
		default: false, // 最終報のみ通知
	},
	earthquakeWarningReportFilterMode: {
		default: 'any' as 'any' | 'nth' | 'final' | 'both', // フィルタモード
	},
	enableTsunamiWarning: {
		default: true,
	},
	enableTsunamiForecastNotification: {
		default: false,
	},
	enableEarthquakeInfoNotification: {
		default: false,
	},
	enableSpecialEqNotification: {
		default: true,
	},
	useNoteVisibilityColoring: {
		default: false,
	},
	noteVisibilityColorPublicNonLtl: {
		default: '#86B300',
	},
	noteVisibilityColorHome: {
		default: '#FFB900',
	},
	noteVisibilityColorFollowers: {
		default: '#0078D7',
	},
	noteVisibilityColorSpecified: {
		default: '#111111',
	},
	noteVisibilityColorLocalOnly: {
		default: '#B93E43',
	},
	defaultFxTwitterEmbedProvider: {
		default: 'fxtwitter.com' as string | null,
	},
	widgetDrawerDirection: {
		default: 'left' as 'left' | 'right',
	},
	chooseFileFrom: {
		default: 'new' as 'new' | 'old',
	},
	enableViewedRenotes: {
		default: false,
	},
	serverRecommendedPreferencesDismissedHash: {
		serverDependent: true,
		default: null as string | null,
	},
	viewedRenotes: {
		default: [] as string[],
	},
	mediaProxy: {
		// 到達性がブラウザ・ネットワークに依存するため、アカウント別にはせずこのブラウザ共通で保存する
		default: null as string | null,
	},
} satisfies PreferencesDefinition;
