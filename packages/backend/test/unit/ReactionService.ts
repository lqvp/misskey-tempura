/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'assert';
import { beforeAll, describe, test, vi } from 'vitest';
import { Test } from '@nestjs/testing';

import { CoreModule } from '@/core/CoreModule.js';
import { ReactionService } from '@/core/ReactionService.js';
import { GlobalModule } from '@/GlobalModule.js';

describe('ReactionService', () => {
	let reactionService: ReactionService;

	beforeAll(async () => {
		const app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
		}).compile();
		reactionService = app.get<ReactionService>(ReactionService);
	});

	describe('normalize', () => {
		test('絵文字リアクションはそのまま', () => {
			assert.strictEqual(reactionService.normalize('👍'), '👍');
			assert.strictEqual(reactionService.normalize('🍅'), '🍅');
		});

		test('既存のリアクションは絵文字化する pudding', () => {
			assert.strictEqual(reactionService.normalize('pudding'), '🍮');
		});

		test('既存のリアクションは絵文字化する like', () => {
			assert.strictEqual(reactionService.normalize('like'), '👍');
		});

		test('既存のリアクションは絵文字化する love', () => {
			assert.strictEqual(reactionService.normalize('love'), '❤');
		});

		test('既存のリアクションは絵文字化する laugh', () => {
			assert.strictEqual(reactionService.normalize('laugh'), '😆');
		});

		test('既存のリアクションは絵文字化する hmm', () => {
			assert.strictEqual(reactionService.normalize('hmm'), '🤔');
		});

		test('既存のリアクションは絵文字化する surprise', () => {
			assert.strictEqual(reactionService.normalize('surprise'), '😮');
		});

		test('既存のリアクションは絵文字化する congrats', () => {
			assert.strictEqual(reactionService.normalize('congrats'), '🎉');
		});

		test('既存のリアクションは絵文字化する angry', () => {
			assert.strictEqual(reactionService.normalize('angry'), '💢');
		});

		test('既存のリアクションは絵文字化する confused', () => {
			assert.strictEqual(reactionService.normalize('confused'), '😥');
		});

		test('既存のリアクションは絵文字化する rip', () => {
			assert.strictEqual(reactionService.normalize('rip'), '😇');
		});

		test('既存のリアクションは絵文字化する star', () => {
			assert.strictEqual(reactionService.normalize('star'), '⭐');
		});

		test('異体字セレクタ除去', () => {
			assert.strictEqual(reactionService.normalize('㊗️'), '㊗');
		});

		test('異体字セレクタ除去 必要なし', () => {
			assert.strictEqual(reactionService.normalize('㊗'), '㊗');
		});

		test('fallback - null', () => {
			assert.strictEqual(reactionService.normalize(null), '❤');
		});

		test('fallback - empty', () => {
			assert.strictEqual(reactionService.normalize(''), '❤');
		});

		test('fallback - unknown', () => {
			assert.strictEqual(reactionService.normalize('unknown'), '❤');
		});
	});

	describe('convertLegacyReactions', () => {
		test('空の入力に対しては何もしない', () => {
			const input = {};
			assert.deepStrictEqual(reactionService.convertLegacyReactions(input), input);
		});

		test('Unicode絵文字リアクションを変換してしまわない', () => {
			const input = { '👍': 1, '🍮': 2 };
			assert.deepStrictEqual(reactionService.convertLegacyReactions(input), input);
		});

		test('カスタム絵文字リアクションを変換してしまわない', () => {
			const input = { ':like@.:': 1, ':pudding@example.tld:': 2 };
			assert.deepStrictEqual(reactionService.convertLegacyReactions(input), input);
		});

		test('文字列によるレガシーなリアクションを変換する', () => {
			const input = { 'like': 1, 'pudding': 2 };
			const output = { '👍': 1, '🍮': 2 };
			assert.deepStrictEqual(reactionService.convertLegacyReactions(input), output);
		});

		test('host部分が省略されたレガシーなカスタム絵文字リアクションを変換する', () => {
			const input = { ':custom_emoji:': 1 };
			const output = { ':custom_emoji@.:': 1 };
			assert.deepStrictEqual(reactionService.convertLegacyReactions(input), output);
		});

		test('「0個のリアクション」情報を削除する', () => {
			const input = { 'angry': 0 };
			const output = {};
			assert.deepStrictEqual(reactionService.convertLegacyReactions(input), output);
		});

		test('host部分の有無によりデコードすると同じ表記になるカスタム絵文字リアクションの個数情報を正しく足し合わせる', () => {
			const input = { ':custom_emoji:': 1, ':custom_emoji@.:': 2 };
			const output = { ':custom_emoji@.:': 3 };
			assert.deepStrictEqual(reactionService.convertLegacyReactions(input), output);
		});
	});

	describe('create', () => {
		test('ローカル限定カスタム絵文字はリモートノートへのリアクションではハートにフォールバックする', async () => {
			const inserted: Array<{ reaction: string }> = [];
			const service = new ReactionService(
				{
					transaction: async (callback: (manager: unknown) => Promise<unknown>) => await callback({
						query: vi.fn().mockResolvedValue(undefined),
						getRepository: () => ({
							exists: vi.fn().mockResolvedValue(false),
							countBy: vi.fn().mockResolvedValue(0),
							insert: vi.fn(async (record: { reaction: string }) => {
								inserted.push(record);
							}),
						}),
					}),
				} as never,
				{ enableReactionsBuffering: false, enableChartsForRemoteUser: false, mediaSilencedHosts: [] } as never,
				{ findOneBy: vi.fn().mockResolvedValue({ id: 'remote-user', host: 'remote.example' }) } as never,
				{
					createQueryBuilder: () => ({
						update: () => ({
							set: () => ({
								where: () => ({
									setParameters: () => ({
										execute: vi.fn().mockResolvedValue(undefined),
									}),
								}),
							}),
						}),
					}),
				} as never,
				{} as never,
				{ findOne: vi.fn() } as never,
				{ host: 'misskey.local' } as never,
				{ toPunyNullable: (host: string | null) => host, isMediaSilencedHost: () => false } as never,
				{
					localEmojisCache: {
						fetch: vi.fn().mockResolvedValue(new Map([['localonly', {
							name: 'localonly',
							host: null,
							localOnly: true,
							isSensitive: false,
							roleIdsThatCanBeUsedThisEmojiAsReaction: [],
						}]])),
					},
				} as never,
				{ getUserRoles: vi.fn().mockResolvedValue([]), getUserPolicies: vi.fn().mockResolvedValue({ reactionsPerNoteLimit: 5 }) } as never,
				{ isLocalUser: (user: { host: string | null }) => user.host == null } as never,
				{ isVisibleForMe: vi.fn().mockResolvedValue(true) } as never,
				{ checkBlocked: vi.fn().mockResolvedValue(false) } as never,
				{ create: vi.fn(), delete: vi.fn() } as never,
				{ gen: vi.fn(() => 'reaction-id'), parse: vi.fn(() => ({ date: new Date() })) } as never,
				{ updateInChannelNotesRanking: vi.fn(), updateGlobalNotesRanking: vi.fn(), updatePerUserNotesRanking: vi.fn() } as never,
				{ publishNoteStream: vi.fn() } as never,
				{
					addContext: (content: unknown) => content,
					renderLike: vi.fn().mockResolvedValue({}),
				} as never,
				{
					createDeliverManager: vi.fn(() => ({
						addDirectRecipe: vi.fn(),
						addFollowersRecipe: vi.fn(),
						execute: vi.fn().mockResolvedValue(undefined),
					})),
				} as never,
				{ createNotification: vi.fn() } as never,
				{ update: vi.fn() } as never,
			);

			await service.create(
				{ id: 'local-user', host: null, isBot: false },
				{
					id: 'remote-note',
					userId: 'remote-user',
					userHost: 'remote.example',
					renoteId: null,
					renote: null,
					renoteUserHost: null,
					reactionAcceptance: null,
					reactionAndUserPairCache: [],
					localOnly: false,
					visibility: 'public',
					replyId: null,
					channelId: null,
					visibleUserIds: [],
				} as never,
				':localonly:',
			);

			assert.strictEqual(inserted[0].reaction, '❤');
		});
	});

	describe('resolveReactionForDeletion', () => {
		function resolve(reaction: string, userHost: string | null): string {
			const service = {
				utilityService: { toPuny: (host: string) => host },
				config: { host: 'misskey.local' },
			};
			const method = (ReactionService.prototype as unknown as {
				resolveReactionForDeletion: (reaction: string, userHost: string | null) => string;
			}).resolveReactionForDeletion;
			return method.call(service, reaction, userHost);
		}

		test('リモートユーザーのホストなしカスタム絵文字は送信者ホスト付きで削除する', () => {
			assert.strictEqual(resolve(':custom:', 'remote.example'), ':custom@remote.example:');
		});

		test('ローカルユーザーのホストなしカスタム絵文字はローカル形式のまま削除する', () => {
			assert.strictEqual(resolve(':custom:', null), ':custom:');
		});

		test('ホスト付きカスタム絵文字はそのホストのまま削除する', () => {
			assert.strictEqual(resolve(':custom@remote.example:', null), ':custom@remote.example:');
		});

		test('ポート付きリモートホストは空ホストへ変換しない', () => {
			assert.strictEqual(resolve(':custom:', 'remote.example:3000'), ':custom@remote.example:3000:');
		});
	});

	describe('federateDeletedReactions', () => {
		function createHarness(remainingReactions: Array<{ id: string; reaction: string }>) {
			const deliveries: Array<{ content: any; hosts: string[] }> = [];
			const service = {
				getReactionRecipientHosts: vi.fn().mockResolvedValue(['capable.example', 'legacy.example']),
				splitReactionRecipientHostsByCapability: vi.fn().mockResolvedValue({
					capableHosts: ['capable.example'],
					legacyHosts: ['legacy.example'],
				}),
				deliverReactionActivityToHosts: vi.fn(async (_user: unknown, _note: unknown, content: unknown, hosts: string[]) => {
					deliveries.push({ content, hosts });
				}),
				noteReactionsRepository: {
					find: vi.fn().mockResolvedValue(remainingReactions),
				},
				apRendererService: {
					addContext: (content: unknown) => content,
					renderLike: vi.fn(async (reaction: { id: string; reaction: string }) => ({
						type: 'Like',
						id: reaction.id,
						reaction: reaction.reaction,
					})),
					renderUndo: vi.fn((object: unknown) => ({
						type: 'Undo',
						object,
					})),
				},
			};

			return { deliveries, service };
		}

		const user = { id: 'local-user', host: null };
		const note = { id: 'note', userHost: 'remote.example' };
		const deletedReaction = { id: 'deleted-reaction', reaction: '🩷' };

		async function callFederateDeletedReactions(service: unknown, deletedReactions = [deletedReaction]) {
			const method = (ReactionService.prototype as unknown as {
				federateDeletedReactions: (user: unknown, note: unknown, deletedReactions: unknown[]) => Promise<void>;
			}).federateDeletedReactions;
			await method.call(service, user, note, deletedReactions);
		}

		test('残リアクションがあるときcapableにはUndo・legacyにはreplacement Likeを送る', async () => {
			const { deliveries, service } = createHarness([{ id: 'remaining-reaction', reaction: '🎉' }]);

			await callFederateDeletedReactions(service);

			assert.strictEqual(deliveries.length, 2);
			assert.deepStrictEqual(deliveries[0].hosts, ['capable.example']);
			assert.strictEqual(deliveries[0].content.type, 'Undo');
			assert.strictEqual(deliveries[0].content.object.reaction, '🩷');
			assert.deepStrictEqual(deliveries[1].hosts, ['legacy.example']);
			assert.strictEqual(deliveries[1].content.type, 'Like');
			assert.strictEqual(deliveries[1].content.reaction, '🎉');
		});

		test('残リアクションがないときlegacyにもUndoを送る', async () => {
			const { deliveries, service } = createHarness([]);

			await callFederateDeletedReactions(service);

			assert.strictEqual(deliveries.length, 2);
			assert.deepStrictEqual(deliveries[0].hosts, ['capable.example']);
			assert.strictEqual(deliveries[0].content.type, 'Undo');
			assert.deepStrictEqual(deliveries[1].hosts, ['legacy.example']);
			assert.strictEqual(deliveries[1].content.type, 'Undo');
		});
	});
});
