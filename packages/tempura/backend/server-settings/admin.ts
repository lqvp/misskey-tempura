/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiMeta } from '@/models/Meta.js';
import { ApiError } from '@/server/api/error.js';
import { parseOpenAiCompatibleLlmExtraParamsJson } from '../core/OpenAiCompatibleLlmService.js';
import {
	anonymousAccessFlagParamSchemas,
	anonymousAccessFlagResponseSchemas,
	applyAnonymousAccessFlagUpdates,
	extractAnonymousAccessFlagValues,
} from '../misc/anonymous-access-settings.js';
import { normalizeSignupPassphrase } from '../misc/normalize-signup-passphrase.js';

type ApiErrorPayload = {
	message: string;
	code: string;
	id: string;
	kind?: 'client' | 'server' | 'permission';
	httpStatusCode?: number;
};

type TempuraServerSettingsUpdateErrors = {
	followedUserDuplicated: ApiErrorPayload;
	invalidLoginRiskThresholds: ApiErrorPayload;
	invalidServerOpenAIExtraParams: ApiErrorPayload;
};

type OpenLlmModerationVisibility = 'public' | 'public_non_ltl' | 'home' | 'followers' | 'specified';

export const tempuraAdminMetaResponseSchemas = {
	// tempura: フォーク独自の設定
	approvalRequiredForSignup: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	defaultRequireSigninToViewContents: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	youBlockedImageUrl: {
		type: 'string',
		optional: false, nullable: true,
	},
	enableLongIconUrl: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	longIconUrl: {
		type: 'string',
		optional: false, nullable: true,
	},
	emailWhitelist: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	openLlmModerationEnabled: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	openLlmModerationApiConfigured: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	openLlmModerationIncludeRemote: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	openLlmModerationVisibilities: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'string',
			optional: false, nullable: false,
		},
	},
	openLlmModerationApiUrl: {
		type: 'string',
		optional: false, nullable: true,
	},
	openLlmModerationModel: {
		type: 'string',
		optional: false, nullable: true,
	},
	objectStoragePrefixForRemote: {
		type: 'string',
		optional: false, nullable: true,
	},
	objectStorageCacheDays: {
		type: 'number',
		optional: false, nullable: true,
	},
	enableLoginRiskDetection: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	loginRiskNotifyThreshold: {
		type: 'number',
		optional: false, nullable: false,
	},
	loginRiskStepUpThreshold: {
		type: 'number',
		optional: false, nullable: false,
	},
	loginRiskFlagUnverifiedUsers: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	loginRiskShowDetailsToUser: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	backgroundImageUrls: {
		type: 'array',
		optional: false, nullable: true,
	},
	customSplashText: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'string',
		},
	},
	offlinePageConfig: {
		type: 'string',
		optional: false, nullable: true,
	},
	blockMentionsFromUnfamiliarRemoteUsers: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	validateMinimumUsernameLength: {
		type: 'number',
		optional: false, nullable: false,
	},
	useHanaEntrance: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	hanaThemeColor: {
		type: 'string',
		optional: false, nullable: false,
	},
	hanaThemeAltColor: {
		type: 'string',
		optional: false, nullable: false,
	},
	hanaThemeWeakOpacity: {
		type: 'number',
		optional: false, nullable: false,
	},
	hanaModeIcon: {
		type: 'string',
		optional: false, nullable: true,
	},
	hanaModeIconSize: {
		type: 'number',
		optional: false, nullable: false,
	},
	hanaModeIconRadius: {
		type: 'number',
		optional: false, nullable: false,
	},
	hanaModeBackground: {
		type: 'string',
		optional: false, nullable: true,
	},
	defaultFollowedUsers: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'string',
		},
	},
	forciblyFollowedUsers: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'string',
		},
	},
	deeplFreeMode: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	deeplFreeInstance: {
		type: 'string',
		optional: false, nullable: true,
	},
	enableCpuModel: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	customCpuModel: {
		type: 'string',
		optional: false, nullable: true,
	},
	enableCpuCore: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	customCpuCore: {
		type: 'number',
		optional: false, nullable: true,
	},
	enableMemTotal: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	customMemTotal: {
		type: 'number',
		optional: false, nullable: true,
	},
	enableFsTotal: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	customFsTotal: {
		type: 'number',
		optional: false, nullable: true,
	},
	secondsPerSignup: {
		type: 'number',
		optional: false, nullable: false,
	},
	fixedInviteCode: {
		type: 'string',
		optional: false, nullable: true,
	},
	fixedInviteCodeRoleIds: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'string',
			optional: false, nullable: false,
		},
	},
	signupPassphrase: {
		type: 'string',
		optional: false, nullable: true,
	},
	entranceShowTimeLine: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceShowFeatured: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceShowEmojis: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceSelectEmojis: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'string',
		},
	},
	entranceShowStats: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceShowFederation: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceShowDashboard: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceShowSignup: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceShowAnotherInstance: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceShowSignin: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	entranceMarginLeft: {
		type: 'number',
		optional: false, nullable: false,
	},
	entranceMarginRight: {
		type: 'number',
		optional: false, nullable: false,
	},
	entranceMarginTop: {
		type: 'number',
		optional: false, nullable: false,
	},
	entranceMarginBottom: {
		type: 'number',
		optional: false, nullable: false,
	},
	llmUsageRetentionMonths: {
		type: 'integer',
		optional: false, nullable: false,
	},
	llmUsageStartedAt: {
		type: 'string',
		format: 'date-time',
		optional: false, nullable: false,
	},
	serverOpenAIEnabled: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	serverOpenAIApiKey: {
		type: 'string',
		optional: false, nullable: true,
	},
	serverOpenAIBaseURL: {
		type: 'string',
		optional: false, nullable: true,
	},
	serverOpenAIModels: {
		type: 'string',
		optional: false, nullable: false,
	},
	serverOpenAITemperature: {
		type: 'number',
		optional: false, nullable: true,
	},
	serverOpenAIMaxTokens: {
		type: 'number',
		optional: false, nullable: true,
	},
	serverOpenAITopP: {
		type: 'number',
		optional: false, nullable: true,
	},
	serverOpenAIReasoningEffort: {
		type: 'string',
		optional: false, nullable: true,
	},
	serverOpenAIExtraParams: {
		type: 'string',
		optional: false, nullable: true,
	},
	customCursorUrl: {
		type: 'string',
		optional: false, nullable: true,
	},
	customCursorPointerUrl: {
		type: 'string',
		optional: false, nullable: true,
	},
	customCursorTextUrl: {
		type: 'string',
		optional: false, nullable: true,
	},
	customCursorProgressUrl: {
		type: 'string',
		optional: false, nullable: true,
	},
	customCursorWaitUrl: {
		type: 'string',
		optional: false, nullable: true,
	},
	enableContactForm: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	contactFormLimit: {
		type: 'number',
		optional: false, nullable: false,
	},
	contactFormRequireAuth: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	contactFormCategories: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				key: {
					type: 'string',
					optional: false, nullable: false,
				},
				text: {
					type: 'string',
					optional: false, nullable: false,
				},
				enabled: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				order: {
					type: 'number',
					optional: false, nullable: false,
				},
				isDefault: {
					type: 'boolean',
					optional: false, nullable: false,
				},
			},
		},
	},
	requireSignedApFetch: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	allowUnregisteredApSignerVerification: {
		type: 'boolean',
		optional: false, nullable: false,
	},
	proxyAccountFollowMode: {
		type: 'string',
		optional: false, nullable: false,
		enum: ['always', 'skipIfFollowed', 'disabled'],
	},
	...anonymousAccessFlagResponseSchemas,
} as const;

export const tempuraAdminMetaParamSchemas = {
	// tempura: フォーク独自の設定
	youBlockedImageUrl: { type: 'string', nullable: true },
	enableLongIconUrl: { type: 'boolean' },
	longIconUrl: { type: 'string', nullable: true },
	backgroundImageUrls: { type: 'array', nullable: true },
	approvalRequiredForSignup: { type: 'boolean' },
	defaultRequireSigninToViewContents: { type: 'boolean' },
	openLlmModerationEnabled: { type: 'boolean' },
	openLlmModerationApiKey: { type: 'string', nullable: true },
	openLlmModerationIncludeRemote: { type: 'boolean' },
	openLlmModerationVisibilities: {
		type: 'array',
		items: {
			type: 'string',
			enum: ['public', 'public_non_ltl', 'home', 'followers', 'specified'],
		},
	},
	openLlmModerationApiUrl: { type: 'string', nullable: true },
	openLlmModerationModel: { type: 'string', nullable: true },
	objectStoragePrefixForRemote: { type: 'string', nullable: true },
	objectStorageCacheDays: { type: 'integer', nullable: true },
	enableLoginRiskDetection: { type: 'boolean' },
	loginRiskNotifyThreshold: { type: 'integer', minimum: 1, maximum: 1000 },
	loginRiskStepUpThreshold: { type: 'integer', minimum: 1, maximum: 1000 },
	loginRiskFlagUnverifiedUsers: { type: 'boolean' },
	loginRiskShowDetailsToUser: { type: 'boolean' },
	emailWhitelist: { type: 'boolean' },
	blockMentionsFromUnfamiliarRemoteUsers: { type: 'boolean' },
	validateMinimumUsernameLength: { type: 'integer', minimum: 1, maximum: 20 },
	useHanaEntrance: { type: 'boolean' },
	hanaThemeColor: { type: 'string' },
	hanaThemeAltColor: { type: 'string' },
	hanaThemeWeakOpacity: { type: 'number' },
	hanaModeIcon: { type: 'string', nullable: true },
	hanaModeIconSize: { type: 'number' },
	hanaModeIconRadius: { type: 'number' },
	hanaModeBackground: { type: 'string', nullable: true },
	requireSignedApFetch: { type: 'boolean' },
	allowUnregisteredApSignerVerification: { type: 'boolean' },
	proxyAccountFollowMode: { type: 'string', enum: ['always', 'skipIfFollowed', 'disabled'] },
	...anonymousAccessFlagParamSchemas,
	customSplashText: { type: 'array', nullable: true, items: {
		type: 'string',
	} },
	offlinePageConfig: { type: 'string', nullable: true },
	defaultFollowedUsers: {
		type: 'array', nullable: true, items: {
			type: 'string',
			format: 'misskey:id',
		},
	},
	forciblyFollowedUsers: {
		type: 'array', nullable: true, items: {
			type: 'string',
			format: 'misskey:id',
		},
	},
	deeplFreeMode: { type: 'boolean' },
	deeplFreeInstance: { type: 'string', nullable: true },
	enableCpuModel: { type: 'boolean' },
	customCpuModel: { type: 'string', nullable: true },
	enableCpuCore: { type: 'boolean' },
	customCpuCore: { type: 'integer', nullable: true },
	enableMemTotal: { type: 'boolean' },
	customMemTotal: { type: 'integer', nullable: true },
	enableFsTotal: { type: 'boolean' },
	customFsTotal: { type: 'integer', nullable: true },
	secondsPerSignup: { type: 'integer' },
	fixedInviteCode: { type: 'string', nullable: true, maxLength: 128 },
	fixedInviteCodeRoleIds: {
		type: 'array',
		items: { type: 'string', format: 'misskey:id' },
		maxItems: 32,
	},
	signupPassphrase: { type: 'string', nullable: true, maxLength: 256 },
	entranceShowTimeLine: { type: 'boolean' },
	entranceShowFeatured: { type: 'boolean' },
	entranceShowEmojis: { type: 'boolean' },
	entranceSelectEmojis: { type: 'array', items: { type: 'string' } },
	entranceShowStats: { type: 'boolean' },
	entranceShowFederation: { type: 'boolean' },
	entranceShowDashboard: { type: 'boolean' },
	entranceShowSignup: { type: 'boolean' },
	entranceShowAnotherInstance: { type: 'boolean' },
	entranceShowSignin: { type: 'boolean' },
	entranceMarginLeft: { type: 'integer' },
	entranceMarginRight: { type: 'integer' },
	entranceMarginTop: { type: 'integer' },
	entranceMarginBottom: { type: 'integer' },
	llmUsageRetentionMonths: { type: 'integer', minimum: 0, maximum: 1200 },
	expectedLlmUsageRetentionMonths: { type: 'integer', minimum: 0, maximum: 1200 },
	expectedLlmUsageStartedAt: { type: 'string', maxLength: 64 },
	serverOpenAIEnabled: { type: 'boolean' },
	serverOpenAIApiKey: { type: 'string', nullable: true, maxLength: 1024 },
	serverOpenAIBaseURL: { type: 'string', nullable: true, maxLength: 512 },
	serverOpenAIModels: { type: 'string', nullable: false, maxLength: 512 },
	serverOpenAITemperature: { type: 'number', nullable: true },
	serverOpenAIMaxTokens: { type: 'integer', nullable: true, minimum: 1 },
	serverOpenAITopP: { type: 'number', nullable: true },
	serverOpenAIReasoningEffort: { type: 'string', nullable: true, maxLength: 64 },
	serverOpenAIExtraParams: { type: 'string', nullable: true, maxLength: 8192 },
	customCursorUrl: { type: 'string', nullable: true },
	customCursorPointerUrl: { type: 'string', nullable: true },
	customCursorTextUrl: { type: 'string', nullable: true },
	customCursorProgressUrl: { type: 'string', nullable: true },
	customCursorWaitUrl: { type: 'string', nullable: true },
	// Contact Form Settings
	enableContactForm: { type: 'boolean' },
	contactFormLimit: { type: 'integer', minimum: 1, maximum: 10 },
	contactFormRequireAuth: { type: 'boolean' },
	contactFormCategories: {
		type: 'array',
		items: {
			type: 'object',
			properties: {
				key: { type: 'string', maxLength: 64 },
				text: { type: 'string', maxLength: 256 },
				enabled: { type: 'boolean' },
				order: { type: 'integer', minimum: 1 },
				isDefault: { type: 'boolean' },
			},
			required: ['key', 'text', 'enabled', 'order', 'isDefault'],
		},
	},
} as const;

export function buildTempuraAdminMetaResponse(
	instance: MiMeta,
	openLlmModerationVisibilities: OpenLlmModerationVisibility[],
) {
	return {
	// tempura: フォーク独自の設定
	approvalRequiredForSignup: instance.approvalRequiredForSignup,
	defaultRequireSigninToViewContents: instance.defaultRequireSigninToViewContents,
	youBlockedImageUrl: instance.youBlockedImageUrl,
	enableLongIconUrl: instance.enableLongIconUrl,
	longIconUrl: instance.longIconUrl,
	backgroundImageUrls: instance.backgroundImageUrls,
	openLlmModerationEnabled: instance.openLlmModerationEnabled ?? false,
	openLlmModerationApiConfigured:
		instance.openLlmModerationApiKey != null,
	openLlmModerationIncludeRemote:
		instance.openLlmModerationIncludeRemote ?? false,
	openLlmModerationApiUrl: instance.openLlmModerationApiUrl,
	openLlmModerationModel: instance.openLlmModerationModel,
	objectStoragePrefixForRemote: instance.objectStoragePrefixForRemote,
	objectStorageCacheDays: instance.objectStorageCacheDays,
	enableLoginRiskDetection: instance.enableLoginRiskDetection,
	loginRiskNotifyThreshold: instance.loginRiskNotifyThreshold,
	loginRiskStepUpThreshold: instance.loginRiskStepUpThreshold,
	loginRiskFlagUnverifiedUsers: instance.loginRiskFlagUnverifiedUsers,
	loginRiskShowDetailsToUser: instance.loginRiskShowDetailsToUser,
	emailWhitelist: instance.emailWhitelist,
	requireSignedApFetch: instance.requireSignedApFetch,
	allowUnregisteredApSignerVerification:
		instance.allowUnregisteredApSignerVerification,
	proxyAccountFollowMode: instance.proxyAccountFollowMode,
	...extractAnonymousAccessFlagValues(instance),
	customSplashText: instance.customSplashText,
	offlinePageConfig: instance.offlinePageConfig,
	blockMentionsFromUnfamiliarRemoteUsers:
		instance.blockMentionsFromUnfamiliarRemoteUsers,
	validateMinimumUsernameLength: instance.validateMinimumUsernameLength,
	useHanaEntrance: instance.useHanaEntrance,
	hanaThemeColor: instance.hanaThemeColor,
	hanaThemeAltColor: instance.hanaThemeAltColor,
	hanaThemeWeakOpacity: instance.hanaThemeWeakOpacity,
	hanaModeIcon: instance.hanaModeIcon,
	hanaModeIconSize: instance.hanaModeIconSize,
	hanaModeIconRadius: instance.hanaModeIconRadius,
	hanaModeBackground: instance.hanaModeBackground,
	defaultFollowedUsers: instance.defaultFollowedUsers,
	forciblyFollowedUsers: instance.forciblyFollowedUsers,
	deeplFreeMode: instance.deeplFreeMode,
	deeplFreeInstance: instance.deeplFreeInstance,
	enableCpuModel: instance.enableCpuModel,
	customCpuModel: instance.customCpuModel,
	enableCpuCore: instance.enableCpuCore,
	customCpuCore: instance.customCpuCore,
	enableMemTotal: instance.enableMemTotal,
	customMemTotal: instance.customMemTotal,
	enableFsTotal: instance.enableFsTotal,
	customFsTotal: instance.customFsTotal,
	secondsPerSignup: instance.secondsPerSignup,
	fixedInviteCode: instance.fixedInviteCode,
	fixedInviteCodeRoleIds: instance.fixedInviteCodeRoleIds,
	signupPassphrase: instance.signupPassphrase,
	entranceShowTimeLine: instance.entranceShowTimeLine,
	entranceShowFeatured: instance.entranceShowFeatured,
	entranceShowEmojis: instance.entranceShowEmojis,
	entranceSelectEmojis: instance.entranceSelectEmojis,
	entranceShowStats: instance.entranceShowStats,
	entranceShowFederation: instance.entranceShowFederation,
	entranceShowDashboard: instance.entranceShowDashboard,
	entranceShowSignup: instance.entranceShowSignup,
	entranceShowAnotherInstance: instance.entranceShowAnotherInstance,
	entranceShowSignin: instance.entranceShowSignin,
	entranceMarginLeft: instance.entranceMarginLeft,
	entranceMarginRight: instance.entranceMarginRight,
	entranceMarginTop: instance.entranceMarginTop,
	entranceMarginBottom: instance.entranceMarginBottom,
	llmUsageRetentionMonths: instance.llmUsageRetentionMonths,
	llmUsageStartedAt: instance.llmUsageStartedAt.toISOString(),
	serverOpenAIEnabled: instance.serverOpenAIEnabled,
	serverOpenAIApiKey: instance.serverOpenAIApiKey,
	serverOpenAIBaseURL: instance.serverOpenAIBaseURL,
	serverOpenAIModels: instance.serverOpenAIModels,
	serverOpenAITemperature: instance.serverOpenAITemperature,
	serverOpenAIMaxTokens: instance.serverOpenAIMaxTokens,
	serverOpenAITopP: instance.serverOpenAITopP,
	serverOpenAIReasoningEffort: instance.serverOpenAIReasoningEffort,
	serverOpenAIExtraParams: instance.serverOpenAIExtraParams,
	customCursorUrl: instance.customCursorUrl,
	customCursorPointerUrl: instance.customCursorPointerUrl,
	customCursorTextUrl: instance.customCursorTextUrl,
	customCursorProgressUrl: instance.customCursorProgressUrl,
	customCursorWaitUrl: instance.customCursorWaitUrl,
	enableContactForm: instance.enableContactForm,
	contactFormLimit: instance.contactFormLimit,
	contactFormRequireAuth: instance.contactFormRequireAuth,
	contactFormCategories: instance.contactFormCategories,
	openLlmModerationVisibilities,
	};
}

export function applyTempuraServerSettingsUpdates(
	ps: Record<string, any>,
	set: Partial<MiMeta>,
	currentSettings: MiMeta,
	errors: TempuraServerSettingsUpdateErrors,
): void {
	// tempura: フォーク独自の設定

	if (ps.enableLongIconUrl !== undefined) {
		set.enableLongIconUrl = ps.enableLongIconUrl;
	}

	if (ps.longIconUrl !== undefined) {
		set.longIconUrl = ps.longIconUrl;
	}

	if (ps.youBlockedImageUrl !== undefined) {
		set.youBlockedImageUrl = ps.youBlockedImageUrl;
	}

	if (ps.backgroundImageUrls !== undefined) {
		set.backgroundImageUrls = ps.backgroundImageUrls ?? [];
	}

	if (ps.approvalRequiredForSignup !== undefined) {
		set.approvalRequiredForSignup = ps.approvalRequiredForSignup;
	}

	if (ps.defaultRequireSigninToViewContents !== undefined) {
		set.defaultRequireSigninToViewContents = ps.defaultRequireSigninToViewContents;
	}

	if (ps.openLlmModerationEnabled !== undefined) {
		set.openLlmModerationEnabled = ps.openLlmModerationEnabled;
	}

	if (ps.openLlmModerationApiKey !== undefined) {
		if (ps.openLlmModerationApiKey === '') {
			set.openLlmModerationApiKey = null;
		} else {
			set.openLlmModerationApiKey = ps.openLlmModerationApiKey;
		}
	}

	if (ps.openLlmModerationIncludeRemote !== undefined) {
		set.openLlmModerationIncludeRemote = ps.openLlmModerationIncludeRemote;
	}

	if (ps.openLlmModerationVisibilities !== undefined) {
		set.openLlmModerationVisibilities = ps.openLlmModerationVisibilities;
	}

	if (ps.openLlmModerationApiUrl !== undefined) {
		const trimmed = ps.openLlmModerationApiUrl?.trim() ?? '';
		set.openLlmModerationApiUrl = trimmed === '' ? null : trimmed;
	}

	if (ps.openLlmModerationModel !== undefined) {
		const trimmed = ps.openLlmModerationModel?.trim() ?? '';
		set.openLlmModerationModel = trimmed === '' ? null : trimmed;
	}

	if (ps.objectStoragePrefixForRemote !== undefined) {
		set.objectStoragePrefixForRemote = ps.objectStoragePrefixForRemote;
	}

	if (ps.objectStorageCacheDays !== undefined) {
		set.objectStorageCacheDays = ps.objectStorageCacheDays;
	}

	if (ps.enableLoginRiskDetection !== undefined) {
		set.enableLoginRiskDetection = ps.enableLoginRiskDetection;
	}

	if (ps.loginRiskNotifyThreshold !== undefined) {
		set.loginRiskNotifyThreshold = ps.loginRiskNotifyThreshold;
	}

	if (ps.loginRiskStepUpThreshold !== undefined) {
		set.loginRiskStepUpThreshold = ps.loginRiskStepUpThreshold;
	}

	if (ps.loginRiskNotifyThreshold !== undefined || ps.loginRiskStepUpThreshold !== undefined) {
		const notify = set.loginRiskNotifyThreshold ?? currentSettings.loginRiskNotifyThreshold;
		const stepUp = set.loginRiskStepUpThreshold ?? currentSettings.loginRiskStepUpThreshold;
		if (notify >= stepUp) {
			throw new ApiError(errors.invalidLoginRiskThresholds);
		}
	}

	if (ps.loginRiskFlagUnverifiedUsers !== undefined) {
		set.loginRiskFlagUnverifiedUsers = ps.loginRiskFlagUnverifiedUsers;
	}

	if (ps.loginRiskShowDetailsToUser !== undefined) {
		set.loginRiskShowDetailsToUser = ps.loginRiskShowDetailsToUser;
	}

	if (ps.emailWhitelist !== undefined) {
		set.emailWhitelist = ps.emailWhitelist;
	}

	if (ps.requireSignedApFetch !== undefined) {
		set.requireSignedApFetch = ps.requireSignedApFetch;
	}

	if (ps.allowUnregisteredApSignerVerification !== undefined) {
		set.allowUnregisteredApSignerVerification = ps.allowUnregisteredApSignerVerification;
	}

	if (ps.proxyAccountFollowMode !== undefined) {
		set.proxyAccountFollowMode = ps.proxyAccountFollowMode;
	}

	applyAnonymousAccessFlagUpdates(set, ps);

	if (Array.isArray(ps.customSplashText)) {
		set.customSplashText = ps.customSplashText.filter(Boolean);
	}

	if (ps.offlinePageConfig !== undefined) {
		set.offlinePageConfig = ps.offlinePageConfig;
	}

	if (ps.blockMentionsFromUnfamiliarRemoteUsers !== undefined) {
		set.blockMentionsFromUnfamiliarRemoteUsers = ps.blockMentionsFromUnfamiliarRemoteUsers;
	}

	if (ps.validateMinimumUsernameLength !== undefined) {
		set.validateMinimumUsernameLength = ps.validateMinimumUsernameLength;
	}

	if (ps.useHanaEntrance !== undefined) {
		set.useHanaEntrance = ps.useHanaEntrance;
	}

	if (ps.hanaThemeColor !== undefined) {
		set.hanaThemeColor = ps.hanaThemeColor;
	}

	if (ps.hanaThemeAltColor !== undefined) {
		set.hanaThemeAltColor = ps.hanaThemeAltColor;
	}

	if (ps.hanaThemeWeakOpacity !== undefined) {
		set.hanaThemeWeakOpacity = ps.hanaThemeWeakOpacity;
	}

	if (ps.hanaModeIcon !== undefined) {
		set.hanaModeIcon = ps.hanaModeIcon;
	}

	if (ps.hanaModeIconSize !== undefined) {
		set.hanaModeIconSize = ps.hanaModeIconSize;
	}

	if (ps.hanaModeIconRadius !== undefined) {
		set.hanaModeIconRadius = ps.hanaModeIconRadius;
	}

	if (ps.hanaModeBackground !== undefined) {
		set.hanaModeBackground = ps.hanaModeBackground;
	}

	if (Array.isArray(ps.defaultFollowedUsers)) {
		if (ps.defaultFollowedUsers.some(x => currentSettings.forciblyFollowedUsers.includes(x) || ps.forciblyFollowedUsers?.includes(x))) {
			throw new ApiError(errors.followedUserDuplicated);
		}

		set.defaultFollowedUsers = ps.defaultFollowedUsers.filter(Boolean);
	}

	if (Array.isArray(ps.forciblyFollowedUsers)) {
		if (ps.forciblyFollowedUsers.some(x => currentSettings.defaultFollowedUsers.includes(x) || ps.defaultFollowedUsers?.includes(x))) {
			throw new ApiError(errors.followedUserDuplicated);
		}

		set.forciblyFollowedUsers = ps.forciblyFollowedUsers.filter(Boolean);
	}

	if (ps.deeplFreeMode !== undefined) {
		set.deeplFreeMode = ps.deeplFreeMode;
	}

	if (ps.deeplFreeInstance !== undefined) {
		if (ps.deeplFreeInstance === '') {
			set.deeplFreeInstance = null;
		} else {
			set.deeplFreeInstance = ps.deeplFreeInstance;
		}
	}

	if (ps.enableCpuModel !== undefined) {
		set.enableCpuModel = ps.enableCpuModel;
	}

	if (ps.customCpuModel !== undefined) {
		set.customCpuModel = ps.customCpuModel;
	}

	if (ps.enableCpuCore !== undefined) {
		set.enableCpuCore = ps.enableCpuCore;
	}

	if (ps.customCpuCore !== undefined) {
		set.customCpuCore = ps.customCpuCore;
	}

	if (ps.enableMemTotal !== undefined) {
		set.enableMemTotal = ps.enableMemTotal;
	}

	if (ps.customMemTotal !== undefined) {
		set.customMemTotal = ps.customMemTotal;
	}

	if (ps.enableFsTotal !== undefined) {
		set.enableFsTotal = ps.enableFsTotal;
	}

	if (ps.customFsTotal !== undefined) {
		set.customFsTotal = ps.customFsTotal;
	}

	if (ps.secondsPerSignup !== undefined) {
		set.secondsPerSignup = ps.secondsPerSignup;
	}

	if (ps.fixedInviteCode !== undefined) {
		// 招待コードの入力欄は前後の空白を除いて照合するため、保存時にも除いておく
		const fixedInviteCode = ps.fixedInviteCode?.trim() ?? null;
		set.fixedInviteCode = fixedInviteCode === '' ? null : fixedInviteCode;
	}

	if (ps.signupPassphrase !== undefined) {
		// 正規化して空になる合言葉 (空白のみ等) は無効扱いにする
		set.signupPassphrase = (ps.signupPassphrase != null && normalizeSignupPassphrase(ps.signupPassphrase) === '')
			? null
			: ps.signupPassphrase;
	}

	if (ps.entranceShowTimeLine !== undefined) {
		set.entranceShowTimeLine = ps.entranceShowTimeLine;
	}

	if (ps.entranceShowFeatured !== undefined) {
		set.entranceShowFeatured = ps.entranceShowFeatured;
	}

	if (ps.entranceShowEmojis !== undefined) {
		set.entranceShowEmojis = ps.entranceShowEmojis;
	}

	if (Array.isArray(ps.entranceSelectEmojis)) {
		set.entranceSelectEmojis = ps.entranceSelectEmojis;
	}

	if (ps.entranceShowStats !== undefined) {
		set.entranceShowStats = ps.entranceShowStats;
	}

	if (ps.entranceShowFederation !== undefined) {
		set.entranceShowFederation = ps.entranceShowFederation;
	}

	if (ps.entranceShowDashboard !== undefined) {
		set.entranceShowDashboard = ps.entranceShowDashboard;
	}

	if (ps.entranceShowSignup !== undefined) {
		set.entranceShowSignup = ps.entranceShowSignup;
	}

	if (ps.entranceShowAnotherInstance !== undefined) {
		set.entranceShowAnotherInstance = ps.entranceShowAnotherInstance;
	}

	if (ps.entranceShowSignin !== undefined) {
		set.entranceShowSignin = ps.entranceShowSignin;
	}

	if (ps.entranceMarginLeft !== undefined) {
		set.entranceMarginLeft = ps.entranceMarginLeft;
	}

	if (ps.entranceMarginRight !== undefined) {
		set.entranceMarginRight = ps.entranceMarginRight;
	}

	if (ps.entranceMarginTop !== undefined) {
		set.entranceMarginTop = ps.entranceMarginTop;
	}

	if (ps.entranceMarginBottom !== undefined) {
		set.entranceMarginBottom = ps.entranceMarginBottom;
	}

	if (ps.llmUsageRetentionMonths !== undefined) {
		set.llmUsageRetentionMonths = ps.llmUsageRetentionMonths;
	}

	if (ps.serverOpenAIEnabled !== undefined) {
		set.serverOpenAIEnabled = ps.serverOpenAIEnabled;
	}

	if (ps.serverOpenAIApiKey !== undefined) {
		set.serverOpenAIApiKey = ps.serverOpenAIApiKey;
	}

	if (ps.serverOpenAIBaseURL !== undefined) {
		set.serverOpenAIBaseURL = ps.serverOpenAIBaseURL;
	}

	if (ps.serverOpenAIModels !== undefined) {
		set.serverOpenAIModels = ps.serverOpenAIModels;
	}

	if (ps.serverOpenAITemperature !== undefined) {
		set.serverOpenAITemperature = ps.serverOpenAITemperature;
	}

	if (ps.serverOpenAIMaxTokens !== undefined) {
		set.serverOpenAIMaxTokens = ps.serverOpenAIMaxTokens;
	}

	if (ps.serverOpenAITopP !== undefined) {
		set.serverOpenAITopP = ps.serverOpenAITopP;
	}

	if (ps.serverOpenAIReasoningEffort !== undefined) {
		set.serverOpenAIReasoningEffort = ps.serverOpenAIReasoningEffort;
	}

	if (ps.serverOpenAIExtraParams !== undefined) {
		if (!parseOpenAiCompatibleLlmExtraParamsJson(ps.serverOpenAIExtraParams).ok) {
			throw new ApiError(errors.invalidServerOpenAIExtraParams);
		}
		set.serverOpenAIExtraParams = ps.serverOpenAIExtraParams;
	}

	if (ps.customCursorUrl !== undefined) {
		set.customCursorUrl = ps.customCursorUrl;
	}

	if (ps.customCursorPointerUrl !== undefined) {
		set.customCursorPointerUrl = ps.customCursorPointerUrl;
	}

	if (ps.customCursorTextUrl !== undefined) {
		set.customCursorTextUrl = ps.customCursorTextUrl;
	}

	if (ps.customCursorProgressUrl !== undefined) {
		set.customCursorProgressUrl = ps.customCursorProgressUrl;
	}

	if (ps.customCursorWaitUrl !== undefined) {
		set.customCursorWaitUrl = ps.customCursorWaitUrl;
	}

	if (ps.enableContactForm !== undefined) {
		set.enableContactForm = ps.enableContactForm;
	}

	if (ps.contactFormLimit !== undefined) {
		set.contactFormLimit = ps.contactFormLimit;
	}

	if (ps.contactFormRequireAuth !== undefined) {
		set.contactFormRequireAuth = ps.contactFormRequireAuth;
	}

	if (ps.contactFormCategories !== undefined) {
		// Validate contactFormCategories array
		if (Array.isArray(ps.contactFormCategories)) {
			// Check for duplicate keys
			const keys = ps.contactFormCategories.map(cat => cat.key);
			const uniqueKeys = new Set(keys);
			if (keys.length !== uniqueKeys.size) {
				throw new Error('Duplicate category keys are not allowed');
			}

			// Check for multiple default categories
			const defaultCategories = ps.contactFormCategories.filter(cat => cat.isDefault);
			if (defaultCategories.length > 1) {
				throw new Error('Only one category can be set as default');
			}

			// Ensure at least one category exists and has a default
			if (ps.contactFormCategories.length > 0 && defaultCategories.length === 0) {
				throw new Error('At least one category must be set as default');
			}
		}

		set.contactFormCategories = ps.contactFormCategories;
	}
}
