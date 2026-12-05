/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column } from 'typeorm';
import { anonymousAccessSettingsRegistry } from '../misc/anonymous-access-settings.js';

const anonymousAccessFlagColumn = (): PropertyDecorator => Column('boolean', {
	default: anonymousAccessSettingsRegistry.defaultValue,
});

export type RecommendedClientPreference = {
	key: string;
	value: string | number | boolean | null;
};

export abstract class TempuraMetaColumns {
	// tempura: フォーク独自の設定
	@Column('boolean', {
		default: false,
	})
	public enableCap: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public capSiteKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public capSecretKey: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public capInstanceUrl: string | null;

	@Column('jsonb', {
		default: [],
		nullable: true,
	})
	public backgroundImageUrls: { url: string }[];

	@Column('boolean', {
		default: false,
	})
	public enableLongIconUrl: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public longIconUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public youBlockedImageUrl: string | null;

	@Column('boolean', {
		default: false,
	})
	public approvalRequiredForSignup: boolean;

	@Column('boolean', {
		default: false,
	})
	public defaultRequireSigninToViewContents: boolean;

	@Column('boolean', {
		default: false,
	})
	public openLlmModerationEnabled: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public openLlmModerationApiKey: string | null;

	@Column('boolean', {
		default: false,
	})
	public openLlmModerationIncludeRemote: boolean;

	@Column('varchar', {
		length: 64,
		array: true,
		default: ['public', 'public_non_ltl', 'home', 'followers', 'specified'],
	})
	public openLlmModerationVisibilities: string[];

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public openLlmModerationApiUrl: string | null;

	@Column('varchar', {
		length: 256,
		nullable: true,
	})
	public openLlmModerationModel: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public objectStoragePrefixForRemote: string | null;

	@Column('integer', {
		nullable: true,
	})
	public objectStorageCacheDays: number | null;

	@Column('boolean', {
		default: false,
	})
	public enableLoginRiskDetection: boolean;

	@Column('integer', {
		default: 30,
	})
	public loginRiskNotifyThreshold: number;

	@Column('integer', {
		default: 60,
	})
	public loginRiskStepUpThreshold: number;

	@Column('boolean', {
		default: false,
	})
	public loginRiskFlagUnverifiedUsers: boolean;

	/**
	 * 不審なログインの記録(点数・判定理由)を本人にも見せるか。false なら管理側だけ
	 */
	@Column('boolean', {
		default: false,
	})
	public loginRiskShowDetailsToUser: boolean;

	/**
	 * 不審ログイン検知で、端末トークンと IP プレフィックスをハッシュにするときの鍵。
	 * 最初に使うときに乱数で作る。API では返さない
	 */
	@Column('varchar', {
		length: 128,
		nullable: true,
	})
	public loginRiskSecret: string | null;

	@Column('boolean', {
		default: false,
	})
	public emailWhitelist: boolean;

	/**
	 * 署名の無い ActivityPub の取得リクエストを拒否するか (アカウントと公開鍵の取得は除く)
	 */
	@Column('boolean', {
		default: false,
	})
	public requireSignedApFetch: boolean;

	/**
	 * まだやり取りしたことのない(インスタンス登録されていない)ホストからの署名でも、
	 * 署名者のアカウントを取得して検証するか。
	 * 無効の場合、未登録ホストの署名者は匿名アクセスとして扱う (fail-closed)。
	 */
	@Column('boolean', {
		default: false,
	})
	public allowUnregisteredApSignerVerification: boolean;

	/**
	 * プロキシアカウントがリモートユーザーを新たにフォローする条件。
	 * always: 常にフォローする (本家と同じ動作)
	 * skipIfFollowed: ローカルのフォロワーがいない場合のみフォローする
	 * disabled: 新たにはフォローしない (既存のフォローは解除されない)
	 */
	@Column('varchar', {
		length: 32,
		default: 'skipIfFollowed',
	})
	public proxyAccountFollowMode: 'always' | 'skipIfFollowed' | 'disabled';

	@anonymousAccessFlagColumn()
	public allowAnonymousStats: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousFederationUsers: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousReplies: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousFederationInstances: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousOnlineUsersCount: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousFederationStats: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousRenotes: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartActiveUsers: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartApRequest: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartDrive: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartFederation: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartInstance: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartNotes: boolean;

	@anonymousAccessFlagColumn()
	public allowAnonymousChartUsers: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousShowInstance: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousQuotes: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousFeatured: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousLocalTimeline: boolean;
	@anonymousAccessFlagColumn()
	public allowAnonymousReactions: boolean;

	@Column('varchar', {
		length: 1024,
		array: true,
		default: '{}',
	})
	public customSplashText: string[];

	@Column('text', {
		nullable: true,
	})
	public offlinePageConfig: string | null;

	@Column('boolean', {
		default: true,
	})
	public blockMentionsFromUnfamiliarRemoteUsers: boolean;

	@Column('integer', {
		default: 5,
	})
	public validateMinimumUsernameLength: number;

	@Column('boolean', {
		default: false,
	})
	public useHanaEntrance: boolean;

	@Column('varchar', {
		length: 32,
		default: '#fd709a',
	})
	public hanaThemeColor: string;

	@Column('varchar', {
		length: 32,
		default: '#f77062',
	})
	public hanaThemeAltColor: string;

	@Column('float', {
		default: 0.2,
	})
	public hanaThemeWeakOpacity: number;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public hanaModeIcon: string | null;

	@Column('integer', {
		default: 128,
	})
	public hanaModeIconSize: number;

	@Column('integer', {
		default: 50,
	})
	public hanaModeIconRadius: number;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public hanaModeBackground: string | null;

	/**
	 * アカウント作成の段階でデフォルトでフォローしているユーザー（あとから解除可能）
	 */
	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public defaultFollowedUsers: string[];

	/**
	 * デフォルトでフォローしていて、フォロー解除・ブロック・ミュートができないユーザー
	 */
	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public forciblyFollowedUsers: string[];

	@Column('boolean', {
		default: false,
	})
	public deeplFreeMode: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public deeplFreeInstance: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableCpuModel: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCpuModel: string | null;

	@Column('boolean', {
		default: false,
	})
	public enableCpuCore: boolean;

	@Column('integer', {
		nullable: true,
	})
	public customCpuCore: number | null;

	@Column('boolean', {
		default: false,
	})
	public enableMemTotal: boolean;

	@Column('integer', {
		nullable: true,
	})
	public customMemTotal: number | null;

	@Column('boolean', {
		default: false,
	})
	public enableFsTotal: boolean;

	@Column('integer', {
		nullable: true,
	})
	public customFsTotal: number | null;

	@Column('integer', {
		default: 0,
	})
	public secondsPerSignup: number;

	/**
	 * 固定招待コード。任意の文字列で、発行・消費される通常の招待コード
	 * (registration_tickets) とは異なり回数無制限で使い放題。
	 * NULL のときは無効。比較は厳密一致。
	 */
	@Column('varchar', {
		length: 128,
		nullable: true,
	})
	public fixedInviteCode: string | null;

	/**
	 * 固定招待コードで登録したユーザーに自動付与するロールのID一覧。
	 */
	@Column('varchar', {
		length: 128,
		array: true,
		default: '{}',
	})
	public fixedInviteCodeRoleIds: string[];

	/**
	 * 登録用の合言葉。利用規約等を読んだかどうかを確認する用途の
	 * 固定パスフレーズ。NULL のときは無効。
	 * 比較は normalizeSignupPassphrase() による正規化付き。
	 */
	@Column('varchar', {
		length: 256,
		nullable: true,
	})
	public signupPassphrase: string | null;

	@Column('boolean', {
		default: false,
	})
	public entranceShowTimeLine: boolean;

	@Column('boolean', {
		default: false,
	})
	public entranceShowFeatured: boolean;

	@Column('boolean', {
		default: false,
	})
	public entranceShowEmojis: boolean;

	@Column('varchar', {
		length: 1024,
		array: true,
		default: '{👍,❤,😆,🎉,🍮}',
	})
	public entranceSelectEmojis: string[];

	@Column('boolean', {
		default: false,
	})
	public entranceShowStats: boolean;

	@Column('boolean', {
		default: false,
	})
	public entranceShowFederation: boolean;

	@Column('boolean', {
		default: true,
	})
	public entranceShowDashboard: boolean;

	@Column('boolean', {
		default: true,
	})
	public entranceShowSignup: boolean;

	@Column('boolean', {
		default: true,
	})
	public entranceShowAnotherInstance: boolean;

	@Column('boolean', {
		default: true,
	})
	public entranceShowSignin: boolean;

	@Column('integer', {
		default: 120,
	})
	public entranceMarginLeft: number;

	@Column('integer', {
		default: 0,
	})
	public entranceMarginRight: number;

	@Column('integer', {
		default: 0,
	})
	public entranceMarginTop: number;

	@Column('integer', {
		default: 0,
	})
	public entranceMarginBottom: number;

	@Column('boolean', {
		default: false,
	})
	public serverOpenAIEnabled: boolean;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public serverOpenAIApiKey: string | null;

	@Column('varchar', {
		length: 512,
		nullable: true,
	})
	public serverOpenAIBaseURL: string | null;

	@Column('integer', {
		default: 12,
	})
	public llmUsageRetentionMonths: number;

	@Column('timestamp with time zone', {
		default: () => 'now()',
	})
	public llmUsageStartedAt: Date;

	/**
	 * サーバー提供 LLM の接続先 ID を計算するための非公開の鍵 (API で公開しない)
	 */
	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public serverOpenAIDestinationKey: string | null;

	@Column('varchar', {
		length: 512,
		default: 'gpt-4o-mini',
		nullable: false,
	})
	public serverOpenAIModels: string;

	@Column('double precision', {
		nullable: true,
	})
	public serverOpenAITemperature: number | null;

	@Column('integer', {
		nullable: true,
	})
	public serverOpenAIMaxTokens: number | null;

	@Column('double precision', {
		nullable: true,
	})
	public serverOpenAITopP: number | null;

	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public serverOpenAIReasoningEffort: string | null;

	@Column('varchar', {
		length: 8192,
		nullable: true,
	})
	public serverOpenAIExtraParams: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorPointerUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorTextUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorProgressUrl: string | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public customCursorWaitUrl: string | null;

	@Column('jsonb', {
		default: [],
	})
	public recommendedClientPreferences: RecommendedClientPreference[];

	@Column('boolean', {
		default: true,
	})
	public enableContactForm: boolean;

	@Column('integer', {
		default: 3,
	})
	public contactFormLimit: number;

	@Column('boolean', {
		default: false,
	})
	public contactFormRequireAuth: boolean;

	@Column('jsonb', {
		default: [],
	})
	public contactFormCategories: ContactFormCategory[];
}

export interface ContactFormCategory {
	key: string; // カテゴリキー (例: 'bug_report', 'feature_request')
	text: string; // 表示テキスト (例: 'バグ報告', 'Bug Report')
	enabled: boolean; // 有効/無効フラグ
	order: number; // 表示順序
	isDefault: boolean; // デフォルトカテゴリフラグ
}
