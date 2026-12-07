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

		test('配送先制御付きノートへのリアクションは selective followers レシピで配送する', async () => {
			const recipes: string[] = [];
			const service = new ReactionService(
				{
					transaction: async (callback: (manager: unknown) => Promise<unknown>) => await callback({
						query: vi.fn().mockResolvedValue(undefined),
						getRepository: () => ({
							exists: vi.fn().mockResolvedValue(false),
							countBy: vi.fn().mockResolvedValue(0),
							insert: vi.fn().mockResolvedValue(undefined),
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
						fetch: vi.fn().mockResolvedValue(new Map()),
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
						addFollowersRecipe: vi.fn(() => { recipes.push('followers'); }),
						addSelectiveFollowersRecipe: vi.fn(() => { recipes.push('selective'); }),
						execute: vi.fn().mockResolvedValue(undefined),
					})),
				} as never,
				{ createNotification: vi.fn() } as never,
				{ update: vi.fn() } as never,
			);

			const noteBase = {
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
			};

			await service.create(
				{ id: 'local-user', host: null, isBot: false },
				{ ...noteBase, deliveryTargets: { mode: 'include', hosts: ['remote.example'] } } as never,
				'🎉',
			);
			assert.deepStrictEqual(recipes, ['selective']);

			recipes.length = 0;
			await service.create(
				{ id: 'local-user', host: null, isBot: false },
				{ ...noteBase, deliveryTargets: null } as never,
				'🎉',
			);
			assert.deepStrictEqual(recipes, ['followers']);
		});
	});

	describe('delete', () => {
		function createDeleteHarness(rows: Record<string, { id: string; reaction: string }>) {
			const deletedIds: string[] = [];
			const service = new ReactionService(
				{} as never,
				{ enableReactionsBuffering: false, mediaSilencedHosts: [] } as never,
				{} as never,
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
				{
					findOneBy: vi.fn(async ({ reaction }: { reaction: string }) => rows[reaction] ?? null),
					delete: vi.fn(async (id: string) => {
						deletedIds.push(id);
						return { affected: 1 };
					}),
				} as never,
				{} as never,
				{ host: 'misskey.local' } as never,
				{ toPuny: (host: string) => host, isMediaSilencedHost: () => false } as never,
				{} as never,
				{} as never,
				{ isLocalUser: () => false } as never,
				{} as never,
				{} as never,
				{ delete: vi.fn() } as never,
				{} as never,
				{} as never,
				{ publishNoteStream: vi.fn() } as never,
				{} as never,
				{} as never,
				{} as never,
				{} as never,
			);

			return { service, deletedIds };
		}

		const user = { id: 'remote-user', host: 'remote.example', isBot: false };
		const baseNote = {
			id: 'note',
			userId: 'note-author',
			reactionAcceptance: null,
			reactionAndUserPairCache: [],
			localOnly: false,
		};

		test('指定したリアクションがそのまま削除できる', async () => {
			const { service, deletedIds } = createDeleteHarness({ '👍': { id: 'reaction-id', reaction: '👍' } });

			await service.delete(user, baseNote as never, '👍');

			assert.deepStrictEqual(deletedIds, ['reaction-id']);
		});

		test('likeOnly でハートに変換保存されたリアクションを元の絵文字で取り消せる', async () => {
			const { service, deletedIds } = createDeleteHarness({ '❤': { id: 'heart-reaction-id', reaction: '❤' } });

			await service.delete(user, { ...baseNote, reactionAcceptance: 'likeOnly' } as never, '👍');

			assert.deepStrictEqual(deletedIds, ['heart-reaction-id']);
		});

		test('likeOnlyForRemote でもリモートユーザーの取消しはハートにフォールバックする', async () => {
			const { service, deletedIds } = createDeleteHarness({ '❤': { id: 'heart-reaction-id', reaction: '❤' } });

			await service.delete(user, { ...baseNote, reactionAcceptance: 'likeOnlyForRemote' } as never, '👍');

			assert.deepStrictEqual(deletedIds, ['heart-reaction-id']);
		});

		test('変換対象外のノートでは元の絵文字だけを探し、見つからなければエラー', async () => {
			const { service } = createDeleteHarness({ '❤': { id: 'heart-reaction-id', reaction: '❤' } });

			await assert.rejects(
				service.delete(user, baseNote as never, '👍'),
				/not reacted/,
			);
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

	describe('decodeReaction', () => {
		test('ドットを含むリモートカスタム絵文字名をデコードする', () => {
			assert.deepStrictEqual(reactionService.decodeReaction(':foo.bar@remote.example:'), {
				reaction: ':foo.bar@remote.example:',
				name: 'foo.bar',
				host: 'remote.example',
			});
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
